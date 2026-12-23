// The agents that the person added on this machine, in one file of the data
// folder. It is a file of its own, outside the launch settings, so that nothing
// that may write a setting can write a program to run: only a save that has
// tried the agent does (custom-agent-service.ts).
//
// The values of an agent's variables are sealed with the platform's secret
// cipher, all of one agent's together. They are opened for a start of that
// agent, and are never sent to a client.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { LoadedConversationProvider, LoadedPlugin } from '../../shared/plugin-manifest'
import { CONVERSATION_DEFAULT_MODEL_ID } from '../../shared/conversation-harness'
import { copy } from '../../shared/copy'
import {
  customAgentCli,
  customAgentProviderId,
  isCustomAgentCli,
  isRegistryAgentId,
  isRegistryAgentVersion,
  type CustomAgent,
  type CustomAgentSource,
} from '../../shared/custom-agents'
import { isRecord } from '../../shared/records'
import { maskSavedValues, type SecretMask } from '../agent-secrets/secret-mask'
import { writeFileAtomicSync } from '../platform/atomic-file'
import { installedStudioPlatform } from '../platform/platform'
import { openSecret, sealSecret, type SecretCipher } from '../platform/secret-cipher'

const FILE_NAME = 'custom-agents.json'

type StoredAgent = CustomAgent & { sealedEnv?: string }

export type CustomAgentStore = {
  list(): CustomAgent[]
  get(cli: string | null | undefined): CustomAgent | null
  /** The agent's variables with their values, for a start of it. Throws, in words, when they cannot be opened. */
  values(cli: string): Promise<Record<string, string>>
  /** Whether a value can be kept here: false where the system has nothing to seal it with. */
  sealsValues(): boolean
  put(agent: CustomAgent, values: Record<string, string>): Promise<void>
  remove(cli: string): boolean
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string')

function storedSource(value: unknown): CustomAgentSource {
  const { kind, agentId, version, env } = isRecord(value) ? value : {}
  if (kind !== 'registry' || !isRegistryAgentId(agentId) || !isRegistryAgentVersion(version)) return { kind: 'local' }
  const variables = isRecord(env) && strings(Object.values(env)) ? { env: env as Record<string, string> } : {}
  return { kind, agentId, version, ...variables }
}

function storedAgent(value: unknown): StoredAgent | null {
  const { id, name, command, args, envNames, version, sealedEnv, source } = (value ?? {}) as Record<string, unknown>
  if (typeof id !== 'string' || !isCustomAgentCli(id)) return null
  if (typeof name !== 'string' || !name || typeof command !== 'string' || !command) return null
  if (!strings(args) || !strings(envNames)) return null
  return {
    id,
    name,
    command,
    args,
    envNames,
    source: storedSource(source),
    ...(typeof version === 'string' ? { version } : {}),
    ...(typeof sealedEnv === 'string' ? { sealedEnv } : {}),
  }
}

/**
 * The agents of one file, read when it is first asked and kept from then on.
 * That one read blocks, because the catalogue that lists the agents answers
 * at once.
 */
export function createCustomAgentStore(options: {
  path: string
  cipher: SecretCipher | null
  /** Hides the values in what a chat records. */
  mask?: Pick<SecretMask, 'add'>
}): CustomAgentStore {
  const { path, cipher } = options
  const masked = async (values: Record<string, string>) => {
    if (options.mask) await maskSavedValues(options.mask, Object.values(values))
    return values
  }
  let agents: Map<string, StoredAgent>
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { agents?: unknown }
    const found = Array.isArray(parsed?.agents) ? parsed.agents.map(storedAgent) : []
    agents = new Map(found.flatMap((agent) => (agent ? [[agent.id, agent] as const] : [])))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      console.warn('[custom-agents] the list of agents could not be read:', error)
    agents = new Map()
  }

  const write = (next: Map<string, StoredAgent>) => {
    writeFileAtomicSync(path, `${JSON.stringify({ version: 1, agents: [...next.values()] }, null, 2)}\n`, {
      mode: 0o600,
    })
    agents = next
  }
  const sealsValues = () => {
    try {
      return cipher?.available() === true
    } catch {
      return false
    }
  }
  const shown = ({ sealedEnv: _sealed, ...agent }: StoredAgent): CustomAgent => agent

  return {
    list: () => [...agents.values()].map(shown),
    get(cli) {
      const agent = cli ? agents.get(cli) : undefined
      return agent ? shown(agent) : null
    },
    async values(cli) {
      const agent = agents.get(cli)
      if (!agent?.sealedEnv) return {}
      const unreadable = () => new Error(copy.server.customAgents.variablesCannotBeOpened(agent.name))
      if (!cipher || !sealsValues()) throw unreadable()
      try {
        const opened: unknown = JSON.parse(await openSecret(cipher, Buffer.from(agent.sealedEnv, 'base64')))
        const values = Object.fromEntries(
          Object.entries(opened as Record<string, unknown>).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string',
          ),
        )
        return await masked(values)
      } catch {
        throw unreadable()
      }
    },
    sealsValues,
    async put(agent, values) {
      await masked(values)
      const sealed =
        cipher && Object.keys(values).length > 0
          ? { sealedEnv: (await sealSecret(cipher, JSON.stringify(values))).toString('base64') }
          : {}
      write(new Map(agents).set(agent.id, { ...agent, ...sealed }))
    },
    remove(cli) {
      if (!agents.has(cli)) return false
      const next = new Map(agents)
      next.delete(cli)
      write(next)
      return true
    },
  }
}

const NONE: CustomAgentStore = {
  list: () => [],
  get: () => null,
  values: async () => ({}),
  sealsValues: () => false,
  // not-copy: only a process that never installed a platform reaches this, which is a wiring mistake.
  put: () => Promise.reject(new Error('No BuildDog platform is installed.')),
  remove: () => false,
}

let store: CustomAgentStore | null = null
let chatMask: Pick<SecretMask, 'add'> | null = null

/** The mask of this server's chats. The store can be made first: it opens values only when an agent starts. */
export function maskCustomAgentValues(mask: Pick<SecretMask, 'add'>): void {
  chatMask = mask
}

/** This machine's agents. Without a platform (a plain test) there are none. */
export function customAgentStore(): CustomAgentStore {
  if (store) return store
  const platform = installedStudioPlatform()
  if (!platform) return NONE
  store = createCustomAgentStore({
    path: join(platform.paths.dataDir(), FILE_NAME),
    cipher: platform.secrets,
    mask: { add: (value) => chatMask?.add(value) },
  })
  return store
}

/** Test-only: the store to answer with, or null to read the platform's again. */
export function __setCustomAgentStoreForTest(next: CustomAgentStore | null): void {
  store = next
}

// ── As the agent catalogue lists them ───────────────────────────────────────

/** The agent as a CLI of the catalogue. It runs in chats alone, so nothing of it speaks to a terminal. */
export function customAgentPlugin(agent: CustomAgent): LoadedPlugin {
  const words = copy.server.customAgents
  return {
    manifest: {
      id: agent.id,
      displayName: agent.name,
      version: 1,
      binary: agent.command,
      permissionPresets: {
        none: { label: words.itsOwnSettings, summary: words.itsOwnSettingsDecide, args: [] },
        bypass: { label: words.bypass, summary: words.approvesWhatItAsks, args: [] },
      },
      launch: { argv: ['{{binary}}'] },
      promptInjection: { mode: 'positional-arg' },
      completion: { mode: 'process-exit' },
      capabilities: { resumeSession: false, sessionIdFromCaller: false, toolUse: true, mcpServers: true },
      modelSelection: { args: [], allowCustomId: true },
    },
    source: 'custom',
    manifestPath: '',
    pluginRoot: '',
  }
}

/** The agent as a chat provider of the catalogue. */
export function customAgentProvider(agent: CustomAgent): LoadedConversationProvider {
  return {
    manifest: {
      kind: 'provider',
      id: customAgentProviderId(agent.id)!,
      displayName: agent.name,
      version: 1,
      providerType: 'agent-harness',
      models: [{ id: CONVERSATION_DEFAULT_MODEL_ID, displayName: copy.server.customAgents.cliDefault }],
      adapter: { kind: 'declarative' },
    },
    source: 'custom',
    manifestPath: '',
    pluginRoot: '',
    adapter: { kind: 'declarative', execution: 'declarative', trust: 'not_required' },
  }
}

/** The person's agent behind a chat provider's id, or null when it is not one, or was removed. */
export function customAgentOfProvider(providerId: string): CustomAgent | null {
  return customAgentStore().get(customAgentCli(providerId))
}
