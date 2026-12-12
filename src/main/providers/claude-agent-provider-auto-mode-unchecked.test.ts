import { afterEach, expect, test } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { CLAUDE_AGENT_PROVIDER_ID, createClaudeAgentProvider, mapSdkMessage } from './claude-agent-provider'
import type { MockAdapterTurnInput } from './conversation-provider-adapter'
import { resetUsageLimitsStore, usageLimitsStore } from '../usage-limits/store'

// Where auto mode's safety check cannot run, Claude Code asks the person about
// the call instead of refusing it (`askWhenAutoModeCannotCheck`). Such a call
// is the person's to answer, for that call alone. A call that it still refuses
// ends the run as an error, which the chat says in words.

const TURN: MockAdapterTurnInput = {
  sessionId: 'conv_1',
  workspaceId: 'ws-1',
  agentId: 'agent-1',
  providerId: CLAUDE_AGENT_PROVIDER_ID,
  modelId: 'sonnet',
  workspaceRoot: '/Users/dev/app',
  turnId: 'turn_1',
  requestId: 'approval_1',
  message: 'Run the migration',
}

type CanUseTool = (
  name: string,
  input: Record<string, unknown>,
  options: Record<string, unknown>,
) => Promise<Record<string, unknown>>

function harness(permissionContext: Record<string, unknown>) {
  const queryOptions: Record<string, unknown>[] = []
  const decisions: Record<string, unknown>[] = []
  const query = (params: { prompt: AsyncIterable<Record<string, unknown>>; options: Record<string, unknown> }) => {
    queryOptions.push(params.options)
    const pending: Record<string, unknown>[] = []
    let wake = null as (() => void) | null
    void (async () => {
      for await (const _message of params.prompt) {
        const canUseTool = params.options.canUseTool as CanUseTool
        decisions.push(await canUseTool('Bash', { command: 'npm run migrate' }, permissionContext))
        pending.push({ type: 'result', subtype: 'success', is_error: false, session_id: 'native', result: 'Done.' })
        wake?.()
      }
    })()
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          if (!pending.length) await new Promise<void>((resolve) => (wake = resolve))
          while (pending.length) yield pending.shift()!
        }
      },
      interrupt: async () => undefined,
      setPermissionMode: async () => undefined,
    }
  }
  const adapter = createClaudeAgentProvider({
    loadQuery: (async () => query) as never,
    resolveExecutable: async () => '/fake/bin/claude',
    buildEnv: () => ({ PATH: '/usr/bin' }),
  })
  return { adapter, queryOptions, decisions }
}

async function askedOnce(permissionContext: Record<string, unknown>) {
  const h = harness(permissionContext)
  await h.adapter.startSession({ ...TURN, permissionPreset: 'auto' })
  const events: ConversationEvent[] = []
  for await (const event of (await h.adapter.sendTurn(TURN)) as AsyncIterable<ConversationEvent>) {
    events.push(event)
    if (event.type === 'approval_requested')
      void h.adapter.resolveApproval({ ...TURN, requestId: String(event.payload?.requestId), approved: true })
  }
  await h.adapter.disposeAll()
  return { ...h, requested: events.find((event) => event.type === 'approval_requested') }
}

test('every Claude Code child asks the person where auto mode cannot check a call', async () => {
  const { queryOptions } = await askedOnce({})
  expect(queryOptions[0]?.askWhenAutoModeCannotCheck).toBe(true)
  // The option needs canUseTool, which every child is given.
  expect(typeof queryOptions[0]?.canUseTool).toBe('function')
})

test('a call that auto mode could not check is the person’s to answer, for that call alone', async () => {
  const { requested, decisions } = await askedOnce({ autoModeUnchecked: true })
  // No mode answers it for them, and no "always allow" is offered.
  expect(requested?.payload).toMatchObject({ action: 'Bash', mustAsk: true, suppressAlwaysAllowRule: true })
  expect(decisions[0]?.behavior).toBe('allow')
})

test('an ordinary ask in Auto is left to the chat’s mode as before', async () => {
  const { requested } = await askedOnce({})
  expect(requested?.payload?.mustAsk).toBeUndefined()
  expect(requested?.payload?.suppressAlwaysAllowRule).toBeUndefined()
})

test('a run that ends on actions auto mode refused unchecked fails in words, not with the reply as its error', () => {
  const events = mapSdkMessage(
    {
      sessionId: 'conv_1',
      workspaceId: 'ws-1',
      agentId: 'agent-1',
      providerId: CLAUDE_AGENT_PROVIDER_ID,
      modelId: 'sonnet',
      providerSessionId: 'native',
      turn: { turnId: 'turn_1' },
    },
    {
      type: 'result',
      subtype: 'success',
      is_error: true,
      session_id: 'native',
      // The reply, which the chat has already shown as it streamed.
      result: 'I could not run the migration.',
      permission_denials: [
        { tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'no_verdict' },
        { tool_name: 'Bash', tool_use_id: 't2', tool_input: {}, auto_mode_unchecked: 'no_verdict' },
        { tool_name: 'WebFetch', tool_use_id: 't3', tool_input: {}, auto_mode_unchecked: 'no_check_in_session' },
        { tool_name: 'Edit', tool_use_id: 't4', tool_input: {} },
      ],
    },
  )
  const failed = events.find((event) => event.type === 'turn_failed')
  expect(failed?.payload).toMatchObject({
    turnId: 'turn_1',
    message: 'Auto mode’s safety check could not judge Bash and WebFetch, so Claude Code refused them.',
    failure: { kind: 'auto_mode_unchecked', retryable: true, cli: 'claude-code' },
  })
  expect(events.some((event) => event.type === 'turn_completed')).toBe(false)
})

afterEach(() => resetUsageLimitsStore())

test('a usage limit that also left the check without a verdict keeps its own card and words', () => {
  const resetsAtS = Math.floor(Date.now() / 1000) + 3 * 60 * 60
  const state = {
    sessionId: 'conv_1',
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    providerId: CLAUDE_AGENT_PROVIDER_ID,
    modelId: 'sonnet',
    providerSessionId: 'native' as string | null,
    turn: { turnId: 'turn_1' } as { turnId: string } | null,
    usageBilling: 'subscription' as const,
  }
  usageLimitsStore().noteBilling('claude', 'subscription', 'max')
  mapSdkMessage(state, {
    type: 'rate_limit_event',
    rate_limit_info: { status: 'rejected', resetsAt: resetsAtS, rateLimitType: 'five_hour', utilization: 1 },
    session_id: 'native',
  })
  const events = mapSdkMessage(state, {
    type: 'result',
    subtype: 'success',
    is_error: true,
    session_id: 'native',
    result: "You've hit your limit · resets 3pm",
    permission_denials: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'no_verdict' }],
  })
  const failed = events.find((event) => event.type === 'turn_failed')
  expect(failed?.payload).toMatchObject({
    message: "You've hit your limit · resets 3pm",
    failure: { kind: 'usage_limit', resetAt: resetsAtS * 1000 },
  })
})
