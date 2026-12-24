import {
  STUDIO_METHODS,
  parseStudioMethodParams,
  authorizeStudioMethod,
  studioGrantAllows,
  studioGrantPrincipal,
  projectTerminalSession,
  studioRefusedGrantName,
  type ConversationCommand,
  type StudioChatMethod,
  type StudioCommandAnswer,
  type StudioCallerLimit,
  type StudioConversationKey,
  type StudioCreatedConversation,
  type StudioErrorBody,
  type FileWatchEvent,
  type SkillSourceUpdateCheck,
  type HostsListResult,
  type StudioGrant,
  type StudioHandlers,
  type StudioMethod,
  type StudioMethodAnswer,
  type StudioMethodParams,
  type StudioMethodResult,
  type StudioServerInfo,
  type StudioUpdateStatus,
  type ThirdPartyModuleListResult,
  studioScopesGrant,
} from '../../../packages/studio-protocol/src/public'
import type { StudioEditorSaveHooks } from './studio-file-system'
import type { StudioEnvironmentReadiness } from '../../../packages/studio-protocol/src/readiness'
import type {
  StudioEnvironmentWork,
  StudioLaunchTokenChange,
} from '../../../packages/studio-protocol/src/environment-access'
import { signInCli, type SignIns } from '../machine/machine-sign-in'
import { chatAgentSetup } from '../platform/agent-setup-mode'
import type { DistributionTerminalHost } from '../wsl/distribution-terminal-host'
import type { DistributionMachine } from '../wsl/distribution-machine'
import { createHash, randomBytes } from 'node:crypto'
import { posix, win32 } from 'node:path'

import { isLooserCliPermissionPreset, isMostPermissiveCliPermissionPreset } from '../../shared/cli-permission-preset'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import {
  familyOf,
  ok,
  refuse,
  refused,
  serve,
  unknownFolder,
  unserved,
  type Answered,
  type MayName,
  type Refused,
  type StableCode,
  type StudioAsking,
  type TakeUpload,
  type Voice,
} from './studio-rpc-answers'
import { sanitizeEntryMessage } from '../../shared/modules/entry-messages'
import { ceilingAllowsUnaskedTools, clampPresetToCeiling } from '../../shared/permission-ceiling'
import type { ConversationEvent, ConversationImageAttachment, ConversationKey } from '../../shared/conversation-runtime'
import { createStudioUploads, type StudioUploads } from './studio-uploads'
import { refusedOutsideWindow, WINDOW_ONLY } from './studio-browser-reach'
import { boundConversationPage } from '../conversation-stream-shaping'
import type { ClientToolRegistry } from '../tools/client-tool-registry'
import type { StudioPullRequests } from '../pull-requests/pull-request-domain'
import {
  isChatPullRequestRefusal,
  type ChatPullRequestRefusal,
  type ConversationPullRequests,
} from '../../main/automation/conversation-pull-request-tools'
import type { StudioLocalServers } from '../local-servers/local-server-domain'
import type { StudioProcesses } from '../processes/agent-process-domain'
import { tabsForReader, type StudioBrowserTabs } from '../processes/browser-tabs'
import type { StudioTerminalAgents } from '../terminals/terminal-agents'
import type { StudioTerminalCaller, StudioTerminals } from '../terminals/studio-terminals'
import type { CliRuntimes } from '../../main/cli-runtimes'
import type { StudioAgentSettings } from '../agent-settings/agent-settings-domain'
import { createStudioAgentSettingsHandlers } from './studio-agent-settings'
import type { StudioAgentSetup } from '../agent-setup/agent-setup-domain'
import type { StudioAgentSkills } from '../core/studio-agent-skills'
import { createStudioAgentSkillsHandlers, skillSourceUpdatesShown } from './studio-agent-skills'
import { createStudioAgentSetupHandlers } from './studio-agent-setup'
import type { ModuleLifecycle } from '../../main/modules/module-lifecycle'
import type { StudioFileSystem, StudioFileSystemWatch } from '../files/studio-file-system'
import { createStudioFileSystemHandlers, namesAnyPath } from './studio-file-system'
import type { StudioGit } from '../git/studio-git-types'
import { createStudioGitHandlers } from './studio-git'
import type { StudioWorktrees } from '../worktrees/studio-worktrees-types'
import { createStudioWorktreesHandlers } from './studio-worktrees'
import type { StudioWorkspaceSync } from '../workspaces/studio-workspace-sync'
import { createStudioWorkspaceSyncHandlers } from './studio-workspace-sync'
import type { StudioCliCatalogue, StudioExtensions } from '../extensions/extensions-domain'
import { createStudioExtensionsHandlers } from './studio-extensions'
import { createStudioAccessHandlers, type StudioAccessDomain } from './studio-access'
import { extensionInvokerOfGrant, starterOfGrant, surfaceInvokerOfGrant } from './extension-invokers'
import { createStudioWebDevicesHandlers, type StudioWebDevicesDomain } from './studio-web-devices'
import { createStudioWebTabHandlers, type StudioWebTabDomain } from './studio-web-tab'
import { createStudioTailnetHandlers, type StudioTailnetDomain } from './studio-tailnet'
import { shareLinkedLocalServer } from '../local-servers/local-server-share'
import type { StudioModules } from './studio-modules'
import type { StudioChatStores } from '../chat-stores/chat-stores-domain'
import { createStudioChatStoresHandlers } from './studio-chat-stores'
import type { StudioSchedulesDomain } from '../schedules/schedules-domain'
import { createStudioSchedulesHandlers } from './studio-schedules'
import type { StudioPhoneReads } from '../phone/phone-reads'
import { createStudioPhoneReadsHandlers } from './studio-phone-reads'
import type { StudioChatLifecycleDomain } from '../chat-lifecycle/chat-lifecycle-domain'
import { createStudioChatLifecycleHandlers } from './studio-chat-lifecycle'
import type { ChatTransferDomain } from '../chat-transfer/chat-transfer-domain'
import { createStudioChatTransferHandlers } from './studio-chat-transfer'
import { createStudioFileViewsHandlers } from './studio-file-views'
import type { EditorStates } from '../editor-state/editor-state'
import { createStudioResidentsHandlers, type StudioResidents } from './studio-residents'
import { createStudioResidentComputerHandlers, type StudioResidentComputer } from './studio-resident-computer'
import { createStudioAgentSyncHandlers } from './studio-agent-sync'
import { createStudioSpeechHandlers } from './studio-speech'
import type { HomeMachineService } from '../home-machine/home-machine-service'
import { createStudioHomeMachineHandlers } from './studio-home-machine'
import type { AgentSetupImportService } from '../agent-setup-import/agent-setup-import-service'
import type { ContainerSetupReceiver } from '../agent-sync/container-setups'
import type { AgentSetupModeService } from '../machine/agent-setup-mode-service'
import { createStudioSharedPlacesHandlers } from './studio-shared-places'
import type { SharedPlacesService } from '../places/shared-places-service'
import type { FileViews } from '../file-views/file-views'
import type { AgentSecrets } from '../agent-secrets/agent-secrets'
import type { AgentSurfaces } from '../agent-surfaces/agent-surfaces'
import { createRemoteArtwork, type RemoteArtwork } from '../extensions/catalogue/remote-artwork'
import {
  externalStudioUpdates,
  MANUAL_UPDATE_WORDS,
  studioUpdateStatus,
  type StudioUpdates,
} from '../update/studio-updates'
import type {
  StudioAuditEntry,
  StudioDiscovery,
  StudioDiscoveryAnswer,
  StudioChatBackend,
  StudioComposerRead,
  StudioPathPurpose,
  StudioConversationBackend,
  StudioRequestContext,
  StudioChatExportRead,
  StudioEnvironmentAccess,
  StudioContainerChats,
} from './studio-rpc-types'

// The Studio RPC's methods, transport-free: given the grant a client holds at
// this moment, a method and its params, an answer. The connection reads the
// grant live and hands it here on every request, so a narrowed grant or a
// revoked client is refused at the next request, not the next connection.
//
// Three rules sit here rather than in the conversation host, because they are
// about who is asking:
//
// - Scope. Every method's scope comes from STUDIO_METHODS, checked first.
//   Its params are read by the validator the same table holds, and it is
//   answered by its handler in `handlers` below: one per method, typed by the
//   method's contract, so a method without a handler, or a handler answering
//   another shape or an undeclared refusal, does not compile.
// - Ceiling. A paired app's chats run no looser than its ceiling, exactly as a
//   module's do (permission-ceiling.ts), and a call that names a `limit` (the
//   agent another machine calls for, `caller-limit`) no looser than the
//   tighter of the two: a preset it asks for is lowered to the ceiling, none
//   asked for is pinned to it, and naming tools a chat may use unasked needs
//   the loosest ceiling. A caller does not drive a chat that already runs
//   looser than its ceiling — it may read it, interrupt or stop it, deny its
//   requests and lower its preset, but not send to it or approve for it — or
//   the ceiling would hold only for chats the caller started. That one is the
//   conversation host's to refuse, as the command runs, and the runtime's
//   again once any preset change on its way has landed (the ceiling rides
//   with the command as its `limit`): read here first, a preset raised in
//   between would pass. A chat running with tools it may use unasked counts
//   as `bypass` for it, and answering a request for the rest of the
//   conversation (an allow rule for its kind) needs a ceiling of at least
//   `auto`.
// - Command ids. A client's ids are namespaced by the client before they reach
//   the runtime's receipts (`client:<id>:<commandId>`, `owner:<commandId>`), as
//   a module's are (`module:<id>:<commandId>`), so one client can neither
//   collide with nor be answered from another's receipts.
//
// The chat surface (`chat.ts` in the protocol) is served where main hands the
// router a chat backend, to any client its scopes reach. What a client that
// is not an owner names on this disk is held here, by its params: never a
// conversation's or a workspace's folder, never a CLI's own command, and a
// file only inside the folders Studio knows (a search's root, a stat, a
// picture, a file attached to a send). Its session commands reach
// the runtime's durable receipts by the same namespaced ids. Its other
// mutations (starting a session, a revert, a rewind, a fork) address a
// conversation rather than a session, which the runtime keeps no receipts
// for, so this router keeps them: the first answer to an id is the answer to
// every retry of it while this process runs.
//
// What a reply carries is redacted and a failure below is told in stable
// words, except to Studio's own windows (`context.ownWindow`): they are the
// app's own chat view, which reads the same conversations over IPC as they
// are, and a view showing a redacted usage count or a vaguer error than its
// IPC would have is a regression, not a protection.

export type StudioRpcAnswer<M extends StudioMethod = StudioMethod> = StudioMethodAnswer<M>

export type StudioRpcRouter = {
  handle(
    grant: StudioGrant,
    method: StudioMethod,
    params: unknown,
    context?: StudioRequestContext,
  ): Promise<StudioRpcAnswer>
  /** How this Studio is updated and where an update stands: what `update.status` answers. */
  updateStatus(): StudioUpdateStatus
  /** A connection closed: what it staged and did not send waits a little for its reconnect. */
  connectionClosed(connectionId: string, slot?: number): void
  /** Follow a folder for `files.watchPath`, held to what the asker may name. */
  watchPath(
    params: { path: string; includeIgnored?: boolean },
    asking: { grant: StudioGrant; context: StudioRequestContext },
    listener: (event: FileWatchEvent) => void,
  ): Promise<StudioFileSystemWatch | { ok: false; code: 'not_found' | 'unavailable'; message: string }>
  /** Follow a checkout for `git.checkoutChanged`, held to what the asker may name. */
  followCheckout: ReturnType<typeof createStudioGitHandlers>['followCheckout']
  /** A `skillSources.updated` push as this asker is shown it: the local sources it could name, as `checkUpdates` answers. */
  skillSourceUpdatesFor(
    check: SkillSourceUpdateCheck,
    asking: { grant: StudioGrant; context: StudioRequestContext },
  ): Promise<SkillSourceUpdateCheck>
  /** Git's other streams, where this Studio serves git. */
  readonly git: StudioGit | null
  /** The worktree pool's streams, where this Studio serves its worktrees. */
  readonly worktrees: StudioWorktrees | null
  /** The workspace registry's change stream, where this Studio serves its windows' registry. */
  readonly workspaceSync: StudioWorkspaceSync | null
  /** The `hosts.changed` stream, where this Studio lists its computer's machines. */
  readonly hosts: StudioHosts | null
  /** A WSL distribution's: what it says when a CLI may have come or gone on its PATH. */
  readonly onCliPathsChanged: ((listener: () => void) => () => void) | null
  /** The RPC is stopping: timers stop and staged uploads go. */
  close(): void
}

/** The machines a desktop's computer offers (`hosts.*`): the core's host registry. */
export type StudioHosts = {
  list(options: { refresh?: boolean; all?: boolean }): Promise<HostsListResult>
  /** Every time the list may read differently. */
  subscribe(listener: () => void): () => void
}

export type StudioRpcRouterOptions = {
  backend: StudioConversationBackend
  /** What `server.info` answers, without the grant. */
  info: () => Omit<StudioServerInfo, 'grant'>
  audit?: (entry: StudioAuditEntry) => void
  /** Where a refusal's own words go: the client is answered with a stable message instead. */
  log?: (message: string) => void
  /** The chat surface, once main has one to give; null until then, and for a Studio without one. */
  chat?: () => StudioChatBackend | null
  /** Client toolsets; without it, `tools.*` is answered `unavailable`. */
  tools?: ClientToolRegistry
  /** The files on this machine by path; without it, `files.*` by path is answered `unavailable`. */
  fileSystem?: StudioFileSystem
  /** Extensions' `editor.save.before` hooks on a save the person made. */
  editorSaveHooks?: StudioEditorSaveHooks
  /** Git on this machine; without it, `git.*`, `github.*` and `versionControl.*` are answered `unavailable`. */
  git?: StudioGit
  /** The worktrees its agents run in, and deleting settled chats; without it, `worktrees.*` and `settledChats.*` are answered `unavailable`. */
  worktrees?: StudioWorktrees
  /** The desktop's own windows' workspace registry; without it, `workspaceSync.*` and its neighbours are answered `unavailable`. */
  workspaceSync?: StudioWorkspaceSync
  /** The marketplace, the scaffold and the feeds; without it, `extensions` is answered `unavailable`. */
  extensions?: StudioExtensions
  /** The agent CLIs' catalogue (`cliPlugins.*`), for a Studio without `extensions`. */
  cliCatalogue?: StudioCliCatalogue
  /** Who may reach the agents from this machine; without it, `gateway.status`, `mcpHttp.*` and `localApps.*` are answered `unavailable`. */
  access?: StudioAccessDomain
  /** The web listener's paired browsers, once its front door gave them; until then `webDevices.*` is answered `unavailable`. */
  webDevices?: () => StudioWebDevicesDomain | null
  /** A web tab's folder browser and previews, once its front door gave them; until then `webFolders.*` and `webPreviews.*` are `unavailable`. */
  webTab?: () => StudioWebTabDomain | null
  /** The tailnet listener and the machines this one drives; without it, `tailnet.*` and `mesh.*` are answered `unavailable`. */
  tailnet?: StudioTailnetDomain
  /** The pull requests the conversations opened; without it, `pullRequests.*` is answered `unavailable`. */
  pullRequests?: StudioPullRequests
  /** A chat's "Create PR" in its checkout here (`pull-request-create`); absent, its methods are unavailable. */
  pullRequestCreation?: ConversationPullRequests
  /** The local servers the conversations started; without it, `localServers.*` is answered `unavailable`. */
  localServers?: StudioLocalServers
  /** The programs this machine's agents started; without it, `processes.*` is answered `unavailable`. */
  processes?: StudioProcesses
  /** The built-in browser's tabs, the shell's; without it, `browserTabs.*` is answered `unavailable`. */
  browserTabs?: StudioBrowserTabs
  /** The chats of the chat containers this desktop made; without it, `containerChats.list` is answered `unavailable`. */
  containerChats?: StudioContainerChats
  /**
   * What a window asks of a session beside its pty: the peek card and a fresh
   * read of its pull requests. Without it, `terminal.peek` and
   * `terminal.refreshPullRequests` are `unavailable`.
   */
  terminalAgents?: StudioTerminalAgents
  /** The machines this desktop's computer offers; without it, `hosts.*` is answered `unavailable`. */
  hosts?: StudioHosts
  /** What a client reads before it starts a chat; without it, `workspaces.*` and `cliRuntimes.list` are `unavailable`. */
  discovery?: StudioDiscovery
  /** What this machine has and lacks for its background work; without it, `environment.readiness` is answered `unavailable`. */
  readiness?: () => Promise<StudioEnvironmentReadiness>
  /**
   * A ticket for one connection of a window of the desktop that holds this
   * Studio (`environment.windowTicket`); without it, that method is answered
   * `unavailable`. Asked only by the desktop's own shell connection.
   */
  environmentAccess?: StudioEnvironmentAccess
  /** What stopping this Studio would end (`environment.work`); without it, that method is answered `unavailable`. */
  work?: () => StudioEnvironmentWork
  /** What a WSL distribution does for the desktop's WSL terminals (`environment.launchFiles`, `.terminalProcesses`, `.pluginCopy`). */
  terminalHost?: Pick<DistributionTerminalHost, 'launchFiles' | 'processes' | 'pluginCopy'>
  /** What a WSL distribution does on its machine for the desktop (`environment.git`, `.home`). */
  machine?: Pick<DistributionMachine, 'git' | 'home' | 'detectClis' | 'run' | 'onPathsChanged'>
  /** The desktop's WSL terminal agents' launch tokens (`environment.launchTokens`); without it, answered `unavailable`. */
  launchTokens?: (change: { tokens: StudioLaunchTokenChange[]; replace?: boolean }) => number
  /** A CLI's login on this machine with no terminal (`providers.signIn*`); without it, those are answered `unavailable`. */
  signIns?: () => Promise<SignIns>
  /** The terminals on this machine; without it, `terminal.*` is answered `unavailable`. */
  terminals?: StudioTerminals
  /** The CLIs on this machine; without them, `cliRuntimes.*` and `cliVersions.*` are answered `unavailable`. */
  runtimes?: CliRuntimes
  /** The launch settings and the CLIs' texts; without them, `launchSettings.*`, `cliModels.*`, `textGeneration.*` and `commitMessage.*` are. */
  agentSettings?: StudioAgentSettings
  /** What the agents are set up with beyond their CLIs; without it, `memory.*`, `mcp.sync` and the rest are answered `unavailable`. */
  agentSetup?: StudioAgentSetup
  agentSkills?: StudioAgentSkills
  /** The modules beside this Studio; without it, `extension.read` and `extension.operate` are answered `unavailable`. */
  modules?: StudioModules
  /** Where `extension.artwork` reads a catalogue's pictures; one of its own when not given. */
  artwork?: RemoteArtwork
  /** What the Studio keeps beside its chats; without it, `usageLimits.*`, `usageLimitResumes.*`, `scheduledMessages.*`, `usage.report` and `conversationImport.*` are answered `unavailable`. */
  chatStores?: StudioChatStores
  /** The scheduled agents this Studio runs; without them, `schedules.*` is answered `unavailable`. */
  schedules?: StudioSchedulesDomain
  /** The machine's shares and the pull request reads; without them, `shares.list` and `pullRequests.detail`/`.diff` are answered `unavailable`. */
  phoneReads?: StudioPhoneReads
  /** The chats' records beyond their rest; without them, `chat-lifecycle`'s methods are answered `unavailable`. */
  chatLifecycle?: StudioChatLifecycleDomain
  /** Chats that go on on another machine; without it, `chatTransfer.*` is answered `unavailable`. */
  chatTransfers?: ChatTransferDomain
  /** The surfaces that chats' agents drew; without them, `agentSurfaces.act` is answered `unavailable`. */
  agentSurfaces?: Pick<AgentSurfaces, 'act' | 'chatOfViewer'>
  /** The secrets that chats' agents ask for; without them, `agentSecrets.*` is answered `unavailable`. */
  agentSecrets?: Pick<AgentSecrets, 'answer' | 'dismiss'>
  /** The files chats' agents showed; without them, `fileViews.*` is answered `unavailable`. */
  fileViews?: Pick<FileViews, 'read' | 'write'>
  /** What each chat's editor shows; without it, `editorState.read` is answered `unavailable`. */
  editorStates?: Pick<EditorStates, 'read'>
  /** The person's long-lived agents; without them, `residents.*` is answered `unavailable`. */
  residents?: StudioResidents
  /** In those agents' container, their chats and browser; without it, `resident.*` and `computer.*` are answered `unavailable`. */
  residentComputer?: StudioResidentComputer
  /** The home machine; without it, `homeMachine.*` is answered `unavailable`. */
  homeMachine?: HomeMachineService
  /** Which setup the agents here read; without it, `agentSync.setup` and `agentSync.setSetup` are answered `unavailable`. */
  agentSetupMode?: AgentSetupModeService
  /** The one-time import; without it, `agentSync.importOffer` and `agentSync.import` are answered `unavailable`. */
  agentSetupImport?: AgentSetupImportService
  /** In a chat's container, what writes its desktop's setups; without it, `agentSync.receiveSetups` is answered `unavailable`. */
  containerSetups?: ContainerSetupReceiver
  /** The shared list of places; without it, `places.list` is answered `unavailable`. */
  sharedPlaces?: Pick<SharedPlacesService, 'list' | 'introductions' | 'record' | 'revokes'>
  uploads?: StudioUploads
  /** How this Studio is updated; without it, by hand (`update.status` says so, `update.start` is refused). */
  updates?: StudioUpdates
  now?: () => number
}

// How many answers to the chat surface's conversation-level mutations are kept.
const MAX_KEPT_ANSWERS = 256

const OWNER_ONLY = copy.server.studioRpcRouter.thisIsServedToBuildDogs
const SHELL_ONLY = copy.server.studioRpcRouter.thisIsServedOnlyTo
const FOLDER_OWNER_ONLY = copy.server.studioRpcRouter.onlyBuildDogsOwnConnectionsMay
const COMMAND_OWNER_ONLY = copy.server.studioRpcRouter.onlyBuildDogsOwnConnectionsMay2
const NO_CONTEXT: StudioRequestContext = { connectionId: '', slot: 0, ownWindow: false }

/**
 * What a client is told when the work below the router refused or failed: one
 * stable sentence per code. The runtime's and the launch's own words can name
 * paths, processes and other internals, so they go to the log and not to the
 * client; a code with no sentence here is answered as `unavailable`.
 */
const STABLE_MESSAGES: Readonly<Record<StableCode, string>> = {
  unavailable: copy.server.studioRpcRouter.buildDogCouldNotCarryThat,
  not_found: copy.server.studioRpcRouter.buildDogHasNoSuchRecord,
  invalid_params: copy.server.studioRpcRouter.buildDogCouldNotReadThat,
  unsupported_model: copy.server.studioRpcRouter.thatModelIsNotOne,
  unknown_workspace: copy.server.studioRpcRouter.thereIsNoWorkspaceWith,
  workspace_folder_missing: copy.server.studioRpcRouter.thatWorkspaceHasNoProject,
  no_cli_selected: copy.server.studioRpcRouter.noAgentCLIWasNamed,
  cli_not_conversational: copy.server.studioRpcRouter.thatAgentCLIDoesNot,
  unknown_skill: copy.server.studioRpcRouter.aSkillTheRequestNames,
  conversation_start_failed: copy.server.studioRpcRouter.theConversationCouldNotBe,
  worktree_unavailable: copy.server.studioRpcRouter.noWorktreeCouldBeMade,
  unsupported_effort: copy.server.studioRpcRouter.thatEffortIsNotOne,
  unsupported_mode: copy.server.studioRpcRouter.thatAgentCLICannotRun,
  command_id_conflict: copy.server.studioRpcRouter.thatCommandIdWasAlready,
  // Another send to the chat is being prepared: the client tries again after
  // `retryAfterMs` (the SDK does so by itself), rather than failing for good.
  busy: copy.server.studioRpcRouter.buildDogIsBusyWithAnother,
}

function stableCode(code: string | undefined): StableCode {
  return code !== undefined && Object.hasOwn(STABLE_MESSAGES, code) ? (code as StableCode) : 'unavailable'
}

/** The delay a `busy` refusal carries, when there is one to carry. */
const retryAfter = (code: string, retryAfterMs: number | undefined): { retryAfterMs?: number } =>
  code === 'busy' && retryAfterMs !== undefined ? { retryAfterMs } : {}

/** JSON with every object's keys in order, so two spellings of one command hash alike. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value)
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

/**
 * What a command is, for its receipt: its method and its params (but its id),
 * hashed. Kept with the receipt, it tells a retry of the command from another
 * command sent under the same id, which is refused rather than answered with
 * the first one's result.
 */
export function studioCommandFingerprint(method: string, params: unknown): string {
  const { commandId: _id, ...named } = (params ?? {}) as Record<string, unknown>
  // A session command's session is where it went, not what it was: a chat's
  // session is made again when its server restarts, and a command resent to
  // the new one under its id is the same command, answered from the receipt
  // it left in the chat's log.
  const { sessionId: _session, ...unaddressed } = named
  const addressed = method.startsWith('session.') ? unaddressed : named
  // Nor is where its pictures and files were staged: a send whose server
  // restarted is sent again with them staged again, under other upload ids,
  // and is still the same send. How many it carries still says what it is.
  const { uploadIds: staged, fileUploadIds: sentUp, ...rest } = addressed
  if (Array.isArray(staged)) rest.uploadCount = staged.length
  if (Array.isArray(sentUp)) rest.fileUploadCount = sentUp.length
  if (Array.isArray(rest.attachments))
    rest.attachments = rest.attachments.map((attachment: unknown) => {
      if (attachment === null || typeof attachment !== 'object') return attachment
      const { uploadId: _upload, ...named } = attachment as Record<string, unknown>
      return named
    })
  return createHash('sha256')
    .update(`${method}\n${canonicalJson(rest)}`)
    .digest('base64url')
    .slice(0, 32)
}

// How many command ids' fingerprints the router keeps, across every way in.
const MAX_FINGERPRINTS = 4096

/** An opaque id for one refusal, logged beside its real cause. */
export function studioErrorId(): string {
  return randomBytes(6).toString('hex')
}

/** The receipt key a client's command id is held under. */
export function studioRuntimeCommandId(grant: StudioGrant, commandId: string): string {
  return grant.owner ? `owner:${commandId}` : `client:${grant.clientId}:${commandId}`
}

/**
 * An event as a client reads it: the person's message it sent carries the
 * command id the client chose, not the receipt key it is held under here. A
 * client draws its message the moment it sends it and matches the chat's copy
 * to that by its own id, so an id it never chose leaves the message drawn
 * twice until its send is answered, which for a send is when its turn ends.
 * Another client's id stays as it is held: it is no id this one chose.
 */
export function studioClientEvent<E extends ConversationEvent>(grant: StudioGrant, event: E): E {
  if (event.type !== 'user_message') return event
  const held = event.payload?.commandId
  const prefix = studioRuntimeCommandId(grant, '')
  if (typeof held !== 'string' || !held.startsWith(prefix)) return event
  return { ...event, payload: { ...event.payload, commandId: held.slice(prefix.length) } }
}

/** The strictest ceiling under which an app may answer a request for the rest of a conversation. */
const CONVERSATION_RULE_FLOOR = 'auto' as const
const MAX_REMEMBERED_STOPS = 1024
/** How long a keyed send's staged uploads are named by its command id: as long as the host keeps an upload. */
const STAGED_SEND_TTL_MS = 60 * 60_000

/**
 * The always-allow rules as a client that is not an owner reads them: each
 * rule's folder named by the project's name, never by its path, wherever the
 * rule spells it (its folder, a file rule's prefix, its label).
 */
function approvalRulesByProject(
  listed: Extract<StudioMethodResult<'conversation.approvalRules'>, { ok: true }>,
): Extract<StudioMethodResult<'conversation.approvalRules'>, { ok: true }> {
  return {
    ...listed,
    rules: listed.rules.map((rule) => {
      const project = rule.workspaceRoot.split(/[\\/]/u).filter(Boolean).at(-1) ?? ''
      const spellings = [rule.workspaceRoot, ...(rule.matcher.type === 'path' ? [rule.matcher.prefix] : [])]
        .filter((spelling) => spelling.length > 0)
        .sort((left, right) => right.length - left.length)
      const label = spellings.reduce((text, spelling) => text.split(spelling).join(project), rule.label)
      return {
        ...rule,
        workspaceRoot: project,
        matcher: rule.matcher.type === 'path' ? { type: 'path' as const, prefix: project } : rule.matcher,
        label,
      }
    }),
  }
}

/** How long a chat's export read for its first page is held for the pages after it, from its last read. */
const EXPORT_HELD_MS = 5 * 60_000
/**
 * How long an export is still held once the connection that last read it
 * closed: a client sends every unanswered request again on the connection it
 * reconnects with, so a dropped export's next page is asked for there. Past
 * this, nobody is coming back for it.
 */
const EXPORT_HELD_AFTER_CLOSE_MS = 60_000
/** The exports one client may have held at once; a newer one lets go of the oldest. */
const EXPORTS_HELD_PER_CLIENT = 2
/** About as much of an export as one page carries, measured as its JSON. */
const EXPORT_PAGE_CHARS = 4 * 1024 * 1024

/** A discovery read's answer as the method's: its value, or its refusal in the protocol's words. */
function discovered<T>(
  answer: StudioDiscoveryAnswer<T>,
  voice: { redact<V>(value: V): V },
): { ok: true; result: T } | Refused<'not_found' | 'unavailable'> {
  return answer.ok ? ok(voice.redact(answer.value)) : refused(answer)
}

/** Work whose failure is told in its own words: the desktop that holds this Studio asked for it. */
async function attempt<R, C extends 'unavailable' | 'invalid_params'>(
  code: C,
  work: () => R | Promise<R>,
): Promise<Answered<R, C>> {
  try {
    return ok(await work())
  } catch (error) {
    return refuse(code, errorMessage(error))
  }
}

/** A conversation command's members, without the address and the caller's limit the method carries them under. */
function members<P extends { key: StudioConversationKey; commandId: string; limit?: unknown; strictLimit?: unknown }>(
  params: P,
): Omit<P, 'key' | 'commandId' | 'limit' | 'strictLimit'> {
  const { key: _key, commandId: _commandId, limit: _limit, strictLimit: _strictLimit, ...rest } = params
  return rest
}

export function createStudioRpcRouter(options: StudioRpcRouterOptions): StudioRpcRouter {
  const { backend } = options
  const artwork = options.artwork ?? createRemoteArtwork()
  // A refusal from below: logged in its own words under an opaque id, answered
  // in stable ones carrying that id, so a person can quote it and the log
  // still says what really happened.
  const clientFailure = <C extends StableCode>(
    code: C,
    detail: string | undefined,
    context: string,
    retryAfterMs?: number,
  ): Refused<C> => {
    const errorId = studioErrorId()
    options.log?.(`BuildDog RPC ${context} refused (${code}) [${errorId}]: ${detail || STABLE_MESSAGES[code]}`)
    return {
      ok: false,
      error: { code, message: STABLE_MESSAGES[code], errorId, ...retryAfter(code, retryAfterMs) },
    }
  }
  const clientVoice: Voice = {
    redact: (value) => backend.redact(value),
    failed: (code, detail, context) => clientFailure(code, detail, context),
    failedFrom: (code, detail, context, retryAfterMs) => clientFailure(stableCode(code), detail, context, retryAfterMs),
  }
  // Studio's own window hears what its IPC would have said, in the same words.
  const windowFailure = <C extends StableCode>(
    code: C,
    detail: string | undefined,
    retryAfterMs?: number,
  ): Refused<C> => ({
    ok: false,
    error: { code, message: detail || STABLE_MESSAGES[code], ...retryAfter(code, retryAfterMs) },
  })
  const windowVoice: Voice = {
    redact: (value) => value,
    failed: (code, detail) => windowFailure(code, detail),
    failedFrom: (code, detail, _context, retryAfterMs) => windowFailure(stableCode(code), detail, retryAfterMs),
  }
  const now = options.now ?? Date.now
  const uploads = options.uploads ?? createStudioUploads({ now })
  // Answers to the chat surface's conversation-level mutations, by namespaced
  // id, shared while pending so a retry racing the first attempt waits for it.
  const kept = new Map<string, Promise<{ ok: boolean; error?: StudioErrorBody }>>()
  // What each command id named, while this process runs: the receipts the
  // runtime keeps hold the same fingerprint for a session's commands across a
  // restart, and this covers the rest (a create, a revert, a fork, a stop).
  const fingerprints = new Map<string, string>()
  const stopsDone = new Set<string>()
  // A chat's export, read once for its first page and cut into the rest: by
  // client and export id, each with the time it was last read and the
  // connection that last read it; once that one closes, when it closed.
  const exportsHeld = new Map<
    string,
    { read: Extract<StudioChatExportRead, { ok: true }>; at: number; connectionId: string; closedAt?: number }
  >()
  const letGoOfStaleExports = (clock: number) => {
    for (const [id, kept] of exportsHeld)
      if (
        clock - kept.at > EXPORT_HELD_MS ||
        (kept.closedAt !== undefined && clock - kept.closedAt >= EXPORT_HELD_AFTER_CLOSE_MS)
      )
        exportsHeld.delete(id)
  }
  // The one sweep a close arms, so a dropped export is let go of though no
  // other export is asked for.
  let exportSweep: ReturnType<typeof setTimeout> | null = null
  const exportPage = (
    read: Extract<StudioChatExportRead, { ok: true }>,
    offset: number,
  ): StudioMethodResult<'conversation.exportPage'> => {
    // The events, then the pictures, as one run of items a page is cut from.
    const pictures = Object.entries(read.attachments)
    const total = read.events.length + pictures.length
    const events: ConversationEvent[] = []
    const attachments: Record<string, { mediaType: string; dataBase64: string }> = {}
    let at = offset
    let size = 0
    while (at < total) {
      const item = at < read.events.length ? read.events[at]! : pictures[at - read.events.length]!
      const itemSize = JSON.stringify(item).length
      // Every page carries at least one item, however big.
      if (at > offset && size + itemSize > EXPORT_PAGE_CHARS) break
      if (at < read.events.length) events.push(item as ConversationEvent)
      else {
        const [ref, picture] = item as [string, { mediaType: string; dataBase64: string }]
        attachments[ref] = picture
      }
      size += itemSize
      at++
    }
    return { chat: read.chat, events, attachments, nextOffset: at < total ? at : null }
  }
  // Creates still starting, by namespaced id: a retry that arrives while the
  // first attempt is launching shares it, so one id makes one chat. A create
  // that made a chat its own container stays here once it is done (below).
  const creating = new Map<
    string,
    Promise<{ ok: true; conversation: StudioCreatedConversation } | { ok: false; code: string; message: string }>
  >()

  // A key's folder is an owner's to name: it is a path on this disk. Anyone
  // else's key is resolved by its workspace, as on the tailnet; `handle`
  // refuses a folder from anyone else before it gets here.
  function resolve(key: StudioConversationKey, grant: StudioGrant): ConversationKey | null {
    if (key.workspaceRoot !== undefined && grant.owner)
      return { workspaceRoot: key.workspaceRoot, workspaceId: key.workspaceId, agentId: key.agentId }
    return backend.resolveKey(key.workspaceId, key.agentId)
  }
  const noChat = (workspaceId: string) =>
    refuse('not_found', copy.server.studioRpcRouter.noChatInWorkspaceHere(workspaceId))
  const notFound = (key: { workspaceId: string; agentId: string }) =>
    refuse('not_found', copy.server.studioRpcRouter.noConversationInWorkspaceHere(key.agentId, key.workspaceId))

  function audit(
    grant: StudioGrant,
    method: StudioMethod,
    started: number,
    params: {
      key?: { workspaceId: string; agentId: string }
      commandId?: string
      workspaceId?: string
      toolset?: string
      moduleId?: string
      moduleMethod?: string
      panelId?: string
      serverId?: string
      localPort?: number
    },
    answer: StudioRpcAnswer,
    created?: { workspaceId: string; agentId: string },
  ): void {
    const target = created ?? params.key
    options.audit?.({
      clientId: grant.clientId,
      clientName: grant.name,
      tool: method,
      ...(target ? { workspaceId: target.workspaceId, agentId: target.agentId } : {}),
      ...(!target && params.workspaceId ? { workspaceId: params.workspaceId } : {}),
      ...(params.commandId ? { commandId: params.commandId } : {}),
      ...(params.toolset ? { toolset: params.toolset } : {}),
      ...(params.moduleId ? { moduleId: params.moduleId } : {}),
      ...(params.moduleMethod ? { moduleMethod: params.moduleMethod } : {}),
      ...(params.panelId ? { panelId: params.panelId } : {}),
      ...(params.serverId ? { serverId: params.serverId } : {}),
      ...(params.localPort ? { localPort: params.localPort } : {}),
      ok: answer.ok,
      ...(answer.ok ? {} : { code: answer.error.code }),
      durationMs: now() - started,
    })
  }

  /** What a surface panel's action names, for the audit: the extension, its panel and the workspace, from the viewer. */
  function surfaceAuditTargets(
    context: StudioRequestContext,
    read: unknown,
  ): { moduleId?: string; panelId?: string; workspaceId?: string } {
    const viewer = (read as { viewer?: unknown } | null)?.viewer
    const panel =
      typeof viewer === 'string' ? (options.modules?.surfaces()?.panelOf(context.connectionId, viewer) ?? null) : null
    if (!panel) return {}
    return {
      moduleId: panel.extensionId,
      panelId: panel.panelId,
      ...(panel.workspaceId === null ? {} : { workspaceId: panel.workspaceId }),
    }
  }

  /** The chat whose surface a press was on, for its audit. */
  function agentSurfaceAuditTargets(
    context: StudioRequestContext,
    read: unknown,
  ): { key?: { workspaceId: string; agentId: string } } {
    const viewer = (read as { viewer?: unknown } | null)?.viewer
    const chat =
      typeof viewer === 'string' ? (options.agentSurfaces?.chatOfViewer(context.connectionId, viewer) ?? null) : null
    return chat ? { key: { workspaceId: chat.workspaceId, agentId: chat.agentId } } : {}
  }

  type CommandRefused = Refused<StableCode | 'ceiling_exceeded'>

  /**
   * Carry out one conversation command, held to the tighter of the client's
   * ceiling and the call's `limit`: what it was carried as, and the runtime's
   * notice, or why it was refused. Whether the chat runs looser than that is
   * the conversation host's to say, as the command runs (`drivesChat`), not
   * read here first: read here, a preset raised in between would pass.
   */
  async function command(
    asking: StudioAsking,
    params: { key: StudioConversationKey; commandId: string } & StudioCallerLimit,
    command: ConversationCommand,
  ): Promise<
    | { ok: true; carried: ConversationCommand; answer: StudioCommandAnswer; data?: Record<string, unknown> }
    | CommandRefused
  > {
    const { grant, voice, fingerprint } = asking
    const key = resolve(params.key, grant)
    if (!key) return notFound(params.key)
    // A limit narrows the ceiling, never widens it.
    const ceiling = clampPresetToCeiling(params.limit, grant.ceiling) ?? grant.ceiling
    let carried = command
    if (command.kind === 'setPermissionPreset') {
      // Lowered, never refused: the answer names the preset in force. A mode
      // belongs to the preset it was asked with, so one lowered runs its own.
      const preset = clampPresetToCeiling(command.preset, ceiling) ?? command.preset
      carried = {
        kind: 'setPermissionPreset',
        preset,
        ...(preset === command.preset && command.permissionMode ? { permissionMode: command.permissionMode } : {}),
      }
    } else if (
      command.kind === 'resolveApproval' &&
      (command.decision === 'conversation' || command.decision === 'always') &&
      isLooserCliPermissionPreset(CONVERSATION_RULE_FLOOR, ceiling)
    ) {
      // Allowing a kind of request for the rest of the chat is an allow rule,
      // as loose for that kind as `auto` lets edits be, and one that outlives
      // the chat (`always`) is that and more: an app held below `auto`
      // answers one request at a time.
      return refuse(
        'ceiling_exceeded',
        copy.server.studioRpcRouter.allowingARequestForThe(CONVERSATION_RULE_FLOOR, ceiling),
      )
    }
    // Recorded as the send is accepted, not when the command answers: a send
    // is answered when its whole turn has ended, and the turn's tool calls
    // go to the client that sent it. A send that is refused puts back the
    // client before it.
    const undoSender = carried.kind === 'send' ? noteSender(key, asking) : undefined
    const outcome = await backend
      .command(
        key,
        grant.clientId,
        studioRuntimeCommandId(grant, params.commandId),
        carried,
        fingerprint,
        // None to hold it to at the loosest: a call that may drive any chat.
        isMostPermissiveCliPermissionPreset(ceiling) ? undefined : ceiling,
        params.strictLimit,
      )
      .catch((error: unknown) => {
        undoSender?.()
        throw error
      })
    if (!outcome.ok) undoSender?.()
    // The chat runs looser than this call may drive: in the host's words for
    // a call that named its limit, and in the app's own for its ceiling.
    if (!outcome.ok && outcome.code === 'ceiling_exceeded')
      return refuse(
        'ceiling_exceeded',
        params.limit !== undefined && outcome.message
          ? outcome.message
          : copy.server.studioRpcRouter.chatRunsLooserThanApp(ceiling),
      )
    if (!outcome.ok)
      return voice.failedFrom(outcome.code, outcome.message, `conversation.${carried.kind}`, outcome.retryAfterMs)
    return {
      ok: true,
      carried,
      answer: outcome.notice ? { notice: outcome.notice } : {},
      ...(outcome.data ? { data: outcome.data } : {}),
    }
  }

  /**
   * Whether the asking connection is a desktop client's, as the active client
   * record tells them apart: a desktop's own window, and a desktop that reaches
   * the server over the shell port, are. A browser tab never is.
   */
  function askingDesktop({ context }: StudioAsking): boolean {
    return (
      context.browser !== true &&
      (context.ownWindow ||
        context.shell === true ||
        options.tools?.instanceOf(context.connectionId)?.kind === 'desktop')
    )
  }

  /** A client sent a conversation a message, so it is the conversation's active client now. */
  function noteSender(
    conversation: { workspaceId: string; agentId: string },
    asking: StudioAsking,
  ): (() => void) | undefined {
    const tools = options.tools
    if (!tools) return undefined
    return tools.noteSent(
      { workspaceId: conversation.workspaceId, agentId: conversation.agentId },
      { clientId: asking.grant.clientId, desktop: askingDesktop(asking) },
    )
  }

  /** Whether the asking client sent the conversation's latest message: the active client. */
  function sentLatest(conversation: { workspaceId: string; agentId: string }, asking: StudioAsking): boolean {
    const active = options.tools?.activeClientOf(conversation) ?? null
    return active !== null && active.clientId === asking.grant.clientId && active.desktop === askingDesktop(asking)
  }

  /** A command whose answer is the runtime's notice alone. */
  async function plainCommand(
    asking: StudioAsking,
    params: { key: StudioConversationKey; commandId: string },
    carried: ConversationCommand,
  ): Promise<{ ok: true; result: StudioCommandAnswer } | CommandRefused> {
    const done = await command(asking, params, carried)
    return done.ok ? { ok: true, result: done.answer } : done
  }

  async function create(
    params: StudioMethodParams<'conversation.create'>,
    asking: StudioAsking,
  ): Promise<StudioRpcAnswer<'conversation.create'>> {
    const { grant, voice, context } = asking
    const { commandId, limit, ...asked } = params
    const ceiling = clampPresetToCeiling(limit, grant.ceiling) ?? grant.ceiling
    // A folder no workspace names yet, as one path (`a//b/./c/..` is `a/b`),
    // judged where it lands: any for the owner's own connection; for a
    // connection held to the folders Studio knows, only one it may change
    // (an agent writes where it starts), never Studio's own stores.
    const request = asked.folder !== undefined ? { ...asked, folder: oneFolderPath(asked.folder) } : asked
    if (request.folder !== undefined && !(await mayName(request.folder, { grant, context }, 'write')))
      return unknownFolder()
    if (request.allowedTools?.length && !ceilingAllowsUnaskedTools(ceiling))
      return refuse('ceiling_exceeded', copy.server.studioRpcRouter.lettingAChatUseTools)
    const permissionPreset = clampPresetToCeiling(request.permissionPreset, ceiling)
    const capped = {
      ...request,
      permissionPreset,
      // A mode rides only beside the preset it was asked with.
      permissionMode:
        permissionPreset && permissionPreset === request.permissionPreset ? request.permissionMode : undefined,
    }
    if (!capped.permissionPreset) delete capped.permissionPreset
    if (!capped.permissionMode) delete capped.permissionMode
    const launchCommandId = studioRuntimeCommandId(grant, commandId)
    const found = backend.findCreated(launchCommandId)
    if (found) return { ok: true, result: { conversation: found } }
    let pending = creating.get(launchCommandId)
    if (!pending) {
      pending = backend
        .create(
          capped,
          launchCommandId,
          starterOfGrant(grant),
          isMostPermissiveCliPermissionPreset(ceiling) ? undefined : ceiling,
        )
        .catch((error: unknown) => ({
          ok: false as const,
          code: 'conversation_start_failed',
          message: errorMessage(error),
        }))
      creating.set(launchCommandId, pending)
      const settled = pending
      void settled.then((answer) => {
        // A chat in its own container lives on the server there, so `findCreated`, which reads this
        // desktop's own chats, never finds it again. Its answer is kept for this server's run instead,
        // so a client that sends the create again after a dropped connection gets it and makes no
        // second container.
        if (answer.ok && answer.conversation.container) return
        if (creating.get(launchCommandId) === settled) creating.delete(launchCommandId)
      })
    }
    const created = await pending
    if (created.ok) noteSender(created.conversation, asking)
    return created.ok
      ? { ok: true, result: { conversation: created.conversation } }
      : voice.failedFrom(created.code, created.message, 'conversation.create')
  }

  /**
   * The first answer to a namespaced id, for every retry of it; new work
   * otherwise. The id names its method (`keptId`), so what is kept under it
   * is that method's answer.
   */
  function once<A extends { ok: boolean; error?: StudioErrorBody }>(
    id: string,
    work: () => Promise<A>,
    voice: Voice,
    method: string,
    /** Whether a settled answer may be tried again under its id: by default, work that could not be carried out at all. */
    retryable: (settled: { ok: boolean; error?: StudioErrorBody }) => boolean = (settled) =>
      !settled.ok && settled.error?.code === 'unavailable',
  ): Promise<A | Refused<'unavailable'>> {
    const known = kept.get(id) as Promise<A | Refused<'unavailable'>> | undefined
    if (known) {
      kept.delete(id)
      kept.set(id, known)
      return known
    }
    const answer = work().catch((error: unknown): Refused<'unavailable'> =>
      voice.failed('unavailable', errorMessage(error), method),
    )
    kept.set(id, answer)
    while (kept.size > MAX_KEPT_ANSWERS) kept.delete(kept.keys().next().value!)
    // Work that could not be carried out at all may be tried again under its id.
    void answer.then((settled) => {
      if (retryable(settled) && kept.get(id) === answer) kept.delete(id)
    })
    return answer
  }

  const keptId = (method: StudioMethod, grant: StudioGrant, id: string) =>
    `${method}:${studioRuntimeCommandId(grant, id)}`
  const keep = <A extends { ok: boolean; error?: StudioErrorBody }>(
    method: StudioMethod,
    { grant, voice }: StudioAsking,
    commandId: string,
    work: () => Promise<A>,
    retryable?: (settled: { ok: boolean; error?: StudioErrorBody }) => boolean,
  ) => once(keptId(method, grant, commandId), work, voice, method, retryable)

  const updates = options.updates ?? externalStudioUpdates('manual', MANUAL_UPDATE_WORDS)
  const updateStatus = () => {
    const info = options.info()
    return studioUpdateStatus(updates, {
      version: info.server.version,
      protocolVersion: info.protocolVersion,
      minProtocolVersion: info.minProtocolVersion,
    })
  }
  /**
   * Whether a request may name a folder for what it does there: any, for an
   * owner's own connection; otherwise one Studio knows, and to write there
   * (or start an agent or CLI there) one it may change.
   */
  const mayName: MayName = async (path, asking, purpose) => {
    if (namesAnyPath(asking)) return true
    const chat = options.chat?.()
    return chat ? folderAllowed(chat, asking, path, purpose) : false
  }
  const caller = (context: StudioRequestContext): StudioTerminalCaller => ({
    connectionId: context.connectionId,
    windowKey: context.windowKey,
  })
  /**
   * A module method's call, as the hub answers it. A refusal before the module
   * heard the call (not running here, no such method, params it refused) is
   * the protocol's; the module's own answer is the result, its refusals included.
   */
  const moduleCall = (
    method: 'extension.read' | 'extension.operate',
    params: { moduleId: string; method: string; params?: unknown },
    { grant, context }: StudioAsking,
    commandId?: string,
  ) =>
    modules.ask(method, async (hub) => {
      const outcome = await hub.call({
        moduleId: params.moduleId,
        method: params.method,
        access: method === 'extension.operate' ? 'operate' : 'read',
        params: params.params,
        clientId: grant.clientId,
        commandId,
        invoker: extensionInvokerOfGrant(grant, context),
      })
      return outcome.ok ? ok(outcome.answer) : refused(outcome)
    })
  // An operate that never reached the module's handler may be tried again
  // under its id. `unavailable` there is a handler that threw (or answered what
  // no client can read), after it may have sent to a chat, so only a Studio
  // with no modules at all is tried again.
  const operateRefusedBefore = (settled: { ok: boolean; error?: StudioErrorBody }) =>
    !settled.ok &&
    (['extension_unavailable', 'extension_method_unknown', 'invalid_params'].includes(settled.error?.code ?? '') ||
      (settled.error?.code === 'unavailable' && !options.modules))
  /** A change to what runs here, carried out once under its id by the modules' lifecycle. */
  const lifecycleCommand = <R>(
    method: StudioMethod,
    asking: StudioAsking,
    commandId: string,
    work: (lifecycle: ModuleLifecycle) => Promise<R>,
  ) =>
    modules.change(method, asking, commandId, async (hub): Promise<Answered<R>> => {
      const lifecycle = hub.lifecycle()
      if (!lifecycle) return refuse('unavailable', copy.server.studioRpcRouter.thisBuildDogsModulesHaveNot)
      return ok(await work(lifecycle))
    })

  // The domains that this router answers from itself; the rest are its families' (`studio-*.ts`).
  const chat = familyOf(() => options.chat?.(), keep)
  const tools = familyOf(() => options.tools, keep)
  const pullRequests = familyOf(() => options.pullRequests, keep)
  const creation = familyOf(() => options.pullRequestCreation, keep)
  const localServers = familyOf(() => options.localServers, keep)
  const terminals = familyOf(() => options.terminals, keep)
  const environment = familyOf(() => options.environmentAccess, keep)
  const modules = familyOf(() => options.modules, keep)
  const lifecycle = familyOf(() => options.modules?.lifecycle(), keep)
  const surfaces = familyOf(() => options.modules?.surfaces(), keep)
  const secrets = familyOf(() => options.agentSecrets, keep)

  /** A read of the chat surface, as the asker is shown it. */
  const chatRead = <R>(
    method: StudioChatMethod,
    { voice }: StudioAsking,
    work: (chat: StudioChatBackend) => Promise<R>,
  ) => chat.read(method, async (surface) => voice.redact(await work(surface)))
  /**
   * A chat-surface mutation the runtime keeps no receipt for, carried out
   * once under its id: a repeat is answered with the first answer.
   */
  const chatOnce = <R>(
    method: StudioChatMethod,
    asking: StudioAsking,
    commandId: string,
    work: (chat: StudioChatBackend) => Promise<R>,
  ) => chat.command(method, asking, commandId, async (surface) => asking.voice.redact(await work(surface)))
  /** The same, on the conversation that it names. */
  const conversationOnce = <R>(
    method: StudioChatMethod,
    asking: StudioAsking,
    named: { key: StudioConversationKey; commandId: string },
    work: (chat: StudioChatBackend, key: ConversationKey) => Promise<R>,
  ) =>
    chat.ask(method, () =>
      withKey(named.key, asking, (key) => chatOnce(method, asking, named.commandId, (surface) => work(surface, key))),
    )
  /**
   * A command of a session, sent under the client's id as the runtime's receipt
   * holds it. The receipt keeps what the command was, across a restart too.
   */
  const sessionCommand = <P extends { commandId: string }, R>(
    method: StudioChatMethod,
    params: P,
    asking: StudioAsking,
    work: (chat: StudioChatBackend, command: P & { commandFingerprint?: string }) => Promise<R>,
  ) =>
    chatRead(method, asking, (surface) =>
      work(surface, { ...params, commandId: runtimeId(asking.grant, params.commandId), ...stamp(asking.fingerprint) }),
    )

  /** Answer about the conversation a request names, or that there is none here. */
  async function withKey<A>(
    wire: StudioConversationKey,
    { grant }: StudioAsking,
    work: (key: ConversationKey) => A | Promise<A>,
  ): Promise<A | Refused<'not_found'>> {
    const key = resolve(wire, grant)
    return key ? work(key) : notFound(wire)
  }

  /**
   * The folder of a workspace's history: the one an owner names, else the
   * workspace's own, as this Studio resolves a chat's key by its workspace.
   */
  function historyRoot(workspaceId: string, workspaceRoot: string | undefined, grant: StudioGrant): string | null {
    if (workspaceRoot !== undefined && grant.owner) return workspaceRoot
    return backend.resolveKey(workspaceId, 'history')?.workspaceRoot ?? null
  }

  /** A runtime id under the client's namespace, and the kept-answer id of one method's mutation. */
  const runtimeId = (grant: StudioGrant, id: string) => studioRuntimeCommandId(grant, id)
  /** The bytes of an upload that the asking connection staged, spent once by the command. */
  const takeUpload: TakeUpload = ({ grant }, uploadId, commandId, purpose) => {
    const id = runtimeId(grant, commandId)
    const spent = uploads.spend(grant.clientId, [uploadId], id, purpose)
    if (!spent.ok) return refuse(spent.code === 'not_found' ? 'not_found' : 'invalid_params', spent.message)
    return {
      ok: true,
      bytes: spent.pictures[0]!.bytes,
      settle: (kept) => uploads.settle(grant.clientId, id, kept),
    }
  }
  // The files on this machine by path, every server's: the router's one rule
  // for them is who may name which path (`studio-file-system.ts`).
  const fileSystem = createStudioFileSystemHandlers({
    fileSystem: options.fileSystem,
    editorSaveHooks: options.editorSaveHooks,
    kept: keep,
    takeUpload,
  })
  const gitRouting = createStudioGitHandlers({ git: options.git, fileSystem: options.fileSystem, kept: keep })

  /**
   * Whether the person who asks is known to be at another machine: on a paired
   * device, or at the desktop that manages this SSH machine. A browser may be
   * on either machine, so it is not known.
   */
  const askedFromElsewhere = ({ clientId }: StudioGrant): boolean =>
    /^(?:tailnet|carried):/u.test(clientId) ||
    (options.info().environment.hostKind === 'ssh' && !clientId.startsWith('web:'))
  /** A step of a sign-in, answered once per command id: a retried start is the same login, not a second. */
  const signInOnce = <R>(
    method: StudioMethod,
    asking: StudioAsking,
    commandId: string,
    step: (table: SignIns) => R | Promise<R>,
  ) =>
    familyOf(() => options.signIns, keep).command(method, asking, commandId, async (signIns) => step(await signIns()))
  const stamp = (fingerprint: string | undefined) => (fingerprint ? { commandFingerprint: fingerprint } : {})
  // An upload is the client's; its budget is this connection's. Staging needs
  // no chat: a board too large for one frame is staged the same way.
  const holder = ({ grant, context }: StudioAsking) => ({ client: grant.clientId, connection: context.connectionId })

  // A chat the core does not know is not found; any other refusal (no
  // checkout of it here) is the caller's to say.
  const refusedChat = (refusal: ChatPullRequestRefusal, voice: Voice, method: StudioMethod) =>
    refusal.refused.code === 'unknown_workspace' || refusal.refused.code === 'unknown_conversation'
      ? voice.failed('not_found', refusal.refused.message, method)
      : null
  /** What a step of "Create PR" made, or why it was refused, in the core's words. */
  const pullRequestStep = <T extends object>(done: T | ChatPullRequestRefusal, voice: Voice, method: StudioMethod) =>
    isChatPullRequestRefusal(done)
      ? (refusedChat(done, voice, method) ?? voice.failed('unavailable', done.refused.message, method))
      : ok(done)

  // ── Every method's handler ──────────────────────────────────────────────

  const followed = backend.followed ?? {}
  const { terminalHost, machine } = options

  /**
   * A key for what reads or runs in the chat's folder, resolved as `resolve`
   * does, and a folder an owner names held to the ones Studio knows on a
   * connection that is (a browser on the tailnet): a search or a command
   * list there must not reach a folder by naming it.
   */
  async function resolveInFolder(
    wire: StudioConversationKey,
    asking: StudioAsking,
    purpose: StudioPathPurpose,
  ): Promise<ConversationKey | null> {
    if (wire.workspaceRoot !== undefined && !namesAnyPath(asking)) {
      const chat = options.chat?.() ?? null
      if (!chat || !(await folderAllowed(chat, asking, wire.workspaceRoot, purpose))) return null
    }
    return resolve(wire, asking.grant)
  }
  const ids = (key: ConversationKey) => ({ workspaceId: key.workspaceId, agentId: key.agentId })

  /** A composer read as an answer: the chat gone is `not_found`, anything else `unavailable`. */
  function composerAnswer<T>(
    read: StudioComposerRead<T>,
    wire: StudioConversationKey,
    voice: Voice,
    method: StudioMethod,
  ): Answered<T, 'not_found' | 'unavailable'> {
    if (read.ok) return ok(voice.redact(read.answer))
    return read.code === 'unknown_conversation' ? notFound(wire) : voice.failed('unavailable', read.message, method)
  }

  /** A read's code as the method's: a record that is not there, or a request it could not read. */
  const readRefusal = (code: string | undefined) =>
    code === 'not_found' ? 'not_found' : code === 'invalid_input' ? 'invalid_params' : 'unavailable'
  /** A diff read, or why there is none: a step or file the chat's changes do not hold is `not_found`, in its own words. */
  function diffAnswer<T extends object>(
    read: ({ ok: true } & T) | { ok: false; code?: string; message: string },
    voice: Voice,
    method: StudioMethod,
  ): Answered<Omit<{ ok: true } & T, 'ok'>, 'not_found' | 'unavailable'> {
    if (read.ok) {
      const { ok: _ok, ...diff } = read
      return ok(voice.redact(diff))
    }
    return read.code === 'not_found'
      ? refuse('not_found', read.message)
      : voice.failed('unavailable', read.message, method)
  }

  /**
   * A settle refused: no such chat is `not_found`; an agent at work in it is
   * `conflict`, in the record's own words, which name nothing on this disk;
   * anything else `unavailable`.
   */
  function settleRefusal(
    done: { code: string; message: string },
    workspaceId: string,
    voice: Voice,
    method: StudioMethod,
  ): Refused<'not_found' | 'conflict' | 'unavailable'> {
    if (done.code === 'unknown_workspace') return noChat(workspaceId)
    if (done.code === 'working' || done.code === 'stale') return refuse('conflict', done.message)
    return voice.failed('unavailable', done.message, method)
  }

  // A keyed send's pictures and files, made the chat's once per command:
  // spent from this client's uploads and handed to the conversation host,
  // whose ids the send then names. A retry of the send under the same id
  // (after a dropped connection, or a `busy` it waited out) names the same
  // ids again, so the host answers it as the same send, and the uploads it
  // spent are not asked for twice. Kept as long as an upload is.
  const stagedSends = new Map<string, { ids: string[]; at: number }>()
  // A retry that arrives while the first is still staging (a phone that sent
  // again after its socket dropped, mid-upload) waits for that staging rather
  // than staging the same uploads a second time under other host ids.
  const stagingSends = new Map<string, Promise<StagedSend>>()
  type StagedSend =
    { ok: true; ids: string[] } | Refused<'not_found' | 'invalid_params' | 'too_large' | 'busy' | 'unavailable'>
  async function stagedFor(
    params: { key: StudioConversationKey; commandId: string },
    uploadIds: string[],
    asking: StudioAsking,
  ): Promise<StagedSend> {
    const stage = followed.stageUploads
    if (!stage) return refuse('unavailable', copy.server.studioRpcRouter.thisBuildDogDoesNotTake)
    const { grant } = asking
    const at = now()
    for (const [id, kept] of stagedSends) if (at - kept.at > STAGED_SEND_TTL_MS) stagedSends.delete(id)
    const sendId = `${grant.clientId}\n${params.commandId}`
    const kept = stagedSends.get(sendId)
    if (kept) return { ok: true, ids: kept.ids }
    const staging = stagingSends.get(sendId)
    if (staging) return staging
    const made = stageSend(stage, params, uploadIds, grant, sendId, at)
    stagingSends.set(sendId, made)
    try {
      return await made
    } finally {
      if (stagingSends.get(sendId) === made) stagingSends.delete(sendId)
    }
  }
  async function stageSend(
    stage: NonNullable<typeof followed.stageUploads>,
    params: { key: StudioConversationKey; commandId: string },
    uploadIds: string[],
    grant: StudioGrant,
    sendId: string,
    at: number,
  ): Promise<StagedSend> {
    const key = resolve(params.key, grant)
    if (!key) return notFound(params.key)
    const spent = uploads.spend(grant.clientId, uploadIds, sendId, ['picture', 'attachment'])
    if (!spent.ok) return refused(spent)
    const made = await stage(
      key,
      grant.clientId,
      spent.pictures.map((upload) => ({
        purpose: upload.purpose === 'attachment' ? 'attachment' : 'picture',
        mediaType: upload.mediaType,
        ...(upload.name === undefined ? {} : { name: upload.name }),
        bytes: upload.bytes,
      })),
    ).catch((error: unknown) => ({
      ok: false as const,
      code: 'invalid_params' as const,
      message: errorMessage(error),
    }))
    // The host holds the bytes now, or nothing was made of them and the
    // uploads are this client's to send again.
    uploads.settle(grant.clientId, sendId, made.ok)
    if (!made.ok) return made.code === 'not_found' ? notFound(params.key) : refuse('invalid_params', made.message)
    stagedSends.set(sendId, { ids: made.ids, at })
    return { ok: true, ids: made.ids }
  }

  const handlers: StudioHandlers<StudioAsking> = {
    'server.info': (_params, { grant }) => ({ ok: true, result: { ...options.info(), grant } }),
    'server.ping': () => ({ ok: true, result: { at: now() } }),
    'conversation.list': async () => ({ ok: true, result: { conversations: await backend.list() } }),
    'conversation.create': create,

    // The conversation lane's commands, each carried as its own kind.
    'conversation.send': async (p, asking) => {
      const { uploadIds, ...words } = members(p)
      if (!uploadIds?.length) return plainCommand(asking, p, { kind: 'send', ...words })
      // A repeat of a send carried out before (held, or in the chat's log) is
      // answered from that, and needs none of the uploads its first attempt
      // spent, which a restart since has let go of: asked first, or the
      // repeat is refused for them and the client sends the message again
      // under a new id, running its turn twice.
      const key = resolve(p.key, asking.grant)
      if (
        key &&
        (await followed.sentBefore?.(key, asking.grant.clientId, studioRuntimeCommandId(asking.grant, p.commandId)))
      ) {
        uploads.discard(asking.grant.clientId, uploadIds)
        return plainCommand(asking, p, { kind: 'send', ...words })
      }
      const staged = await stagedFor(p, uploadIds, asking)
      if (!staged.ok) return staged
      return plainCommand(asking, p, { kind: 'send', ...words, uploadIds: staged.ids })
    },
    'conversation.interrupt': (p, asking) => plainCommand(asking, p, { kind: 'interrupt' }),
    'conversation.resolveApproval': (p, asking) => plainCommand(asking, p, { kind: 'resolveApproval', ...members(p) }),
    'conversation.answerQuestion': (p, asking) => plainCommand(asking, p, { kind: 'answerQuestion', ...members(p) }),
    'conversation.resolvePlan': (p, asking) => plainCommand(asking, p, { kind: 'resolvePlan', ...members(p) }),
    'conversation.setPermissionPreset': async (p, asking) => {
      const { voice } = asking
      const done = await command(asking, p, { kind: 'setPermissionPreset', ...members(p) })
      if (!done.ok) return done
      const carried = done.carried
      // Carried as the preset it was lowered to, never as another kind.
      if (carried.kind !== 'setPermissionPreset')
        return voice.failed(
          'unavailable',
          // not-copy: The command is always carried as the preset it was lowered to, so only a programming mistake raises this.
          'A preset change was carried as another command.',
          'conversation.setPermissionPreset',
        )
      return {
        ok: true,
        result: {
          permissionPreset: carried.preset,
          ...(carried.permissionMode ? { permissionMode: carried.permissionMode } : {}),
          ...done.answer,
        },
      }
    },
    'conversation.setModel': async (p, asking) => {
      const done = await command(asking, p, { kind: 'setModel', ...members(p) })
      return done.ok ? { ok: true, result: { modelId: p.modelId, ...done.answer } } : done
    },
    'conversation.cancelQueued': (p, asking) => plainCommand(asking, p, { kind: 'cancelQueued', ...members(p) }),
    'conversation.sendQueuedNow': (p, asking) => plainCommand(asking, p, { kind: 'sendQueuedNow', ...members(p) }),
    'conversation.moveQueued': (p, asking) => plainCommand(asking, p, { kind: 'moveQueued', ...members(p) }),
    'conversation.resumeQueued': (p, asking) => plainCommand(asking, p, { kind: 'resumeQueued' }),
    'conversation.stopSubagent': (p, asking) => plainCommand(asking, p, { kind: 'stopSubagent', ...members(p) }),
    'conversation.messageSubagent': (p, asking) => plainCommand(asking, p, { kind: 'messageSubagent', ...members(p) }),
    'conversation.setReasoningEffort': (p, asking) =>
      plainCommand(asking, p, { kind: 'setReasoningEffort', ...members(p) }),
    'conversation.setFastMode': (p, asking) => plainCommand(asking, p, { kind: 'setFastMode', ...members(p) }),
    'conversation.mcpServerAction': async (p, asking) => {
      const done = await command(asking, p, { kind: 'mcpServerAction', ...members(p) })
      if (!done.ok) return done
      // A sign-in's page, and whether the address it ends on can be sent back.
      const { authUrl, takesCallbackUrl } = done.data ?? {}
      return {
        ok: true,
        result: {
          ...done.answer,
          ...(typeof authUrl === 'string' ? { authUrl } : {}),
          ...(takesCallbackUrl === true ? { takesCallbackUrl } : {}),
        },
      }
    },
    'conversation.restartSession': (p, asking) => plainCommand(asking, p, { kind: 'restartSession' }),
    'conversation.scheduleSend': (p, asking) => plainCommand(asking, p, { kind: 'scheduleSend', ...members(p) }),
    'conversation.sendScheduledNow': (p, asking) =>
      plainCommand(asking, p, { kind: 'sendScheduledNow', ...members(p) }),
    'conversation.cancelScheduled': (p, asking) => plainCommand(asking, p, { kind: 'cancelScheduled', ...members(p) }),
    'conversation.usageLimitResume': (p, asking) =>
      plainCommand(asking, p, { kind: 'usageLimitResume', ...members(p) }),

    'conversation.stop': async ({ key: wire, commandId }, { grant, voice, fingerprint }) => {
      const key = resolve(wire, grant)
      if (!key) return notFound(wire)
      const id = runtimeId(grant, commandId)
      // A stop with no session to stop leaves no receipt in the runtime, so
      // it is remembered here: a resend of it never stops a later session.
      if (stopsDone.has(id)) return { ok: true, result: {} }
      const stopped = await backend.stop(key, id, fingerprint)
      if (stopped.ok) {
        stopsDone.add(id)
        while (stopsDone.size > MAX_REMEMBERED_STOPS) stopsDone.delete(stopsDone.values().next().value!)
        return { ok: true, result: {} }
      }
      return voice.failed(
        stopped.code === 'command_id_conflict' ? 'command_id_conflict' : 'unavailable',
        stopped.message,
        'conversation.stop',
      )
    },
    'conversation.loadEarlier': async ({ key: wire, beforeCursor, turnLimit }, { grant, voice }) => {
      const key = resolve(wire, grant)
      if (!key) return notFound(wire)
      const read = await backend.loadEarlier(key, beforeCursor, turnLimit)
      if (!read.ok) return voice.failed('unavailable', read.message, 'conversation.loadEarlier')
      const { page } = boundConversationPage(read.page)
      return {
        ok: true,
        result: {
          page: { ...page, events: page.events.map((event) => studioClientEvent(grant, voice.redact(event))) },
        },
      }
    },
    'conversation.toolDetail': ({ key: wire, toolUseId }, asking) =>
      withKey(wire, asking, async (key) => {
        const read = await backend.toolDetail(key, toolUseId)
        return read.ok
          ? ok({ detail: asking.voice.redact(read.detail) })
          : asking.voice.failed(readRefusal(read.code), read.message, 'conversation.toolDetail')
      }),
    'conversation.event': ({ key: wire, seq, id }, asking) =>
      withKey(wire, asking, async (key) => {
        const read = await backend.event(key, seq, id)
        return read.ok
          ? ok({ event: studioClientEvent(asking.grant, asking.voice.redact(read.event)) })
          : asking.voice.failed(readRefusal(read.code), read.message, 'conversation.event')
      }),
    'conversation.turnDiff': ({ key: wire, turnSeq, path }, asking) =>
      withKey(wire, asking, async (key) =>
        diffAnswer(await backend.turnDiff(key, turnSeq, path), asking.voice, 'conversation.turnDiff'),
      ),
    'conversation.conversationDiff': ({ key: wire, path }, asking) =>
      withKey(wire, asking, async (key) =>
        diffAnswer(await backend.conversationDiff(key, path), asking.voice, 'conversation.conversationDiff'),
      ),

    // ── Beside a followed chat, by its key (`followed.ts`) ─────────────────
    // The conversation host's own, as the tailnet lane serves them.

    'conversation.askSideQuestion': async ({ key: wire, commandId, questionId, question, history }, asking) => {
      const { grant, voice } = asking
      const ask = followed.askSideQuestion
      if (!ask) return unserved('conversation.askSideQuestion')
      // The answer is an agent's, started in the chat's folder.
      const key = await resolveInFolder(wire, asking, 'write')
      if (!key) return notFound(wire)
      return keep('conversation.askSideQuestion', asking, commandId, async () =>
        ok(voice.redact(await ask(key, grant.clientId, questionId, question, history ?? []))),
      )
    },
    'conversation.cancelSideQuestion': ({ questionId }, { grant, voice }) =>
      // Under this client's own id: another client's question is passed over.
      serve('conversation.cancelSideQuestion', followed.cancelSideQuestion, async (cancel) =>
        voice.redact(await cancel(grant.clientId, questionId)),
      ),
    'conversation.picture': async ({ key: wire, ...which }, asking) => {
      const read = followed.picture
      if (!read) return unserved('conversation.picture')
      const key = resolve(wire, asking.grant)
      if (!key) return notFound(wire)
      const picture = await read(
        key,
        which.toolUseId !== undefined
          ? { toolUseId: which.toolUseId, ...(which.image === undefined ? {} : { image: which.image }) }
          : { attachment: which.attachment! },
      )
      if (!picture.ok) return refuse(picture.code, picture.message)
      return { ok: true, result: { mediaType: picture.mediaType, dataBase64: picture.bytes.toString('base64') } }
    },
    'conversation.contextBreakdown': async ({ key: wire }, asking) => {
      const read = followed.contextBreakdown
      if (!read) return unserved('conversation.contextBreakdown')
      const key = await resolveInFolder(wire, asking, 'read')
      if (!key) return notFound(wire)
      return { ok: true, result: asking.voice.redact(await read(key)) }
    },
    'conversation.searchFiles': async ({ key: wire, query, limit }, asking) => {
      const { grant, voice } = asking
      const search = followed.searchFiles
      if (!search) return unserved('conversation.searchFiles')
      const key = await resolveInFolder(wire, asking, 'read')
      if (!key) return notFound(wire)
      // An empty query matches nothing, as the composer's own picker asks none.
      if (!query) return { ok: true, result: { entries: [], truncated: false } }
      return composerAnswer(await search(key, grant.clientId, query, limit), wire, voice, 'conversation.searchFiles')
    },
    'conversation.listCommands': async ({ key: wire, refresh }, asking) => {
      const { grant, voice } = asking
      const list = followed.listCommands
      if (!list) return unserved('conversation.listCommands')
      // Asking the CLI again starts it: for a client that may operate the
      // chat, as the lane's refresh was.
      if (refresh && !studioGrantPrincipal(grant).permissions.has('conversation:operate'))
        return refuse('scope_required', copy.server.studioRpcRouter.thisAppsGrantDoesNot)
      const key = await resolveInFolder(wire, asking, refresh ? 'write' : 'read')
      if (!key) return notFound(wire)
      return composerAnswer(await list(key, refresh === true), wire, voice, 'conversation.listCommands')
    },
    'conversation.settle': async ({ workspaceId, commandId, settled, seen, lastInputAt }, asking) => {
      const { grant, voice } = asking
      const settle = followed.settle
      if (!settle) return unserved('conversation.settle')
      // A retry under its command id is answered with the first answer, not
      // written again over an un-settle that came in between.
      return keep('conversation.settle', asking, commandId, async () => {
        const asked = { ...(seen ? { seen } : {}), ...(lastInputAt !== undefined ? { lastInputAt } : {}) }
        const done = settle(workspaceId, settled !== false, grant.owner, asked)
        return done.ok
          ? ok({ settledAt: done.settledAt })
          : settleRefusal(done, workspaceId, voice, 'conversation.settle')
      })
    },
    'conversation.visit': async ({ workspaceId, visitedAt }, { grant, voice }) => {
      const visit = followed.visit
      if (!visit) return unserved('conversation.visit')
      const done = visit(workspaceId, visitedAt, grant.owner)
      if (done.ok) return { ok: true, result: { lastVisitedAt: done.lastVisitedAt } }
      return done.code === 'unknown_workspace'
        ? noChat(workspaceId)
        : voice.failed('unavailable', done.message, 'conversation.visit')
    },
    'conversation.changesDiff': async ({ key: wire, selection }, asking) => {
      const read = followed.changesDiff
      if (!read) return unserved('conversation.changesDiff')
      return withKey(wire, asking, async (key) =>
        diffAnswer(await read(ids(key), selection), asking.voice, 'conversation.changesDiff'),
      )
    },
    'conversation.changedFile': async ({ key: wire, selection, path }, asking) => {
      const read = followed.changedFile
      if (!read) return unserved('conversation.changedFile')
      return withKey(wire, asking, async (key) =>
        diffAnswer(await read(ids(key), selection, path), asking.voice, 'conversation.changedFile'),
      )
    },

    // ── The chat surface ───────────────────────────────────────────────────

    // What a CLI override names is checked where the backend checks the
    // rest of the start, by the rules its IPC applies.
    'session.start': ({ commandId, ...input }, asking) =>
      chatOnce('session.start', asking, commandId, (surface) => surface.startSession(input)),
    'session.send': async (params, asking) => {
      const surface = options.chat?.()
      if (!surface) return unserved('session.send')
      const { grant, voice, fingerprint } = asking
      const { commandId, attachments, fileUploadIds, ...input } = params
      // A file attached or mentioned by path is read by the agent: a client
      // that is not an owner names only what is inside the folders Studio
      // knows (a mention relative to the chat's folder stays inside it).
      for (const path of [
        ...(input.files ?? []).map((file) => file.path),
        ...(input.mentions ?? []).map((mention) => mention.path),
      ])
        if (!(await pathAllowed(surface, asking, path))) return unknownFolder()
      const id = runtimeId(grant, commandId)
      let pictures: ConversationImageAttachment[] | undefined
      // A repeat of a send the runtime holds a receipt for is answered from
      // it, so it needs none of the pictures the first attempt carried,
      // which may be long gone: it must not be refused for them, or the
      // client sends the message again under a new id and the turn runs
      // twice. Nor is a send to a session the runtime no longer holds (its
      // server restarted since the first attempt, and the pictures went with
      // it): the runtime answers it "session not found", and the client
      // starts the chat again and sends once more under the same id, on a
      // session whose chat log has the receipt.
      const carries = Boolean(attachments?.length || fileUploadIds?.length)
      const receipt = carries ? await surface.commandReceipt({ sessionId: input.sessionId, commandId: id }) : 'none'
      // The ones this attempt staged, given back: nothing is made of them.
      if (receipt !== 'none' && carries)
        uploads.discard(grant.clientId, [
          ...(attachments ?? []).map((attachment) => attachment.uploadId),
          ...(fileUploadIds ?? []),
        ])
      // Files from the client's own disk, sent up beside the message: kept
      // here, where the chat's agent reads them, and attached by their path
      // here, never by the client's.
      const kept: Array<{ path: string; discard: () => void }> = []
      const unkeep = () => {
        for (const file of kept.splice(0)) file.discard()
      }
      if (fileUploadIds?.length && receipt === 'none') {
        const keepFile = followed.keepFile
        if (!keepFile) return refuse('unavailable', copy.server.studioRpcRouter.thisBuildDogCannotKeepFiles)
        const spent = uploads.spend(grant.clientId, fileUploadIds, id, 'attachment')
        if (!spent.ok) return refused(spent)
        try {
          for (const file of spent.pictures)
            kept.push(await keepFile(grant.clientId, { name: file.name ?? 'file', bytes: file.bytes }))
        } catch (error) {
          unkeep()
          uploads.settle(grant.clientId, id, false)
          return refuse('unavailable', copy.server.studioRpcRouter.aFileSentWithThis(errorMessage(error)))
        }
      }
      if (attachments?.length && receipt === 'none') {
        const spent = uploads.spend(
          grant.clientId,
          attachments.map((attachment) => attachment.uploadId),
          id,
        )
        if (!spent.ok) {
          unkeep()
          uploads.settle(grant.clientId, id, false)
          return refused(spent)
        }
        pictures = attachments.map((attachment, index) => {
          const picture = spent.pictures[index]
          const name = attachment.name ?? picture.name
          return {
            id: attachment.id,
            mediaType: picture.mediaType,
            dataBase64: picture.bytes.toString('base64'),
            byteLength: picture.bytes.length,
            ...(name === undefined ? {} : { name }),
          }
        })
      }
      const sent = await surface
        .sendTurn({
          ...input,
          ...(kept.length ? { files: [...(input.files ?? []), ...kept.map(({ path }) => ({ path }))] } : {}),
          // What each mention names is checked by the backend, by the rules its IPC applies.
          ...(pictures ? { attachments: pictures } : {}),
          commandId: id,
          ...stamp(fingerprint),
        })
        .finally(async () => {
          // Recorded, its receipt answers every repeat and the bytes can go;
          // not recorded, nothing ran, and a retry may carry them again.
          if (!pictures && !kept.length) return
          const recorded =
            (await surface.commandReceipt({ sessionId: input.sessionId, commandId: id }).catch(() => 'none')) === 'kept'
          uploads.settle(grant.clientId, id, recorded)
          if (!recorded) unkeep()
        })
      return { ok: true, result: voice.redact(sent) }
    },
    'session.interrupt': (params, asking) =>
      sessionCommand('session.interrupt', params, asking, (surface, command) => surface.interrupt(command)),
    'session.respond': (params, asking) =>
      sessionCommand('session.respond', params, asking, (surface, command) => surface.respond(command)),
    'session.setPermission': (params, asking) =>
      sessionCommand('session.setPermission', params, asking, (surface, command) => surface.setPermission(command)),
    'session.setModel': (params, asking) =>
      sessionCommand('session.setModel', params, asking, (surface, command) => surface.setModel(command)),
    'uploads.begin': (input, asking) => {
      // A file's bytes are only ever spent by `agentSync.receiveSetups` and
      // `homeMachine.send`, which ask the same of a grant: staged only by a
      // client that may send them.
      if (input.purpose === 'file' && !studioGrantAllows(asking.grant, 'agentSync.receiveSetups'))
        return refuse('scope_required', copy.server.studioRpcRouter.thisAppsGrantDoesNot2)
      // An extension's archive is only ever spent by `extension.install`, which is an owner's.
      if (input.purpose === 'extension' && !asking.grant.owner) return refuse('owner_required', OWNER_ONLY)
      const begun = uploads.begin(holder(asking), input)
      return begun.ok ? ok({ uploadId: begun.uploadId, chunkBytes: begun.chunkBytes }) : refused(begun)
    },
    'uploads.append': (input, asking) => {
      const appended = uploads.append(holder(asking), input)
      return appended.ok ? { ok: true, result: { received: appended.received } } : refused(appended)
    },
    'uploads.discard': ({ uploadIds }, { grant }) => ({ ok: true, result: uploads.discard(grant.clientId, uploadIds) }),
    'conversation.revert': ({ commandId, key: wire, ...input }, asking) =>
      conversationOnce('conversation.revert', asking, { key: wire, commandId }, (surface, key) =>
        surface.revert({ ...input, key }),
      ),
    'conversation.rewind': ({ turnSeq, ...named }, asking) =>
      conversationOnce('conversation.rewind', asking, named, (surface, key) => surface.rewind({ key, turnSeq })),
    'conversation.handoff': (named, asking) =>
      conversationOnce('conversation.handoff', asking, named, (surface, key) => surface.handoff({ key })),
    // The fork is the conversation host's, as the tailnet lane's is: written
    // beside the chat, joined to its workspace's records under the name the
    // host gives it, and held under the client's command id. The answer is
    // where it is, so any client opens it as it opens any chat.
    'conversation.fork': async ({ commandId, key: wire, ...point }, { grant, voice, fingerprint }) => {
      const key = resolve(wire, grant)
      if (!key) return notFound(wire)
      const done = await backend.command(
        key,
        grant.clientId,
        studioRuntimeCommandId(grant, commandId),
        { kind: 'fork', ...point },
        fingerprint,
      )
      if (!done.ok) return voice.failedFrom(done.code, done.message, 'conversation.fork', done.retryAfterMs)
      const name = done.data?.name
      if (typeof name !== 'string' || !name)
        return voice.failed('unavailable', copy.server.studioRpcRouter.theForkWasMadeBut, 'conversation.fork')
      return {
        ok: true,
        result: {
          ok: true,
          address: { environmentId: options.info().environment.id, chatId: key.workspaceId, agentId: point.newAgentId },
          name,
        },
      }
    },
    'conversation.attachment': ({ ref }, asking) =>
      chatRead('conversation.attachment', asking, (surface) => surface.attachment(ref)),
    'conversation.planDocument': ({ key: wire, planFilePath, ...input }, asking) =>
      chat.ask('conversation.planDocument', (surface) =>
        withKey(wire, asking, async (key) => {
          // The agent's own plan file is read to see whether it still holds the
          // plan: for a client that is not an owner, only inside the folders
          // Studio knows. Elsewhere, Studio keeps a copy of its own instead.
          const own =
            planFilePath !== undefined && (await folderAllowed(surface, asking, planFilePath, 'read'))
              ? { planFilePath }
              : {}
          return ok(asking.voice.redact(await surface.planDocument({ ...key, ...input, ...own })))
        }),
      ),
    'conversation.exportPage': async ({ key: wire, exportId, offset }, { grant, voice, context }) => {
      const surface = options.chat?.()
      if (!surface?.exportSource) return unserved('conversation.exportPage')
      const key = resolve(wire, grant)
      if (!key) return notFound(wire)
      // Held for this client and this chat: an export id names nothing of another's.
      const held = [grant.clientId, key.workspaceId, key.agentId, exportId].join('\u0000')
      const clock = now()
      letGoOfStaleExports(clock)
      let kept = exportsHeld.get(held)
      if (offset === 0) {
        const read = await surface.exportSource(ids(key))
        if (!read.ok)
          return read.code === 'not_found'
            ? notFound(wire)
            : voice.failed('unavailable', read.message, 'conversation.exportPage')
        kept = { read: voice.redact(read), at: clock, connectionId: context.connectionId }
        exportsHeld.delete(held)
        exportsHeld.set(held, kept)
        const own = [...exportsHeld.keys()].filter((id) => id.startsWith(`${grant.clientId}\u0000`))
        for (const id of own.slice(0, Math.max(0, own.length - EXPORTS_HELD_PER_CLIENT))) exportsHeld.delete(id)
      }
      if (!kept) return refuse('not_found', copy.server.studioRpcRouter.thatExportIsNoLonger)
      kept.at = clock
      kept.connectionId = context.connectionId
      delete kept.closedAt
      const page = exportPage(kept.read, offset)
      if (page.nextOffset === null) exportsHeld.delete(held)
      return { ok: true, result: page }
    },
    'conversation.commands': (input, asking) =>
      chat.ask('conversation.commands', async (surface) => {
        // Asking for a folder's list may run its CLI there (a probe): a client
        // that is not an owner names only a folder Studio knows it may change.
        if (!(await folderAllowed(surface, asking, input.cwd, 'write'))) return unknownFolder()
        return ok({ catalog: asking.voice.redact(await surface.commands(input)) })
      }),
    'providers.list': (input, asking) => chatRead('providers.list', asking, (surface) => surface.providers(input)),
    'providers.models': (input, asking) =>
      chatRead('providers.models', asking, (surface) => surface.providerModels(input)),
    'providers.secretStatus': (input, asking) =>
      chatRead('providers.secretStatus', asking, (surface) => surface.secretStatus(input)),
    'files.search': (search, asking) => fileSystem.byPath.search(search, asking),
    'files.cancelSearch': ({ channel }, { context }) => fileSystem.byPath.cancelSearch(channel, context),
    'files.stat': async ({ path }, asking) => {
      const read = await fileSystem.byPath.stat(path, asking)
      return read.ok ? { ok: true, result: { stat: read.result } } : read
    },
    'files.readImage': async ({ path, purpose }, asking) => {
      const read = await fileSystem.byPath.readImage(path, purpose, asking)
      return read.ok ? { ok: true, result: { dataUrl: read.result } } : read
    },
    'files.repoRoot': async ({ folderPath, hostId }, asking) => {
      const read = await fileSystem.byPath.repoRoot(folderPath, hostId, asking)
      return read.ok ? { ok: true, result: { repoRoot: read.result } } : read
    },
    'session.list': (input, asking) => chatRead('session.list', asking, (surface) => surface.listSessions(input)),
    'session.stop': (params, asking) =>
      sessionCommand('session.stop', params, asking, (surface, command) => surface.stopSession(command)),
    // The runtime keeps no receipt for these, so a repeat under the same id
    // is answered here with the first answer, as a checkpoint's is.
    'session.suspend': ({ commandId, ...input }, asking) =>
      chatOnce('session.suspend', asking, commandId, (surface) => surface.suspendSession(input)),
    'session.mcpServerAction': ({ commandId, ...input }, asking) =>
      chatOnce('session.mcpServerAction', asking, commandId, (surface) => surface.mcpServerAction(input)),
    'session.stopSubagent': ({ commandId, ...input }, asking) =>
      chatOnce('session.stopSubagent', asking, commandId, (surface) => surface.stopSubagent(input)),
    'session.messageSubagent': ({ commandId, ...input }, asking) =>
      chatOnce('session.messageSubagent', asking, commandId, (surface) => surface.messageSubagent(input)),
    'session.askSideQuestion': ({ commandId, ...input }, asking) =>
      chatOnce('session.askSideQuestion', asking, commandId, (surface) => surface.askSideQuestion(input)),
    'session.cancelSideQuestion': (input, asking) =>
      chatRead('session.cancelSideQuestion', asking, (surface) => surface.cancelSideQuestion(input)),
    'session.contextBreakdown': (input, asking) =>
      chatRead('session.contextBreakdown', asking, (surface) => surface.contextBreakdown(input)),
    'session.terminalHandoff': async ({ commandId, ...input }, asking) => {
      const handoff = options.chat?.()?.terminalHandoff
      if (!handoff) return unserved('session.terminalHandoff')
      return chatOnce('session.terminalHandoff', asking, commandId, () => handoff(input))
    },
    'conversation.threads': ({ workspaceId, workspaceRoot }, { grant, voice }) =>
      chat.ask('conversation.threads', async (surface) => {
        const root = historyRoot(workspaceId, workspaceRoot, grant)
        if (!root) return refuse('not_found', copy.server.studioRpcRouter.noWorkspaceHere(workspaceId))
        return ok(voice.redact(await surface.threads({ workspaceId, workspaceRoot: root })))
      }),
    'conversation.search': ({ workspaceId, workspaceRoot, ...search }, { grant, context, voice }) =>
      chat.ask('conversation.search', async (surface) => {
        const root = historyRoot(workspaceId, workspaceRoot, grant)
        if (!root) return refuse('not_found', copy.server.studioRpcRouter.noWorkspaceHere(workspaceId))
        return ok(
          voice.redact(await surface.searchHistory(context.slot, { ...search, workspaceId, workspaceRoot: root })),
        )
      }),
    'conversation.cancelSearch': ({ requestId }, { context }) =>
      chat.read('conversation.cancelSearch', (surface) => {
        surface.cancelHistorySearch(context.slot, requestId)
        return { ok: true }
      }),
    'conversation.approvalRules': (_params, { grant, voice }) =>
      chat.read('conversation.approvalRules', async (surface) => {
        const listed = voice.redact(await surface.approvalRules())
        return grant.owner || !listed.ok ? listed : approvalRulesByProject(listed)
      }),
    'conversation.revokeApprovalRule': ({ commandId, ruleId }, asking) =>
      chatOnce('conversation.revokeApprovalRule', asking, commandId, (surface) => surface.revokeApprovalRule(ruleId)),
    'providers.signIn': (input, asking) => chatRead('providers.signIn', asking, (surface) => surface.signIn(input)),
    'providers.setSecret': ({ commandId, ...input }, asking) =>
      chatOnce('providers.setSecret', asking, commandId, (surface) => surface.setSecret(input)),
    'providers.clearSecret': ({ commandId, ...input }, asking) =>
      chatOnce('providers.clearSecret', asking, commandId, (surface) => surface.clearSecret(input)),

    // ── Client tools ───────────────────────────────────────────────────────

    'tools.offer': ({ toolset, reach }, { context }) =>
      tools.ask('tools.offer', (registry) => {
        const offered = registry.offer(context.connectionId, toolset, reach)
        return offered.ok
          ? ok({ toolset: offered.toolset, wireNames: offered.wireNames, reach: offered.reach })
          : refused(offered)
      }),
    'tools.withdraw': ({ toolset }, { context }) =>
      tools.ask('tools.withdraw', (registry) => {
        const withdrawn = registry.withdraw(context.connectionId, toolset)
        return withdrawn.ok ? ok({ withdrawn: withdrawn.withdrawn }) : refused(withdrawn)
      }),
    // A client's focus hint once ranked where a call went. Nothing reads it
    // now: it is taken and dropped, so that a client that still sends it is answered.
    'tools.focus': () => tools.read('tools.focus', () => ({})),
    'tools.catalog': (_params, { grant }) =>
      tools.read('tools.catalog', (registry) => ({
        toolsets: registry.catalog({ clientId: grant.clientId, owner: grant.owner }),
      })),
    'tools.grants': ({ key: wire }, asking) =>
      tools.ask('tools.grants', (registry) =>
        withKey(wire, asking, (key) => ok({ grants: registry.grantsOf(ids(key)) })),
      ),
    'tools.grant': ({ key: wire, toolset, granted }, asking) =>
      tools.ask('tools.grant', (registry) =>
        withKey(wire, asking, (key) => {
          const answer = registry.grant(ids(key), toolset, granted)
          return answer.ok ? ok({ grants: answer.grants }) : refused(answer)
        }),
      ),

    // ── Pull requests ──────────────────────────────────────────────────────

    'pullRequests.list': (target) => pullRequests.read('pullRequests.list', (record) => record.list(target)),
    'pullRequests.refresh': (target) => pullRequests.read('pullRequests.refresh', (record) => record.refresh(target)),
    // Answered at once: what these two change reports through
    // `pullRequests.changed`, and a turn end must not wait on GitHub.
    'pullRequests.noteWork': (note) =>
      pullRequests.read('pullRequests.noteWork', (record) => {
        void record.noteWork(note).catch((error: unknown) => {
          options.log?.(`A pull request note failed: ${errorMessage(error)}`)
        })
        return {}
      }),
    'pullRequests.noteToolCall': (call) =>
      pullRequests.read('pullRequests.noteToolCall', (record) => {
        void record.noteToolCall(call).catch((error: unknown) => {
          options.log?.(`A tool call could not be read for a pull request: ${errorMessage(error)}`)
        })
        return {}
      }),
    'pullRequests.link': (link) =>
      pullRequests.ask('pullRequests.link', async (record) => {
        const linked = await record.link(link)
        if (!linked.ok)
          return refuse(linked.code === 'not_a_pull_request' ? 'invalid_params' : 'claimed', linked.message)
        return ok({ recorded: linked.recorded, pullRequest: linked.pullRequest })
      }),
    'pullRequests.unwatch': (unwatch) =>
      serve('pullRequests.unwatch', options.pullRequests?.unwatch && options.pullRequests, (record) =>
        record.unwatch!(unwatch),
      ),
    // A chat's "Create PR", every step in its checkout here, for a client that
    // may drive the chat (a paired desktop's window among them). A chat with
    // no checkout here has no state to show; a step asked of one anyway is
    // refused in the core's words. Only an owner is told where the checkout
    // is on this disk.
    'pullRequests.createState': ({ conversation }, { grant, voice }) =>
      creation.ask('pullRequests.createState', async (chats) => {
        const read = await chats.state(conversation)
        if (isChatPullRequestRefusal(read))
          return refusedChat(read, voice, 'pullRequests.createState') ?? ok({ state: null })
        return ok({ state: read.state && !grant.owner ? { ...read.state, gitRoot: null } : read.state })
      }),
    'pullRequests.draft': ({ conversation, draftId }, { grant, voice }) =>
      creation.ask('pullRequests.draft', async (chats) =>
        pullRequestStep(
          await chats.draft(conversation, `client:${grant.clientId}`, draftId),
          voice,
          'pullRequests.draft',
        ),
      ),
    'pullRequests.draftCancel': ({ conversation, draftId }, { grant }) =>
      creation.read('pullRequests.draftCancel', (chats) => {
        chats.cancelDraft(conversation, `client:${grant.clientId}`, draftId)
        return {}
      }),
    'pullRequests.push': ({ conversation, commandId, pin }, asking) =>
      creation.change('pullRequests.push', asking, commandId, async (chats) =>
        pullRequestStep(await chats.push(conversation, pin), asking.voice, 'pullRequests.push'),
      ),
    'pullRequests.create': ({ conversation, commandId, title, body, pin }, asking) =>
      creation.change('pullRequests.create', asking, commandId, async (chats) =>
        pullRequestStep(await chats.create(conversation, { title, body }, pin), asking.voice, 'pullRequests.create'),
      ),

    // ── Local servers ──────────────────────────────────────────────────────

    'workspaces.list': (_params, { voice }) =>
      serve('workspaces.list', options.discovery, async (discovery) => ({
        workspaces: voice.redact(await discovery.workspaces()),
      })),
    'cliRuntimes.list': async ({ cli }, { voice }) =>
      options.discovery ? discovered(await options.discovery.runtimes(cli), voice) : unserved('cliRuntimes.list'),
    'workspaces.checkout': async ({ workspaceId }, { voice }) =>
      options.discovery
        ? discovered(await options.discovery.checkout(workspaceId), voice)
        : unserved('workspaces.checkout'),
    // By a folder only for an owner (`namesFolder`): New chat reads a WSL
    // distribution's or an SSH machine's skills for the folder picked there.
    'workspaces.extensions': async (params, { voice }) =>
      options.discovery
        ? discovered(
            'workspaceRoot' in params
              ? await options.discovery.extensionsAt(params.workspaceRoot, params.cli)
              : await options.discovery.extensions(params.workspaceId, params.cli, params.agentId),
            voice,
          )
        : unserved('workspaces.extensions'),
    'hosts.list': (asked) => serve('hosts.list', options.hosts, (hosts) => hosts.list(asked)),
    'localServers.list': (target) => localServers.read('localServers.list', (servers) => servers.list(target)),
    // Answered once the run has started; its port opening reports through
    // `localServers.changed`.
    'localServers.run': (server) =>
      localServers.ask('localServers.run', async (servers) => {
        const started = await servers.run(server)
        return started.ok ? ok({ started: true }) : refused(started)
      }),
    'localServers.stop': (server) =>
      localServers.ask('localServers.stop', async (servers) => {
        const stopped = await servers.stop(server)
        return stopped.ok ? ok({ stopped: stopped.stopped }) : refused(stopped)
      }),
    'localServers.remove': (server) => localServers.read('localServers.remove', (servers) => servers.remove(server)),
    // A linked server published on this machine's tailnet, for a person who
    // views its chat from a paired machine; the one local servers method a
    // paired device reaches (local-server-share.ts says why).
    'localServers.share': async (server) => {
      if (!options.localServers || !options.tailnet) return unserved('localServers.share')
      const answer = await shareLinkedLocalServer(
        { localServers: options.localServers, tailnet: options.tailnet },
        server,
      )
      return answer.ok ? ok({ url: answer.url, shared: answer.shared, localPort: answer.localPort }) : refused(answer)
    },
    // Read on each ask; a stop reads the machine again before it signals.
    'processes.list': () => serve('processes.list', options.processes, (processes) => processes.list()),
    'processes.stop': ({ ids }) => serve('processes.stop', options.processes, (processes) => processes.stop(ids)),
    // Titles as every read redacts them; addresses without their query,
    // fragment or userinfo for a connection that is not an owner's.
    'browserTabs.list': (_params, { grant, voice }) =>
      serve('browserTabs.list', options.browserTabs, async (tabs) => ({
        tabs: tabsForReader(await tabs.list(), { owner: grant.owner, redact: (value) => voice.redact(value) }),
      })),
    'browserTabs.close': ({ tabId }) =>
      serve('browserTabs.close', options.browserTabs, async (tabs) => ({ closed: await tabs.close(tabId) })),
    // A chat container's chats, as this desktop last read them: the workspace
    // only to a grant that may read workspaces, as that server would answer.
    'containerChats.list': (_params, { grant, voice }) =>
      serve('containerChats.list', options.containerChats, (chats) =>
        voice.redact({
          chats: chats.list({ workspaces: grant.owner || studioScopesGrant(grant.scopes, 'workspaces:read') }),
        }),
      ),

    // ── Terminals ──────────────────────────────────────────────────────────
    // An owner's only, a browser tab of the owner's included. An owner's connection other
    // than the app's own window is sent sessions projected: never a prompt a
    // person typed or a launch's MCP secrets.

    'terminal.list': (_params, { context }) =>
      terminals.read('terminal.list', (all) => ({
        sessions: context.ownWindow ? all.list() : all.list().map((session) => projectTerminalSession(session)),
      })),
    'terminal.status': ({ sessionId }, { context }) =>
      terminals.read('terminal.status', (all) => all.status(sessionId, caller(context))),
    'terminal.open': ({ commandId: _id, ...params }, { context }) =>
      terminals.read('terminal.open', (all) => all.open(params, caller(context))),
    'terminal.resume': ({ commandId: _id, ...params }, { context }) =>
      terminals.read('terminal.resume', (all) => all.resume(params, caller(context))),
    'terminal.write': (params, { grant }) =>
      terminals.read('terminal.write', (all) => ({ written: all.write(params, grant.clientId) })),
    'terminal.ack': ({ sessionId, units }, { context }) =>
      terminals.read('terminal.ack', (all) => {
        all.ack(sessionId, units, caller(context))
        return {}
      }),
    'terminal.resize': ({ sessionId, cols, rows }) =>
      terminals.read('terminal.resize', (all) => {
        all.resize(sessionId, cols, rows)
        return {}
      }),
    'terminal.setVisible': ({ sessionId, visible, freshPane }, { context }) =>
      terminals.read('terminal.setVisible', (all) => {
        all.setVisible(sessionId, visible, freshPane === true, caller(context))
        return {}
      }),
    'terminal.suspend': ({ sessionId }) =>
      terminals.read('terminal.suspend', (all) => {
        all.suspend(sessionId)
        return {}
      }),
    'terminal.close': ({ sessionId }) =>
      terminals.read('terminal.close', (all) => {
        all.close(sessionId)
        return {}
      }),
    'terminal.setReapExempt': ({ sessionId, exempt }) =>
      terminals.read('terminal.setReapExempt', (all) => {
        all.setReapExempt(sessionId, exempt)
        return {}
      }),
    'terminal.takeUndeliveredPrompts': () =>
      terminals.read('terminal.takeUndeliveredPrompts', (all) => ({ prompts: all.takeUndeliveredPrompts() })),
    'terminal.configure': (policy) =>
      terminals.read('terminal.configure', (all) => {
        all.configure(policy)
        return {}
      }),
    'terminal.peek': ({ sessionId }) =>
      serve('terminal.peek', options.terminalAgents, (agents) => agents.peek(sessionId)),
    'terminal.refreshPullRequests': ({ sessionId }) =>
      serve('terminal.refreshPullRequests', options.terminalAgents, async (agents) => ({
        asked: await agents.refreshPullRequests(sessionId),
      })),

    // ── Agent CLIs and launch settings ─────────────────────────────────────

    ...createStudioAgentSettingsHandlers(options.runtimes, options.agentSettings, mayName),
    ...createStudioAgentSetupHandlers(options.agentSetup, mayName),

    // ── Files on this machine, by path ─────────────────────────────────────

    ...fileSystem.handlers,

    // ── Git on this machine ────────────────────────────────────────────────

    ...gitRouting.handlers,

    // ── The worktrees its agents run in, and settled chats ─────────────────

    ...createStudioWorktreesHandlers(options.worktrees, keep),

    // ── The desktop's own windows' workspace registry ──────────────────────

    ...createStudioWorkspaceSyncHandlers(options.workspaceSync, keep),

    // ── What the Studio is extended with ───────────────────────────────────

    ...createStudioExtensionsHandlers({
      extensions: options.extensions,
      cliCatalogue: options.cliCatalogue,
      kept: keep,
      mayName,
    }),

    // ── Who may reach the agents from this machine ─────────────────────────

    ...createStudioAccessHandlers(options.access, keep),

    // ── The browsers paired with the web listener ──────────────────────────

    ...createStudioWebDevicesHandlers(() => options.webDevices?.() ?? null, keep),

    // ── What a web tab asks of the Studio that served it ───────────────────

    ...createStudioWebTabHandlers(() => options.webTab?.() ?? null, keep),

    // ── Who reaches this machine over the tailnet, and the machines it drives ──

    ...createStudioTailnetHandlers(options.tailnet, keep),

    // ── Readiness ──────────────────────────────────────────────────────────

    // What the machine has is a providers read; what waits names schedules
    // (from their prompts) and watched pull requests, which are the chats'
    // business, so a grant that cannot read chats is told none of it.
    'environment.readiness': (_params, { grant, voice }) =>
      serve('environment.readiness', options.readiness, async (readiness) => {
        const read = await readiness()
        const waiting = grant.owner || studioScopesGrant(grant.scopes, 'conversation:read') ? read.waiting : []
        return voice.redact({ ...read, waiting })
      }),

    // ── For the desktop that holds this Studio ─────────────────────────────

    // Only the shell's own connection reaches here (the dispatch refuses
    // every other with `shell` in the table).
    'environment.windowTicket': (params) =>
      environment.ask('environment.windowTicket', (access) =>
        attempt('unavailable', () => access.windowTicket(params)),
      ),
    // The validator held the scopes to the carried ceiling, and the grant is an
    // owner's only where the desktop says that the device is the owner's own
    // there. A ticket names the Studio that the device asked the desktop for:
    // a container made again, or another server on the same route, has
    // another id, and refuses it.
    'environment.deviceTicket': async ({ deviceId, name, scopes, owner, environmentId }, { context }) => {
      const access = options.environmentAccess
      if (!access?.deviceTicket) return unserved('environment.deviceTicket')
      if (environmentId !== options.info().environment.id)
        return refuse('not_found', copy.server.studioRpcRouter.notTheServerAsked)
      return attempt('unavailable', () =>
        access.deviceTicket!({ deviceId, name, scopes, asOwner: owner === true, owner: context.connectionId }),
      )
    },
    'environment.work': () => serve('environment.work', options.work, (work) => work()),
    'environment.launchFiles': async (params) =>
      terminalHost
        ? attempt('unavailable', () => terminalHost.launchFiles(params))
        : unserved('environment.launchFiles'),
    'environment.terminalProcesses': (params) =>
      serve('environment.terminalProcesses', terminalHost, (host) => host.processes(params)),
    'environment.pluginCopy': async () =>
      terminalHost ? attempt('unavailable', () => terminalHost.pluginCopy()) : unserved('environment.pluginCopy'),
    'environment.git': async (params) =>
      machine ? attempt('invalid_params', () => machine.git(params)) : unserved('environment.git'),
    'environment.home': () => serve('environment.home', machine, (own) => own.home()),
    'environment.detectClis': (params) =>
      serve('environment.detectClis', machine, async (own) => ({
        results: await own.detectClis(params.requests, { force: params.force === true }),
      })),
    'environment.run': async (params) =>
      machine ? attempt('invalid_params', () => machine.run(params)) : unserved('environment.run'),
    'environment.launchTokens': (params) =>
      serve('environment.launchTokens', options.launchTokens, (hold) => ({ held: hold(params) })),
    'environment.revokeWindow': ({ windowKey }) =>
      environment.read('environment.revokeWindow', (access) => {
        access.revokeWindow(windowKey)
        return { revoked: true }
      }),
    // A CLI's login here: the provider (a chat's, a CLI's own id, or GitHub's)
    // names a flow this server knows, never a command line.
    // A chat that it names signs in to the folder that its agent runs with.
    'providers.signInStart': ({ commandId, providerId, workspaceId, agentId }, asking) =>
      signInOnce('providers.signInStart', asking, commandId, (table) => {
        const cli = signInCli(providerId)
        if (!cli) return { ok: false as const, message: copy.server.studioRpcRouter.thisChatHasNoCLI }
        const chat = workspaceId && agentId ? { workspaceId, agentId } : undefined
        return table.start(cli, chat && chatAgentSetup(chat), chat, askedFromElsewhere(asking.grant))
      }),
    'providers.signInPaste': ({ commandId, id, code }, asking) =>
      signInOnce('providers.signInPaste', asking, commandId, (table) => table.paste(id, code)),
    'providers.signInWait': ({ commandId, id }, asking) =>
      signInOnce('providers.signInWait', asking, commandId, (table) => table.wait(id)),
    'providers.signInCancel': ({ commandId, id }, asking) =>
      signInOnce('providers.signInCancel', asking, commandId, (table) => {
        table.cancel(id)
        return { ok: true }
      }),

    ...createStudioAgentSkillsHandlers(options.agentSkills, mayName),

    // ── Modules ────────────────────────────────────────────────────────────
    // A module's declared methods. A read is answered each time; an operate
    // once per command id, its handler told the id under the client's
    // namespace, so a handler that sends to a chat is answered from the
    // chat's receipt on a retry rather than sending twice.

    'extension.read': (params, asking) => moduleCall('extension.read', params, asking),
    'extension.operate': ({ commandId, ...params }, asking) =>
      keep(
        'extension.operate',
        asking,
        commandId,
        () => moduleCall('extension.operate', params, asking, runtimeId(asking.grant, commandId)),
        operateRefusedBefore,
      ),

    // An extension's surface panels: who acts is built from this connection's
    // grant as each action reaches the worker, and the panel decides what that
    // one may do.
    // An action is a mutation, audited under its command id. It is not kept in the answers that a resend is
    // matched on: a viewer belongs to one connection, so an action sent again on a new connection names a viewer
    // that is gone and is dropped, and kept panel actions would push out the receipts of chat commands.
    'surfaces.act': ({ viewer, up }, { context }) =>
      surfaces.read('surfaces.act', (hub) => {
        hub.act(context.connectionId, viewer, up)
        return {}
      }),
    // What a person typed in a panel's SecretField, for the extension's own secrets: never for the panel's worker.
    'surfaces.saveSecret': ({ viewer, secret, commandId }, asking) =>
      surfaces.change('surfaces.saveSecret', asking, commandId, async (hub) => {
        const { grant, context } = asking
        const invoker = extensionInvokerOfGrant(grant, context)
        const saved = await hub.saveSecret(context.connectionId, viewer, secret, invoker)
        return saved.ok ? ok({}) : refuse('conflict', saved.message)
      }),
    'surfaces.reopen': ({ viewer, args }, { grant, context }) =>
      surfaces.read('surfaces.reopen', (hub) => {
        hub.reopen(context.connectionId, viewer, args, {
          surface: surfaceInvokerOfGrant(grant),
          extension: extensionInvokerOfGrant(grant, context),
        })
        return {}
      }),
    'agentSurfaces.act': ({ viewer, up }, { context }) =>
      serve('agentSurfaces.act', options.agentSurfaces, (drawn) => {
        drawn.act(context.connectionId, viewer, up)
        return {}
      }),
    // A person's answer to an agent that asked for a secret. The value goes to the asks alone: the audit names the
    // chat and the outcome, and a refusal is one of their own sentences, never what was sent.
    'agentSecrets.save': ({ key: wire, name, values, commandId }, asking) =>
      secrets.ask('agentSecrets.save', (asks) =>
        withKey(wire, asking, (key) =>
          keep('agentSecrets.save', asking, commandId, async () => {
            const saved = await asks.answer(key, name, values, asking.grant.owner ? null : asking.grant.name)
            return saved.ok ? ok({}) : refuse('conflict', saved.message)
          }),
        ),
      ),
    'agentSecrets.dismiss': ({ key: wire, name, commandId }, asking) =>
      secrets.ask('agentSecrets.dismiss', (asks) =>
        withKey(wire, asking, (key) =>
          keep('agentSecrets.dismiss', asking, commandId, async () => {
            const done = await asks.dismiss(key, name, asking.grant.owner ? null : asking.grant.name)
            return done.ok ? ok({}) : refuse('conflict', done.message)
          }),
        ),
      ),

    // ── What the Studio keeps beside its chats ───────────────────────────────

    ...createStudioChatStoresHandlers(options.chatStores, keep),

    // What runs here: listed to any client with extensions:read, changed only by
    // an owner, each change once per command id.
    'extension.list': () => modules.read('extension.list', (hub) => ({ modules: hub.lifecycle()?.list() ?? [] })),
    'extension.setEnabled': ({ moduleId, enabled, commandId }, asking) =>
      lifecycleCommand('extension.setEnabled', asking, commandId, (lifecycle) =>
        lifecycle.setEnabled(moduleId, enabled),
      ),
    // A folder on this machine, or (`extension-upload`) one that the owner sent
    // as an archive: its bytes are spent by this command, and let go of once
    // it is answered, since a repeat is answered with the first answer.
    'extension.install': (params, asking) => {
      const { commandId } = params
      if ('path' in params)
        return lifecycleCommand('extension.install', asking, commandId, (lifecycle) => lifecycle.install(params.path))
      const owner = asking.grant.clientId
      const id = runtimeId(asking.grant, commandId)
      return lifecycleCommand('extension.install', asking, commandId, async (lifecycle) => {
        const taken = uploads.spend(owner, [params.uploadId], id, 'extension')
        if (!taken.ok) return { ok: false as const, message: taken.message }
        try {
          return await lifecycle.installArchive(taken.pictures[0]!.bytes)
        } finally {
          uploads.settle(owner, id, true)
        }
      })
    },
    'extension.approve': ({ moduleId, fingerprint, commandId }, asking) =>
      lifecycleCommand('extension.approve', asking, commandId, (lifecycle) => lifecycle.approve(moduleId, fingerprint)),
    'extension.uninstall': ({ moduleId, commandId }, asking) =>
      lifecycleCommand('extension.uninstall', asking, commandId, (lifecycle) => lifecycle.uninstall(moduleId)),
    // The catalogues: read by any client that reads the extensions; adding
    // one, and installing or updating from one, an owner's, once per command id.
    'extension.catalogues': ({ refresh }) =>
      lifecycle.read('extension.catalogues', async (own) => ({
        catalogues: await own.catalogue.catalogues(refresh === true),
      })),
    'extension.catalogueEntry': ({ catalogue, id }) =>
      lifecycle.read('extension.catalogueEntry', (own) => own.catalogue.entry(catalogue, id)),
    'extension.catalogueImage': ({ catalogue, path, sha256 }) =>
      lifecycle.read('extension.catalogueImage', (own) => own.catalogue.image(catalogue, path, sha256)),
    'extension.artwork': async ({ url }) => ({ ok: true, result: await artwork.image(url) }),
    'extension.catalogueAdd': ({ url, commandId }, asking) =>
      lifecycleCommand('extension.catalogueAdd', asking, commandId, (lifecycle) => lifecycle.catalogue.add(url)),
    'extension.catalogueRemove': ({ url, commandId }, asking) =>
      lifecycleCommand('extension.catalogueRemove', asking, commandId, (lifecycle) => lifecycle.catalogue.remove(url)),
    'extension.installFrom': ({ from, commandId }, asking) =>
      lifecycleCommand('extension.installFrom', asking, commandId, (lifecycle) =>
        lifecycle.catalogue.installFrom(from),
      ),
    'extension.update': ({ moduleId, version, commandId }, asking) =>
      lifecycleCommand('extension.update', asking, commandId, (lifecycle) =>
        lifecycle.catalogue.update(moduleId, version),
      ),
    // Development folders: the owner's, by their place on this disk.
    'extension.devFolders': () =>
      lifecycle.read('extension.devFolders', async (own) => ({ folders: await own.devFolders() })),
    'extension.devLoad': ({ path, commandId }, asking) =>
      lifecycleCommand('extension.devLoad', asking, commandId, (lifecycle) => lifecycle.devLoad(path)),
    'extension.devUnload': ({ path, commandId }, asking) =>
      lifecycleCommand('extension.devUnload', asking, commandId, (lifecycle) => lifecycle.devUnload({ path })),
    // The installed extensions and what they add to a client, read now; the
    // registry a window resolved, kept here.
    'extension.installed': (_params, asking) =>
      lifecycle.read('extension.installed', async (own) => {
        const installed = await own.installed()
        // Where a folder is on this disk is told only to a connection that may
        // name any path; anyone else is told the folder by its name.
        return namesAnyPath(asking) ? installed : withFolderNamesOnly(installed)
      }),
    'extension.contributions': () => lifecycle.read('extension.contributions', (own) => own.contributions()),
    'extension.reportRegistry': ({ snapshot, commandId }, asking) =>
      lifecycleCommand('extension.reportRegistry', asking, commandId, async (lifecycle) =>
        lifecycle.reportRegistry(snapshot),
      ),

    // An extension's surfaces, drawn in frames: the document one is drawn
    // from, built for a connection that may read the extensions, and each host
    // call a frame makes, held by the host's gate to the extension's approval
    // and to this connection's grant, carried out once per command id.
    'extension.frame': (params) =>
      lifecycle.ask('extension.frame', async (own) => {
        const built = await own.frame(params)
        return built.ok ? ok({ hash: built.hash, html: built.html }) : refuse('extension_unavailable', built.message)
      }),
    // What a content extension adds, read and checked here, served as data;
    // and the values of the settings an extension declares.
    'extension.content': (params) =>
      lifecycle.ask('extension.content', async (own) => {
        const answer = await own.content(params)
        return answer.ok ? ok(answer.content) : refuse('extension_unavailable', answer.message)
      }),
    'extension.settings': ({ moduleId }) =>
      lifecycle.ask('extension.settings', async (own) => {
        const answer = await own.settings(moduleId)
        return answer.ok ? ok({ values: answer.values }) : refuse('extension_unavailable', answer.message)
      }),
    'extension.setSetting': ({ moduleId, key, value, commandId }, asking) =>
      lifecycleCommand('extension.setSetting', asking, commandId, (lifecycle) =>
        lifecycle.setSetting(moduleId, key, value),
      ),
    'extension.call': ({ commandId, ...params }, asking) =>
      modules.command('extension.call', asking, commandId, (hub) =>
        hub.frameCall({
          moduleId: params.moduleId,
          frame: params.frame,
          method: params.method,
          params: params.params,
          clientId: asking.grant.clientId,
          commandId: runtimeId(asking.grant, commandId),
          invoker: extensionInvokerOfGrant(asking.grant, asking.context),
        }),
      ),

    // ── Scheduled agents ───────────────────────────────────────────────────

    ...createStudioSchedulesHandlers({
      schedules: options.schedules,
      kept: keep,
      mayName,
      // The pictures and files a schedule keeps come up as a send's do, and
      // are spent under the schedule's command id.
      uploads: {
        spend: ({ grant }, uploadIds, commandId) => {
          const spent = uploads.spend(grant.clientId, uploadIds, `schedules:${commandId}`, ['picture', 'attachment'])
          if (!spent.ok) return spent
          return {
            ok: true,
            files: spent.pictures.map((upload) => {
              const kind = upload.purpose === 'attachment' ? ('file' as const) : ('picture' as const)
              const name =
                upload.name ?? (kind === 'file' ? 'file' : `picture.${upload.mediaType.split('/')[1] ?? 'png'}`)
              return { kind, name, mediaType: upload.mediaType, bytes: upload.bytes }
            }),
          }
        },
        settle: ({ grant }, commandId, kept) => uploads.settle(grant.clientId, `schedules:${commandId}`, kept),
        discard: ({ grant }, uploadIds) => void uploads.discard(grant.clientId, uploadIds),
      },
    }),

    // ── Shares, pull request reads ─────────────────────────────────────────

    ...createStudioPhoneReadsHandlers(options.phoneReads),

    // ── A chat's record beyond its rest ────────────────────────────────────
    // By its workspace, as a settle; each change once per command id.

    ...createStudioChatLifecycleHandlers(options.chatLifecycle, keep),

    // ── A chat that goes on on another machine ─────────────────────────────

    ...createStudioChatTransferHandlers(options.chatTransfers),

    // ── Files a chat's agent showed ────────────────────────────────────────
    // Through the chat that showed them; each save once per command id.

    ...createStudioFileViewsHandlers({
      views: options.fileViews,
      editorStates: options.editorStates,
      sentLatest,
      kept: keep,
    }),

    // ── The person's long-lived agents, and the computer they share ────────

    ...createStudioResidentsHandlers(options.residents, keep),
    ...createStudioResidentComputerHandlers(options.residentComputer, keep),

    // ── The home machine of the person's settings ──────────────────────────
    // The owner's own connections', each command once per command id.

    ...createStudioHomeMachineHandlers(options.homeMachine, keep, takeUpload),

    // ── The setup that the agents here read ────────────────────────────────
    // Anyone who reads the workspaces reads which one it is; only an owner changes it, once per command id.

    ...createStudioAgentSyncHandlers({
      setup: options.agentSetupMode,
      importer: options.agentSetupImport,
      containerSetups: options.containerSetups,
      takeUpload,
      kept: keep,
    }),

    // ── The places that the owner's machines share ─────────────────────────
    // The owner's own connections'. An introduction is the owner's own
    // devices', once per command id.

    // An introduction's answer holds a token, so it is kept for the asking device alone: another of the
    // owner's connections that sends the same command id is checked afresh, never handed the first answer.
    ...createStudioSharedPlacesHandlers(options.sharedPlaces, (method, { grant, voice }, commandId, work) =>
      once(`${keptId(method, grant, commandId)}:${grant.clientId}`, work, voice, method),
    ),

    // ── Dictation ──────────────────────────────────────────────────────────
    // The speech providers that this Studio's extensions contribute. A
    // recording is staged with `uploads.*` and spent by `speech.transcribe`,
    // once per command id, as the asking connection.

    ...createStudioSpeechHandlers(() => options.modules?.speech(), keep, takeUpload),

    // ── Updates ────────────────────────────────────────────────────────────
    // Served on every connection, and on one kept open only for them (an
    // incompatible client's), so their shapes never change.

    'update.status': () => ({ ok: true, result: updateStatus() }),
    'update.start': async (params) => {
      const status = updates.status()
      if (status.method !== 'self') return refuse('update_unavailable', status.manual ?? MANUAL_UPDATE_WORDS)
      const started = await updates.start(params)
      return started.ok
        ? ok({ accepted: true, method: 'self', targetVersion: started.targetVersion })
        : refuse('update_unavailable', started.message)
    },
  }

  /** One method's handler, called with that method's params: the table pairs them, so no cast is needed. */
  async function run<M extends StudioMethod>(
    method: M,
    params: StudioMethodParams<M>,
    asking: StudioAsking,
  ): Promise<StudioRpcAnswer<M>> {
    const handler: StudioHandlers<StudioAsking>[M] = handlers[method]
    return handler(params, asking)
  }

  return {
    updateStatus,
    connectionClosed: (connectionId, slot) => {
      uploads.release(connectionId)
      // The devices the desktop carried here on this connection go with it.
      options.environmentAccess?.ownerClosed?.(connectionId)
      // An export is read page by page on one connection. With it gone, its
      // pages wait only for the reconnect that asks for the next one again.
      let orphaned = false
      for (const held of exportsHeld.values())
        if (held.connectionId === connectionId && held.closedAt === undefined) {
          held.closedAt = now()
          orphaned = true
        }
      if (orphaned) {
        if (exportSweep) clearTimeout(exportSweep)
        exportSweep = setTimeout(() => {
          exportSweep = null
          letGoOfStaleExports(now())
        }, EXPORT_HELD_AFTER_CLOSE_MS)
        exportSweep.unref?.()
      }
      if (slot !== undefined) options.fileSystem?.releaseSlot(slot)
      options.residentComputer?.connectionClosed(connectionId)
    },
    watchPath: (params, asking, listener) => fileSystem.watch(params, asking, listener),
    followCheckout: (checkoutPath, asking, listener) => gitRouting.followCheckout(checkoutPath, asking, listener),
    skillSourceUpdatesFor: (check, asking) =>
      skillSourceUpdatesShown(check, (folder) => mayName(folder, asking, 'read')),
    git: options.git ?? null,
    worktrees: options.worktrees ?? null,
    workspaceSync: options.workspaceSync ?? null,
    hosts: options.hosts ?? null,
    onCliPathsChanged: machine ? (listener) => machine.onPathsChanged(listener) : null,
    close: () => {
      if (exportSweep) clearTimeout(exportSweep)
      exportSweep = null
      exportsHeld.clear()
      uploads.close()
      // And what the conversation host holds for this Studio's clients.
      options.backend.dispose?.()
    },
    async handle(grant, method, params, context = NO_CONTEXT) {
      const spec = STUDIO_METHODS[method]
      const voice = context.ownWindow ? windowVoice : clientVoice
      const started = now()
      let answer: StudioRpcAnswer
      let read: unknown = params
      // The one decision, from the method's declared permissions and the
      // grant as it stands; the refusals keep the codes and words they had.
      const decision = authorizeStudioMethod(grant, method)
      // A name the table does not hold has no spec to audit by: refused here,
      // as the connection refuses it before it ever reaches this router.
      if (!decision.ok && decision.reason === 'unknown_method')
        return refuse('unknown_method', copy.server.studioRpcRouter.noMethod(method))
      // The shell's own: an owner's other clients are refused too.
      if (decision.ok && spec.shell && context.shell !== true) answer = refuse('owner_required', SHELL_ONLY)
      // Studio's own desktop windows': an owner's web tab and app are refused too.
      else if (decision.ok && refusedOutsideWindow(spec, context)) answer = refuse('owner_required', WINDOW_ONLY)
      else if (!decision.ok) {
        answer =
          decision.reason === 'permission_required'
            ? refuse(
                'scope_required',
                copy.server.studioRpcRouter.thisAppsGrantDoesNot3(studioRefusedGrantName(spec, decision.permission)),
              )
            : refuse('owner_required', OWNER_ONLY)
      } else {
        const parsed = parseStudioMethodParams(method, params)
        // A mutation's id names one command: the same id for another one is refused.
        const fingerprint = spec.mutation
          ? studioCommandFingerprint(method, parsed.ok ? parsed.params : null)
          : undefined
        const commandId = spec.mutation && parsed.ok ? (parsed.params as { commandId?: unknown }).commandId : undefined
        const id = typeof commandId === 'string' ? runtimeId(grant, commandId) : undefined
        const known = id === undefined ? undefined : fingerprints.get(id)
        if (!parsed.ok) answer = refuse(parsed.code, parsed.message)
        else if (!grant.owner && namesFolder(parsed.params)) answer = refuse('owner_required', FOLDER_OWNER_ONLY)
        else if (!grant.owner && namesCliCommand(parsed.params)) answer = refuse('owner_required', COMMAND_OWNER_ONLY)
        else if (known !== undefined && known !== fingerprint)
          answer = refuse('command_id_conflict', STABLE_MESSAGES.command_id_conflict)
        else {
          read = parsed.params
          if (id !== undefined && fingerprint !== undefined) {
            fingerprints.delete(id)
            fingerprints.set(id, fingerprint)
            while (fingerprints.size > MAX_FINGERPRINTS) fingerprints.delete(fingerprints.keys().next().value!)
          }
          answer = await run(method, parsed.params, { grant, context, voice, fingerprint }).catch(
            (error: unknown): StudioRpcAnswer => voice.failedFrom('unavailable', errorMessage(error), method),
          )
        }
      }
      // Every mutation is audited, a refused one included: a refusal at the
      // scope or the ceiling is what this log exists to show. Studio's own
      // windows are the app rather than a client of it, and are left out.
      if (spec.mutation && (context.audited ?? !context.ownWindow)) {
        const created =
          answer.ok && method === 'conversation.create'
            ? (answer as StudioRpcAnswer<'conversation.create'> & { ok: true }).result.conversation
            : undefined
        // A share publishes a port on the tailnet: the audit says which.
        const published =
          answer.ok && method === 'localServers.share'
            ? (answer as StudioRpcAnswer<'localServers.share'> & { ok: true }).result.localPort
            : undefined
        audit(
          grant,
          method,
          started,
          {
            ...auditTargets(read),
            ...(published ? { localPort: published } : {}),
            ...(method === 'surfaces.act' || method === 'surfaces.saveSecret'
              ? surfaceAuditTargets(context, read)
              : {}),
            ...(method === 'agentSurfaces.act' ? agentSurfaceAuditTargets(context, read) : {}),
          },
          answer,
          created,
        )
      }
      return answer
    },
  }
}

/**
 * The installed extensions with each unreadable folder named, not placed: its
 * `path` (the folder, or the `extension.json` in it) becomes the folder's name,
 * and an issue's words that still name a place on this disk (a read error's
 * `open '/…/extension.json'`) say the folder's name in its stead, or a plain
 * sentence when some other path remains.
 */
function withFolderNamesOnly(installed: ThirdPartyModuleListResult): ThirdPartyModuleListResult {
  return {
    ...installed,
    modules: installed.modules.map((module) =>
      module.development
        ? {
            ...module,
            development: {
              ...module.development,
              folder: module.development.folder.split(/[\\/]/u).filter(Boolean).at(-1) ?? '',
            },
          }
        : module,
    ),
    rejected: installed.rejected.map((entry) => {
      const segments = entry.path.split(/[\\/]/u).filter(Boolean)
      if (segments.length > 1 && segments.at(-1) === 'extension.json') segments.pop()
      const name = segments.at(-1) ?? ''
      const folder = name ? entry.path.slice(0, entry.path.lastIndexOf(name) + name.length) : ''
      return {
        path: name,
        issues: entry.issues.map((issue) => ({
          ...issue,
          message: sanitizeEntryMessage(
            folder ? issue.message.replaceAll(folder, name) : issue.message,
            copy.server.studioRpcRouter.buildDogCouldNotReadThis,
          ),
        })),
      }
    }),
  }
}

/** A folder as one path, with no trailing separator but a root's: the parser has held it to a whole path. */
function oneFolderPath(folder: string): string {
  const windows = /^[A-Za-z]:[\\/]/u.test(folder) || folder.startsWith('\\')
  const normal = windows ? win32.normalize(folder) : posix.normalize(folder)
  return normal.length > 1 && /[\\/]$/u.test(normal) && !/^[A-Za-z]:[\\/]$/u.test(normal) ? normal.slice(0, -1) : normal
}

/**
 * Whether a connection may name this path for `purpose`: any, if
 * `namesAnyPath`; otherwise only inside the folders Studio knows for it.
 */
async function folderAllowed(
  chat: StudioChatBackend,
  asking: Pick<StudioAsking, 'grant'>,
  path: string,
  purpose: StudioPathPurpose,
): Promise<boolean> {
  if (namesAnyPath(asking)) return true
  return chat.isKnownFolder ? chat.isKnownFolder(path, purpose).catch(() => false) : false
}

/** As `folderAllowed`, for a path a send names for the agent to read: a relative one is the chat's own, unless it climbs out. */
async function pathAllowed(
  chat: StudioChatBackend,
  asking: Pick<StudioAsking, 'grant'>,
  path: string,
): Promise<boolean> {
  const absolute = path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:[\\/]/u.test(path)
  if (absolute) return folderAllowed(chat, asking, path, 'read')
  return namesAnyPath(asking) || !path.split(/[\\/]/u).includes('..')
}

/**
 * Whether parsed params name a CLI's own program (`cliRuntimes[cli].command`,
 * or a detection's or an install's `runtime.command`), which only an owner may.
 */
function namesCliCommand(params: unknown): boolean {
  const runtime = (params as { runtime?: unknown } | null)?.runtime
  if (runtime !== null && typeof runtime === 'object' && 'command' in runtime) return true
  const runtimes = (params as { cliRuntimes?: unknown } | null)?.cliRuntimes
  if (runtimes === null || typeof runtimes !== 'object') return false
  return Object.values(runtimes as Record<string, unknown>).some(
    (override) => override !== null && typeof override === 'object' && 'command' in override,
  )
}

/** Whether parsed params name a conversation or a workspace by its folder, which only an owner may. */
function namesFolder(params: unknown): boolean {
  const named = params as { key?: { workspaceRoot?: unknown }; workspaceRoot?: unknown } | null
  return named?.key?.workspaceRoot !== undefined || named?.workspaceRoot !== undefined
}

// What a request names, for the audit: its conversation (as `key`, or as
// `conversation` where a chat's local server is named) and command id when
// they are where the protocol puts them, the local server it names, and a
// module call's module and method. Never anything else it carries.
function auditTargets(value: unknown): {
  key?: { workspaceId: string; agentId: string }
  commandId?: string
  workspaceId?: string
  toolset?: string
  moduleId?: string
  moduleMethod?: string
  serverId?: string
} {
  if (value === null || typeof value !== 'object') return {}
  const params = value as Record<string, unknown>
  const text = (field: unknown) => (typeof field === 'string' && field ? field.slice(0, 200) : undefined)
  const conversation = params.conversation as Record<string, unknown> | undefined
  const key = (params.key ?? conversation) as Record<string, unknown> | undefined
  // A local server is named by its id beside the chat that linked it.
  const serverId = conversation ? text(params.id) : undefined
  const workspaceId = text(key?.workspaceId)
  const agentId = text(key?.agentId)
  const commandId = text(params.commandId)
  const created = text(params.workspaceId)
  const toolset = text(params.toolset)
  const moduleId = text(params.moduleId)
  const moduleMethod = moduleId ? text(params.method) : undefined
  return {
    ...(workspaceId && agentId ? { key: { workspaceId, agentId } } : {}),
    ...(commandId ? { commandId } : {}),
    ...(created ? { workspaceId: created } : {}),
    ...(toolset ? { toolset } : {}),
    ...(moduleId ? { moduleId } : {}),
    ...(moduleMethod ? { moduleMethod } : {}),
    ...(serverId ? { serverId } : {}),
  }
}
