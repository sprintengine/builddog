import { homedir } from 'node:os'

import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

import type { ConversationCliRuntimeOverrides } from '../../shared/conversation-runtime'
import { isWslHostId } from '../../shared/execution-host'
import { isRecord } from '../../shared/records'
import { USAGE_LIMIT_PROVIDERS, type UsageLimitProvider } from '../../shared/usage-limits'
import { agentPolicyRefusal } from '../agent-policy'
import { claudeSettingsOption } from '../claude-pinned-settings'
import { claudeStatusLineUpdates, codexRateLimitUpdates } from './sources'
import type { UsageLimitsStore, UsageWindowUpdate } from './store'
import { errorMessage } from '../../shared/errors'

// A reading of the usage limits that nobody has to run a turn for. The agents
// say where the limits stand as they work (store.ts), so after a break, or
// after the account was used somewhere else, the last reading is old. When a
// person looks, an old reading is read again: the CLI is started, asked where
// the limits stand, and closed. No message is sent, so nothing is used. A CLI
// that does not answer is no news, and the old reading stays, with its age.

/** A reading younger than this is not read again, and no provider is asked more often. */
export const USAGE_LIMITS_READ_EVERY_MS = 5 * 60 * 1000

const READ_TIMEOUT_MS = 15_000

type Read = () => Promise<UsageWindowUpdate[]>

/** Called whenever somebody looks at the limits; it reads again what is old, in the background. */
export function createUsageLimitsRefresher(options: {
  store: Pick<UsageLimitsStore, 'readableBefore' | 'noteWindows'>
  read: Record<UsageLimitProvider, Read>
  now?: () => number
}): () => void {
  const now = options.now ?? Date.now
  const askedAt = new Map<UsageLimitProvider, number>()
  return () => {
    for (const provider of USAGE_LIMIT_PROVIDERS) {
      const before = now() - USAGE_LIMITS_READ_EVERY_MS
      if ((askedAt.get(provider) ?? 0) > before || !options.store.readableBefore(provider, before)) continue
      askedAt.set(provider, now())
      void Promise.resolve()
        .then(options.read[provider])
        .then((updates) => options.store.noteWindows(provider, updates))
        .catch((error: unknown) => console.warn('[usage-limits] could not be read:', provider, errorMessage(error)))
    }
  }
}

/** The two CLIs' own answers, asked as a chat on this machine would run them. */
export function usageLimitReads(cliRuntimes: () => ConversationCliRuntimeOverrides): Record<UsageLimitProvider, Read> {
  // A CLI in a WSL distribution is not started just to be asked this, and one
  // that the managed policy refuses is not started at all.
  const here = (cli: string, read: Read): Read => {
    return async () => (agentPolicyRefusal(cli) || isWslHostId(cliRuntimes()[cli]?.hostId) ? [] : read())
  }
  return {
    claude: here('claude-code', () => readClaudeUsageLimits(cliRuntimes())),
    codex: here('codex', async () => {
      const { askCodex } = await import('../providers/codex-conversation-provider')
      return codexRateLimitUpdates(
        await askCodex({ cwd: homedir(), cliRuntimes: cliRuntimes() }, {}, (transport) =>
          transport.request('account/rateLimits/read', { excludeResetCreditDetails: true }),
        ),
      )
    }),
  }
}

type UsageQuery = {
  // The SDK says that this name and its answer may change, so both are read loosely.
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (options: { skipBehaviors: boolean }) => Promise<unknown>
  close: () => void
}

async function readClaudeUsageLimits(cliRuntimes: ConversationCliRuntimeOverrides): Promise<UsageWindowUpdate[]> {
  const [{ query }, provider, { noTurns, probeEnv }, { claudeProbeSpawn }] = await Promise.all([
    import('@anthropic-ai/claude-agent-sdk'),
    import('../providers/claude-agent-provider'),
    import('../model-discovery/agent-sdk-probe'),
    import('../providers/claude-local-process'),
  ])
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const start = query as unknown as (input: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => UsageQuery
  const session = start({
    prompt: noTurns(abort.signal),
    options: {
      cwd: homedir(),
      tools: [],
      pathToClaudeCodeExecutable: await provider.resolveClaudeExecutable(cliRuntimes),
      ...claudeProbeSpawn(),
      // The person's own settings, which can name the account, and none of their hooks.
      settingSources: ['user'],
      ...claudeSettingsOption({ disableAllHooks: true }),
      env: probeEnv(await provider.claudeChatBaseEnv()),
      abortController: abort,
    },
  })
  try {
    const answer = await Promise.race([
      session.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({ skipBehaviors: true }),
      new Promise<never>((_, reject) => {
        // not-copy: Only the log has it.
        timer = setTimeout(() => reject(new Error('Claude Code did not answer in time.')), READ_TIMEOUT_MS)
      }),
    ])
    return claudeUsageUpdates(answer)
  } finally {
    clearTimeout(timer)
    try {
      session.close()
    } catch {
      // Already closed.
    }
    abort.abort()
  }
}

/** The windows in Claude Code's answer: each a share in percent and a reset time. */
export function claudeUsageUpdates(answer: unknown): UsageWindowUpdate[] {
  const limits = isRecord(answer) && isRecord(answer.rate_limits) ? answer.rate_limits : {}
  return claudeStatusLineUpdates(
    Object.fromEntries(
      Object.entries(limits).flatMap(([id, window]) =>
        isRecord(window) ? [[id, { usedPercentage: window.utilization, resetsAt: window.resets_at }]] : [],
      ),
    ),
  )
}
