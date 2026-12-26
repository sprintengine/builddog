import {
  STUDIO_AGENT_RUNTIMES_CAPABILITY,
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_HELD_SETTINGS_CAPABILITY,
  STUDIO_AGENT_REGISTRY_CAPABILITY,
  STUDIO_CUSTOM_AGENTS_CAPABILITY,
  STUDIO_MCP_SERVER_FORM_CAPABILITY,
} from '../../../../packages/studio-protocol/src/public'
import type {
  McpServerInput,
  McpServerSaveResult,
  AgentCli,
  AgentLaunchSettingsPatch,
  AgentLaunchSettingsRecord,
  AgentLaunchSettingsSnapshot,
  AgentLaunchSettingsWriteAck,
  ChatTitleRequest,
  CliDetectResult,
  CliInstallInput,
  CliInstallMethodInfo,
  CliInstallResult,
  CliModelDiscoveryInput,
  CliModelDiscoveryResult,
  CliRuntimeSettings,
  CliUpdateAllItem,
  CliUpdateAllResult,
  CliVersionAdvisoriesInput,
  CliVersionAdvisoriesResult,
  CommitMessageDraftRequest,
  CommitMessageResult,
  CliRuntimeTarget,
  CustomAgentInput,
  CustomAgentListing,
  CustomAgentSaveResult,
  RegistryAgentsResult,
  ExecutionHostId,
  HeldPersonSettings,
  TextGenerationResult,
  TextGenerationSettings,
} from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush, rereadOnReopen } from './windowStudioPush'
import { windowStudioAsk } from './windowStudioAsk'
import { windowStudioClient } from './windowStudioClient'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'

// The window's way to its Studio's agent CLIs and launch settings: the
// Studio protocol's `cliRuntimes.*`, `cliVersions.*`, `cliModels.*`,
// `launchSettings.*`, `textGeneration.*` and `commitMessage.*`, over the
// window's own connection, as every other client reaches them. The members
// keep the names the window has always called them by, so a caller changes
// only where it imports them from. A follow (`on…`) is kept across the
// window's reconnects and returns its unsubscriber.

type Runtime = Partial<CliRuntimeSettings> | undefined

export type AgentSettingsApi = {
  cliDetect(cli: AgentCli, runtime?: Runtime): Promise<CliDetectResult>
  /** Look as an install does when it ends: where installers put things too, and whether it starts. */
  cliDetectAfterInstall(cli: AgentCli, runtime?: Runtime): Promise<CliDetectResult>
  cliInstallMethods(cli: AgentCli, runtime?: Runtime): Promise<CliInstallMethodInfo[]>
  cliInstall(input: CliInstallInput, runtime?: Runtime): Promise<CliInstallResult>
  /** Stop an install that runs. Its own answer then says `cancelled`. */
  cliCancelInstall(cli: AgentCli, runtime?: Runtime): Promise<void>
  cliUpdate(cli: AgentCli, runtime?: Runtime): Promise<CliInstallResult>
  /** Update every CLI with a newer version published, on this machine and each WSL distribution turned on. */
  cliUpdateAll(): Promise<CliUpdateAllResult>
  /** Every item of a running Update everything, each time one moves. */
  onCliUpdateAllProgress(cb: (items: CliUpdateAllItem[]) => void): () => void
  /** An install's or update's output, for the CLI on the machine `hostId` names (absent: this one). */
  onCliInstallOutput(cli: AgentCli, cb: (chunk: string) => void, hostId?: string): () => void
  /** Installed versions against the registry's newest. Never rejects: a failure is `{ ok: false }`. */
  cliVersionAdvisories(input?: CliVersionAdvisoriesInput): Promise<CliVersionAdvisoriesResult>
  /** The Settings switch for the background version check. */
  cliVersionChecksSetEnabled(enabled: boolean): Promise<{ enabled: boolean }>
  onCliVersionAdvisoriesChanged(cb: (result: CliVersionAdvisoriesResult) => void): () => void
  /** Ask the installed CLIs which models they accept; every catalog a probe produced is told to `onCliModelsChanged` too. */
  cliModelsDiscover(input?: CliModelDiscoveryInput): Promise<CliModelDiscoveryResult>
  onCliModelsChanged(cb: (result: CliModelDiscoveryResult) => void): () => void
  /** The agents that the person added on this computer, or null from a Studio too old to have any. */
  customAgentsList(): Promise<CustomAgentListing[] | null>
  /** Start an agent once and save it when it answers. */
  customAgentsSave(agent: CustomAgentInput): Promise<CustomAgentSaveResult>
  customAgentsRemove(id: string): Promise<void>
  /** Adds an MCP server for this machine's agents, or changes one. */
  mcpServersSave(server: McpServerInput): Promise<McpServerSaveResult>
  /** The public registry's agents. Neither a list nor a message means that there is no registry here. */
  customAgentsRegistry(): Promise<RegistryAgentsResult>
  /** Install one of them, or bring an installed one to the registry's version. */
  customAgentsInstall(agentId: string, version: string): Promise<CustomAgentSaveResult>
  /** The Studio's launch settings: the record (null before any write) and the settings in force. */
  launchSettingsGet(): Promise<AgentLaunchSettingsSnapshot>
  /** A partial write; the answer carries the record the Studio now holds. */
  launchSettingsUpdate(patch: AgentLaunchSettingsPatch): Promise<AgentLaunchSettingsWriteAck>
  /** Every change to the launch settings, as the new record. */
  onLaunchSettingsChanged(cb: (record: AgentLaunchSettingsRecord) => void): () => void
  /** A chat's title from its first prompt. Never rejects: a failure is `{ ok: false }`, and the caller keeps what it had. */
  generateChatTitle(request: ChatTitleRequest): Promise<TextGenerationResult>
  /** The titles setting, the writing style and Settled chats, as the Studio keeps them. */
  heldSettings(): Promise<HeldPersonSettings>
  onHeldSettingsChanged(cb: (held: HeldPersonSettings) => void): () => void
  /** The titles setting that the person chose, which the Studio titles its chats by. */
  setTextGenerationSettings(settings: TextGenerationSettings): Promise<void>
  /** A commit message for what is staged in `repoRoot`. Never rejects. */
  draftCommitMessage(request: CommitMessageDraftRequest): Promise<CommitMessageResult>
  /** Stop a draft this window started. */
  cancelCommitMessageDraft(draftId: string): Promise<void>
}

const words = copy.studio.agentSettings
const runtimes = windowStudioAsk(STUDIO_AGENT_RUNTIMES_CAPABILITY, words.doesNotManageItsCLIs)
const settings = windowStudioAsk(STUDIO_AGENT_SETTINGS_CAPABILITY, words.doesNotServeItsLaunchSettings)
const customAgents = windowStudioAsk(STUDIO_CUSTOM_AGENTS_CAPABILITY, words.thisCopyOfBuildDogDoes)
const registry = windowStudioAsk(STUDIO_AGENT_REGISTRY_CAPABILITY, words.thisCopyOfBuildDogDoes)
const mcpServers = windowStudioAsk(STUDIO_MCP_SERVER_FORM_CAPABILITY, words.thisCopyOfBuildDogDoes)
const held = windowStudioAsk(STUDIO_HELD_SETTINGS_CAPABILITY, words.thisCopyOfBuildDogDoes)

/** The program and machine a probe runs against; the models a person keeps are not the probe's to know. */
function target(runtime: Runtime): { runtime?: CliRuntimeTarget } {
  if (!runtime) return {}
  const picked: CliRuntimeTarget = {
    ...(runtime.command === undefined ? {} : { command: runtime.command }),
    ...(runtime.hostId === undefined ? {} : { hostId: runtime.hostId }),
  }
  return Object.keys(picked).length > 0 ? { runtime: picked } : {}
}

export { windowHasStudio } from './windowStudioClient'

export const agentSettingsApi: AgentSettingsApi = {
  cliDetect: (cli, runtime) => runtimes.call('cliRuntimes.detect', { cli, ...target(runtime) }),
  cliDetectAfterInstall: (cli, runtime) =>
    runtimes.call('cliRuntimes.detect', { cli, ...target(runtime), afterInstall: true }),
  cliInstallMethods: async (cli, runtime) =>
    (await runtimes.call('cliRuntimes.installMethods', { cli, ...target(runtime) })).methods,
  cliInstall: (input, runtime) =>
    runtimes.act('cliRuntimes.install', {
      cli: input.cli,
      methodId: input.methodId,
      ...target(runtime),
    }),
  cliCancelInstall: async (cli, runtime) => {
    await runtimes.act('cliRuntimes.cancelInstall', { cli, ...target(runtime) })
  },
  cliUpdate: (cli, runtime) => runtimes.act('cliRuntimes.update', { cli, ...target(runtime) }),
  cliUpdateAll: () => runtimes.act('cliRuntimes.updateAll', {}),
  onCliUpdateAllProgress: (cb) =>
    followWindowStudioPush({
      topic: 'cliRuntimes.updateAllProgress',
      params: {},
      capability: STUDIO_AGENT_RUNTIMES_CAPABILITY,
      onPayload: ({ items }) => cb(items),
    }),
  onCliInstallOutput: (cli, cb, hostId) =>
    followWindowStudioPush({
      topic: 'cliRuntimes.output',
      params: { cli, ...(hostId && hostId !== 'local' ? { hostId: hostId as ExecutionHostId } : {}) },
      capability: STUDIO_AGENT_RUNTIMES_CAPABILITY,
      onPayload: ({ chunk }) => cb(chunk),
    }),
  cliVersionAdvisories: async (input = {}) => {
    try {
      return await runtimes.call('cliVersions.advisories', input)
    } catch (error) {
      return { ok: false, message: errorMessage(error) }
    }
  },
  cliVersionChecksSetEnabled: (enabled) => runtimes.act('cliVersions.setEnabled', { enabled }),
  onCliVersionAdvisoriesChanged: (cb) =>
    followWindowStudioPush({
      topic: 'cliVersions.changed',
      params: {},
      capability: STUDIO_AGENT_RUNTIMES_CAPABILITY,
      onPayload: cb,
      reread: rereadOnReopen(() => runtimes.call('cliVersions.advisories', {}), cb),
    }),
  cliModelsDiscover: (input = {}) => settings.call('cliModels.discover', input),
  onCliModelsChanged: (cb) =>
    followWindowStudioPush({
      topic: 'cliModels.changed',
      params: {},
      capability: STUDIO_AGENT_SETTINGS_CAPABILITY,
      onPayload: cb,
      // What the Studio last found, within its freshness window: no probe is forced.
      reread: rereadOnReopen(() => settings.call('cliModels.discover', {}), cb),
    }),
  customAgentsList: async () => {
    const client = await windowStudioClient()
    if (!client.supports(STUDIO_CUSTOM_AGENTS_CAPABILITY)) return null
    return (await client.request('customAgents.list', {})).agents
  },
  customAgentsSave: (agent) => customAgents.act('customAgents.save', { agent }),
  customAgentsRemove: async (id) => {
    await customAgents.act('customAgents.remove', { id })
  },
  mcpServersSave: (server) => mcpServers.act('mcpServers.save', { server }),
  customAgentsRegistry: async () => {
    const client = await windowStudioClient()
    if (!client.supports(STUDIO_AGENT_REGISTRY_CAPABILITY)) return { agents: null }
    return client.request('customAgents.registry', {})
  },
  customAgentsInstall: (agentId, version) => registry.act('customAgents.install', { agentId, version }),
  launchSettingsGet: () => settings.call('launchSettings.get', {}),
  launchSettingsUpdate: (patch) => settings.act('launchSettings.update', { patch }),
  onLaunchSettingsChanged: (cb) =>
    followWindowStudioPush({
      topic: 'launchSettings.changed',
      params: {},
      capability: STUDIO_AGENT_SETTINGS_CAPABILITY,
      onPayload: cb,
      reread: rereadOnReopen(
        () => settings.call('launchSettings.get', {}),
        (snapshot) => {
          if (snapshot.record) cb(snapshot.record)
        },
      ),
    }),
  generateChatTitle: async (request) => {
    try {
      return await settings.call('textGeneration.chatTitle', request)
    } catch (error) {
      return { ok: false, code: 'unavailable', message: errorMessage(error) }
    }
  },
  heldSettings: () => held.call('personSettings.held', {}),
  onHeldSettingsChanged: (cb) =>
    followWindowStudioPush({
      topic: 'personSettings.changed',
      params: {},
      capability: STUDIO_HELD_SETTINGS_CAPABILITY,
      onPayload: cb,
      reread: rereadOnReopen(() => held.call('personSettings.held', {}), cb),
    }),
  setTextGenerationSettings: async (chosen) => {
    await settings.act('textGeneration.setSettings', { settings: chosen })
  },
  draftCommitMessage: async (request) => {
    try {
      return await settings.call('commitMessage.draft', request)
    } catch (error) {
      return { ok: false, code: 'unavailable', message: errorMessage(error) }
    }
  },
  cancelCommitMessageDraft: async (draftId) => {
    await settings.call('commitMessage.cancel', { draftId })
  },
}
