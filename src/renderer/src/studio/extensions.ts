import {
  studioGrantAllows,
  STUDIO_AGENT_RUNTIMES_CAPABILITY,
  STUDIO_EXTENSIONS_CAPABILITY,
  STUDIO_EXTENSION_EDITORS_CAPABILITY,
  STUDIO_EXTENSION_FRAMES_CAPABILITY,
  STUDIO_EXTENSION_HOST_CAPABILITY,
  type ExtensionContent,
  type ExtensionContributionsResult,
  type ExtensionFrameDocument,
  type ExtensionSettingValueView,
  type StudioExtensionContentRequest,
  type StudioExtensionCall,
  type StudioExtensionCallAnswer,
  type StudioExtensionFrameRequest,
  type StudioModuleEvent,
  type AgentLaunchPreviewInput,
  type AgentLaunchPreviewResult,
  type ExtensionScaffoldCreateInput,
  type ExtensionScaffoldCreateResult,
  type ExtensionScaffoldTarget,
  type ExtensionScaffoldTargetInput,
  type HostedSourcesFeedReadResult,
  type MarketplacePluginRegistryInstallInput,
  type MarketplacePluginRegistryInstallResult,
  type MarketplacePluginUninstallInput,
  type MarketplacePluginUninstallResult,
  type MarketplacePluginVerifyResult,
  type MarketplaceRegistryReadInput,
  type MarketplaceRegistryReadResult,
  type MarketplaceUpdateStatesResult,
  type ModuleRegistrySnapshot,
  type ModuleRegistrySnapshotWriteResult,
  type PluginAvailabilityResult,
  type PluginDetectAvailabilityInput,
  type PluginRegistryListResult,
  type StudioModuleSummary,
  type StudioPluginStatus,
  type ThirdPartyModuleListResult,
} from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush } from './windowStudioPush'
import { windowStudioAsk } from './windowStudioAsk'
import { windowStudioClient, windowStudioIsAnotherMachine } from './windowStudioClient'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'

// The window's way to what its Studio is extended with: the marketplace and
// installing from it or from GitHub (`marketplace.*`), the agent CLIs' plugin
// catalogue (`cliPlugins.*`), Studio's own plugin in a workspace, building an
// extension (`extensionScaffold.*`), the hosted feeds, and the extensions
// installed there (`extension.installed`, `extension.contributions`,
// `extension.changed`, `extension.list`), and their surfaces' frames
// (`extension.frame`, `extension.call`, `extension.events`). Over the window's own connection, as every
// other client reaches them. The members keep the names the window has always
// called them by, so a caller changes only where it imports them from. A
// command carries a command id made for the call; a follow (`on…`) is kept
// across the window's reconnects and returns its unsubscriber.

export type ExtensionsApi = {
  readMarketplaceRegistry(input?: MarketplaceRegistryReadInput): Promise<MarketplaceRegistryReadResult>
  readMarketplacePluginUpdateStates(input?: MarketplaceRegistryReadInput): Promise<MarketplaceUpdateStatesResult>
  /** Review an entry: what installing it would do, and the one-time approval that installs exactly that. */
  verifyMarketplacePlugin(input: { id: string }): Promise<MarketplacePluginVerifyResult>
  installMarketplacePluginFromRegistry(
    input: MarketplacePluginRegistryInstallInput,
  ): Promise<MarketplacePluginRegistryInstallResult>
  updateMarketplacePluginFromRegistry(
    input: MarketplacePluginRegistryInstallInput,
  ): Promise<MarketplacePluginRegistryInstallResult>
  /** Remove a plugin and what it put in place; `pluginId` is its id or one of its modules'. */
  uninstallMarketplacePlugin(input: MarketplacePluginUninstallInput): Promise<MarketplacePluginUninstallResult>
  pluginsList(): Promise<PluginRegistryListResult>
  pluginsDetectAvailability(input?: PluginDetectAvailabilityInput): Promise<PluginAvailabilityResult>
  /** What launching a CLI at these settings would run. */
  agentLaunchPreview(input: AgentLaunchPreviewInput): Promise<AgentLaunchPreviewResult>
  studioPluginStatus(input: { workspaceRoot: string | null }): Promise<StudioPluginStatus>
  extensionScaffoldHome(): Promise<string>
  extensionScaffoldTarget(input: ExtensionScaffoldTargetInput): Promise<ExtensionScaffoldTarget | null>
  extensionScaffoldCreate(input: ExtensionScaffoldCreateInput): Promise<ExtensionScaffoldCreateResult>
  hostedSourcesFeedGet(): Promise<HostedSourcesFeedReadResult>
  /** Every extension installed on the Studio, with its trust, origin and launch state. */
  listThirdPartyModules(): Promise<ThirdPartyModuleListResult>
  /** Every module the Studio holds, switched on or off, and whether it runs there now. */
  listStudioModules(): Promise<StudioModuleSummary[]>
  /** What the approved extensions add to this window, as their extension.json declares it. */
  listExtensionContributions(): Promise<ExtensionContributionsResult>
  /** Whether the window's Studio draws extension surfaces in frames (`extension-frames`). */
  drawsExtensionFrames(): Promise<boolean>
  /** Whether the window's Studio opens files in its extensions' custom editors (`extension-editors`). */
  opensExtensionEditors(): Promise<boolean>
  /** Whether this window's connection may write files on its Studio (`filesystem:write`). */
  canWriteFiles(): Promise<boolean>
  /** The document one surface's frame is drawn from. */
  extensionFrame(request: StudioExtensionFrameRequest): Promise<ExtensionFrameDocument>
  /** One host call a frame made, as this window's connection; never throws. */
  extensionCall(call: StudioExtensionCall): Promise<StudioExtensionCallAnswer>
  /** One piece of what a content extension adds (a syntax's grammar), checked by the Studio. */
  extensionContent(request: StudioExtensionContentRequest): Promise<ExtensionContent>
  /** The values of an extension's declared settings, each its default until set. */
  extensionSettings(moduleId: string): Promise<Record<string, ExtensionSettingValueView>>
  /** Whether this window's connection may read and change extensions' settings (`settings:write`). */
  canChangeExtensionSettings(): Promise<boolean>
  /** Hear whose settings values changed, from any writer, and once more after a reconnect. */
  onExtensionSettingsChanged(cb: (moduleId: string | null) => void): () => void
  /** Set one declared setting (`null`: back to its default); never throws. */
  setExtensionSetting(input: {
    moduleId: string
    key: string
    value: ExtensionSettingValueView | null
  }): Promise<{ ok: true; values: Record<string, ExtensionSettingValueView> } | { ok: false; message: string }>
  /** Hear one extension's worker events, across reconnects. */
  onExtensionEvents(moduleId: string, cb: (event: StudioModuleEvent) => void): () => void
  /** One of Studio's events for one extension's surfaces, as the Studio admits it (`extension.studioEvents`). */
  onStudioEvents(moduleId: string, event: string, cb: (payload: unknown) => void): () => void
  /** What is installed or trusted on the Studio changed. */
  onThirdPartyModulesChanged(cb: () => void): () => void
  /** A worker asked this window to run one of Studio's actions (`studio.runCommand`), for a call it made. */
  onCommandRuns(cb: (run: { moduleId: string; action: string; call?: string }) => void): () => void
  /** The module registry this window resolved, which the Studio's agent tools report. */
  setModuleRegistrySnapshot(snapshot: ModuleRegistrySnapshot): Promise<ModuleRegistrySnapshotWriteResult>
}

const words = copy.studio.extensions
const extensions = windowStudioAsk(STUDIO_EXTENSIONS_CAPABILITY, words.thisCopyOfBuildDogDoes)
const modules = windowStudioAsk(STUDIO_EXTENSION_HOST_CAPABILITY, words.thisCopyOfBuildDogDoes)
const clis = windowStudioAsk(STUDIO_AGENT_RUNTIMES_CAPABILITY, words.thisCopyOfBuildDogDoes)
const frames = windowStudioAsk(STUDIO_EXTENSION_FRAMES_CAPABILITY, words.thisCopyOfBuildDogDoes)

export { windowHasStudio } from './windowStudioClient'

/** A command's answer, or its failure to be asked in the shape its result says a failure. */
async function answered<T>(work: () => Promise<T>, failed: (message: string) => T): Promise<T> {
  try {
    return await work()
  } catch (error) {
    return failed(errorMessage(error))
  }
}

export const extensionsApi: ExtensionsApi = {
  readMarketplaceRegistry: (input = {}) => extensions.call('marketplace.read', input),
  readMarketplacePluginUpdateStates: (input = {}) => extensions.call('marketplace.updateStates', input),
  verifyMarketplacePlugin: ({ id }) => extensions.call('marketplace.verify', { id }),
  installMarketplacePluginFromRegistry: (input) =>
    answered(
      () => extensions.act('marketplace.install', input),
      (message) => ({ ok: false, message }),
    ),
  updateMarketplacePluginFromRegistry: (input) =>
    answered(
      () => extensions.act('marketplace.update', input),
      (message) => ({ ok: false, message }),
    ),
  uninstallMarketplacePlugin: (input) =>
    answered(
      () => extensions.act('marketplace.uninstall', input),
      (message) => ({ ok: false, message }),
    ),
  pluginsList: () => clis.call('cliPlugins.list', {}),
  pluginsDetectAvailability: (input = {}) => clis.call('cliPlugins.availability', input),
  agentLaunchPreview: (input) => clis.call('cliPlugins.launchPreview', input),
  studioPluginStatus: ({ workspaceRoot }) => extensions.call('studioPlugin.status', { workspaceFolder: workspaceRoot }),
  extensionScaffoldHome: async () => (await extensions.call('extensionScaffold.home', {})).folder,
  extensionScaffoldTarget: async (input) => (await extensions.call('extensionScaffold.target', input)).target,
  extensionScaffoldCreate: (input) =>
    answered(
      () => extensions.act('extensionScaffold.create', input),
      (message) => ({ ok: false, code: 'io_error', message }),
    ),
  hostedSourcesFeedGet: () => extensions.call('sourcesFeed.get', {}),
  listThirdPartyModules: () => modules.call('extension.installed', {}),
  listStudioModules: async () => (await modules.call('extension.list', {})).modules,
  // A Studio with no extension host (a WSL, SSH or headless one) adds nothing.
  listExtensionContributions: async () => {
    const client = await windowStudioClient()
    if (!client.supports(STUDIO_EXTENSION_HOST_CAPABILITY)) return { extensions: [], failures: {} }
    return client.request('extension.contributions', {})
  },
  // Every window draws frames from a Studio that offers them: a desktop window,
  // local or paired, stages the document with its shell, and a browser tab loads
  // it inside the Studio's wrapper document.
  drawsExtensionFrames: async () => (await windowStudioClient()).supports(STUDIO_EXTENSION_FRAMES_CAPABILITY),
  opensExtensionEditors: async () => (await windowStudioClient()).supports(STUDIO_EXTENSION_EDITORS_CAPABILITY),
  canWriteFiles: async () => studioGrantAllows((await windowStudioClient()).grant, 'files.writeText'),
  extensionFrame: (request) => frames.call('extension.frame', request),
  extensionCall: (request) =>
    answered(
      () => frames.act('extension.call', request),
      (message) => ({ ok: false, code: 'unavailable', message }),
    ),
  extensionContent: (request) => modules.call('extension.content', request),
  extensionSettings: async (moduleId) => (await modules.call('extension.settings', { moduleId })).values,
  canChangeExtensionSettings: async () => {
    const client = await windowStudioClient()
    return client.supports(STUDIO_EXTENSION_HOST_CAPABILITY) && studioGrantAllows(client.grant, 'extension.setSetting')
  },
  onExtensionSettingsChanged: (cb) =>
    followWindowStudioPush({
      topic: 'extension.settingsChanged',
      params: {},
      capability: STUDIO_EXTENSION_HOST_CAPABILITY,
      onPayload: (payload) => cb(payload.moduleId),
      // What changed while the window was away is not known: read every one again.
      onReopen: () => cb(null),
    }),
  setExtensionSetting: (input) =>
    answered(
      () => modules.act('extension.setSetting', input),
      (message) => ({ ok: false, message }),
    ),
  onExtensionEvents: (moduleId, cb) =>
    followWindowStudioPush({
      topic: 'extension.events',
      params: { moduleId },
      capability: STUDIO_EXTENSION_HOST_CAPABILITY,
      onPayload: cb,
    }),
  onStudioEvents: (moduleId, event, cb) =>
    followWindowStudioPush({
      topic: 'extension.studioEvents',
      params: { moduleId, event },
      capability: STUDIO_EXTENSION_FRAMES_CAPABILITY,
      onPayload: (heard) => cb(heard.payload),
    }),
  onCommandRuns: (cb) =>
    followWindowStudioPush({
      topic: 'extension.commandRuns',
      params: {},
      capability: STUDIO_EXTENSION_HOST_CAPABILITY,
      onPayload: cb,
    }),
  onThirdPartyModulesChanged: (cb) =>
    followWindowStudioPush({
      topic: 'extension.changed',
      params: {},
      capability: STUDIO_EXTENSION_HOST_CAPABILITY,
      onPayload: () => cb(),
      // A change itself carries nothing: the listener reads the list.
      onReopen: () => cb(),
    }),
  setModuleRegistrySnapshot: async (snapshot) =>
    windowStudioIsAnotherMachine() ? { ok: true } : modules.act('extension.reportRegistry', { snapshot }),
}
