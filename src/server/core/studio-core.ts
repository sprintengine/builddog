import { LOCAL_MACHINE_MARK_ID, shortHostName } from '../../shared/machine-identity'
import { randomUUID } from 'node:crypto'
import type { McpServerConfig } from '../../shared/electron-api'
import { homedir, hostname } from 'node:os'
import { readRouteEnvironmentIds } from '../environment/route-environment-ids'
import { readKeptStudioEnvironmentId } from '../environment/environment-id'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { normalizeCliPermissionPreset, parseCliPermissionPreset } from '../../shared/cli-permission-preset'
import { conversationWorkingRoot, defaultAgent } from '../../shared/agent-state'
import { cliForConversationProvider, conversationProviderForCli } from '../../shared/conversation-harness'
import { agentSignInName } from '../../../packages/client-runtime/src/public'
import { createSubagentSignIns } from '../../main/subagent-sign-in'
import { isMintedAgentId } from '../../shared/agent-ids'
import {
  getWorkspaceChangeSummary,
  invalidateCheckoutSummary,
  lastKnownCheckoutSummary,
} from '../../main/workspace-change-summary'
import { isMachinePath } from '../../shared/machine-paths'
import { isWorkspaceTombstoned } from '../../shared/workspace-registry'
import { canonicalRoute, shownChatIdsByRoute } from '../../shared/workspace-sync'
import { effectiveAgentLaunchSettings } from '../../shared/launch-settings'
import {
  gitHostIdForPath,
  wslHostId,
  type ExecutionHostId,
  type ExecutionHostSettings,
} from '../../shared/execution-host'
import { ensureSkillInstalled, findBuiltinSkill } from '../../main/builtin-skills'
import { cliResumeCapabilities } from '../../main/cli-resume-capabilities'
import {
  createAgentPermissionResolver,
  type AgentPermissionResolver,
} from '../../main/automation/launch-permission-cap'
import { createConversationGatewayHost } from './conversation-host'
import { createListedChangeCounts } from './listed-change-counts'
import {
  CONVERSATION_COMMANDS_CACHE_FILE,
  createConversationCommandsDiskCache,
} from '../../main/conversation-commands/disk-cache'
import {
  createConversationCommandsService,
  type ConversationCommandsService,
} from '../../main/conversation-commands/service'
import { resolveCheckoutForCwd } from '../../main/checkout-resolve'
import {
  conversationBranchesOf,
  conversationCheckoutsOf,
  conversationHostOf,
  conversationPullRequestsOf,
  conversationLocalServersOf,
  tailnetSelfMachine,
  type ConversationMachineContext,
} from '../../main/automation/tailnet/tailnet-conversation-machine'
import { ConversationApprovalRuleStore } from '../../main/conversation-approval-rules'
import {
  ConversationAttachmentStore,
  CONVERSATION_ATTACHMENTS_DIRECTORY,
  CONVERSATION_TOOL_IMAGES_DIRECTORY,
} from '../../main/conversation-attachment-store'
import { TAILNET_UPLOADS_DIRNAME } from '../../main/automation/tailnet/tailnet-file-uploads'
import { WEB_UPLOADS_DIRNAME } from '../web/web-uploads'
import { agentPolicyRefusal } from '../../main/agent-policy'
import { attachmentImagesRoot } from '../../main/attachment-image-file'
import {
  conversationMcpServer,
  userWideChatMcpServers,
  createConversationLaunchService,
  SUBAGENT_TASK_ORIGIN,
} from '../../main/conversation-launch-service'
import { samePath } from '../../shared/paths'
import { workspaceProjectRootOf } from '../../shared/worktree-paths'
import {
  createPendingFirstMessages,
  FIRST_MESSAGE_CLIENT_ID,
  FIRST_MESSAGE_IMAGES_DIRNAME,
  recoverFirstMessages,
  recoveryHookAs,
} from '../../main/conversation-first-messages'
import { createSubagentAnswers } from '../../main/subagent-answers'
import { createSubagentLifecycle, subagentChangesOf } from '../../main/subagent-lifecycle'
import { createConversationCheckoutChanges } from '../../main/conversation-checkout-changes'
import { isStillAhead } from '../../shared/scheduled-messages'
import { createChatTransferDomain } from '../chat-transfer/chat-transfer-domain'
import { readChatPictures } from '../../main/chat-export/chat-export-source'
import { createConversationImportService } from '../../main/conversation-import/conversation-import-service'
import { createChatSessionRecord, RECORDED_CHAT_PROVIDERS } from '../../main/conversation-import/chat-session-record'
import { createConversationModelCatalog } from '../../main/conversation-model-catalog'
import { ConversationPlanStore } from '../../main/conversation-plan-store'
import { ConversationOutbox } from '../../main/conversation-outbox'
import { createExtensionHooks } from '../extensions/hooks/extension-hooks'
import { createExtensionEvents } from '../extensions/events/extension-events'
import { followStudioEvents } from '../extensions/events/studio-events'
import { followChatCheckoutActivity } from '../git/chat-checkout-activity'
import { getGitRepoWatch } from '../git/checkout-watch'
import { createExtensionTerminals, workspacesShownIn } from '../../main/module-host/extension-terminals'
import { headlessTerminalViewer } from '../terminals/terminal-viewer'
import { isWslHostId, LOCAL_HOST_ID, workspaceHostIdOf } from '../../shared/execution-host'
import { createHookInvokers } from '../extensions/hooks/hook-invokers'
import { activeInvoker } from '../../main/module-host/extension-invocation'
import { ConversationRuntime, type ConversationRuntimeOptions } from '../../main/conversation-runtime'
import { writeDiagnosticLog } from '../../main/diagnostics-service'
import { log } from './diagnostic-log'
import { createGitWorktree, getGitRepoRoot } from '../../main/git'
import { runGitCommand } from '../../main/git-run'
import { listGitWorktrees } from '../../main/git-worktree-list'
import { startedDependencyInstall } from '../../main/worktree-pool/dependency-install'
import { installGitHostResolver, withGitHost } from '../../main/git-run'
import { createHostRegistry, installHostRegistry } from '../../main/hosts/host-registry'
import { createAgentLaunchSettingsStore } from '../../main/launch-settings-store'
import { createAgentInstaller } from '../custom-agents/agent-installer'
import { createAgentRegistry } from '../custom-agents/agent-registry'
import type { PublicFileReader } from '../extensions/catalogue/catalogue-fetch'
import { maskCustomAgentValues } from '../custom-agents/custom-agent-store'
import { createCustomAgentService } from '../custom-agents/custom-agent-service'
import { createStudioKnowledgeBases } from '../agent-setup/knowledge-bases'
import { createStudioNewChatMemory } from '../agent-setup/new-chat-memory'
import {
  ghCloneRepository,
  ghListRepositories,
  gitCloneRepository,
  gitPullRepository,
} from '../../main/knowledge-repositories'
import { setWorktreeBranchPrefixReader } from '../../main/worktree-branch-prefix'
import { setMachineLaunchEnvReader } from '../../main/terminal-launch'
import { formatEnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import { discoveredModelTraits, modelEfforts } from '../../shared/chat-model-traits'
import { readDiscoveredCliModelCatalogs } from '../../main/model-discovery/service'
import { sharedModelManifest } from '../../main/model-discovery/model-manifest-client'
import { getPluginRegistry, listPluginRegistryEntries } from '../../main/plugin-registry-instance'
import { powerActivity } from '../../main/power-activity'
import { refusedSourcesGate } from '../../main/skills/refused-skills'
import { getSharedCredentialStore } from '../../main/secret-store'
import { createWorkspaceRegistryService } from '../../main/workspace-registry-service'
import { createWorkspaceRegistryStore } from '../../main/workspace-registry-store'
import { readRepositoryIdentity } from '../../main/repository-identity'
import { createStudioWorkspaceList } from '../workspaces/studio-workspace-list'
import { createStudioWorkspaceReads } from '../workspaces/studio-workspace-reads'
import { createStudioCliRuntimes } from './studio-cli-runtimes'
import { createWorkspaceExtensionsReader } from './workspace-extensions-reader'
import { createWorkspaceSyncService } from '../../main/workspace-sync-service'
import {
  detectAgentCliAvailability,
  invalidateCliAvailabilityOnHost,
  knownCliAvailability,
} from '../../main/cli-availability'
import { createChatTitler, promptOf } from '../../main/text-generation/chat-titler'
import { generateChatTitle } from '../../main/text-generation/text-generation-service'
import { createTextGenerationSettingsStore } from '../../main/text-generation/text-generation-settings-store'
import {
  createConversationLifecycle,
  latestTurnEnd,
  onlyOwnChatTurn,
} from '../../main/automation/conversation-lifecycle'
import { createConversationMove, isDirectory, moveConversationStorage } from '../../main/automation/conversation-move'
import { conversationSessionWorking, conversationTurnOpen, terminalAgentWorking } from '../../shared/conversation/phase'
import { forkedAgentPatch, forkName } from '../../shared/conversation/fork'
import {
  runsTurnMode,
  type ConversationCliRuntimeOverrides,
  type ConversationMessageOrigin,
  type ConversationPromptHookAs,
} from '../../shared/conversation-runtime'
import { installedStudioPlatform, installStudioPlatform, type StudioPlatform } from '../platform/platform'
import {
  createStudioCliCatalogue,
  createStudioExtensions,
  type StudioExtensionsDeps,
} from '../extensions/extensions-domain'
import { listKnownWorkspaceRoots } from '../../main/workspace-roots'
import { createPullRequestDomain } from '../pull-requests/pull-request-domain'
import { createLocalServerDomain } from '../local-servers/local-server-domain'
import { createAgentProcessDomain } from '../processes/agent-process-domain'
import {
  localConversationBackend,
  newestSessionOf,
  refuseOtherEnvironments,
  type ConversationBackend,
} from './conversation-backend'
import type { EnvironmentClients } from '../../shared/environment-clients'
import { knownMachineRoutes } from '../environment/known-machines'
import { combineEnvironmentClients, createWslEnvironmentClients } from '../wsl/wsl-environment-clients'
import type { WslServers } from '../wsl/desktop-wsl-servers'
import { followRelayedAgentState } from '../wsl/agent-state-relay'
import { createWslLaunchTokens } from '../wsl/wsl-launch-tokens'
import { createWslTerminalSessions, terminalHostOf, type WslTerminalSessions } from '../wsl/wsl-terminal-host-client'
import { createWslMachineAccess, followCliPathsChanged } from '../wsl/wsl-machine-client'
import { WslSetupError } from '../../main/hosts/wsl-setup-error'
import type { StudioRole } from './data-dir'
import { openDataDirDatabase, takeDataDir } from './take-data-dir'
import { chatKey } from '../db/chat-logs'
import { sweepDataFolder } from './data-folder-sweep'
import { beginChatMoveStatements, endChatMove, settleInterruptedChatMoves, undoChatMoveStatements } from './chat-moves'
import { startChatSearchFill } from '../db/chat-search'
import { createFreeSpaceReclaimer } from '../db/free-space'
import { createSnapshotStorage } from '../db/snapshot-storage'
import { conversationStorageSegment } from '../../main/conversation-index'
import { workspaceStorePath } from '../../main/workspace-store'
import { retireDogChat } from './retired-dog-chat'
import { createResidentsComputer, RESIDENTS_ENV } from '../residents/computer/residents-computer'
import { capPermissionPreset } from '../../shared/policy/policy-limits'
import { residentsBrowserAllowed } from '../../shared/residents'
import { policyInForce } from '../policy/machine-policy'
import { keepExtensionApprovalsIn } from '../../main/modules/extension-approvals'
import { createUsageLimitsRefresher, usageLimitReads } from '../../main/usage-limits/refresh'
import { createBackgroundAgentWakes } from './background-agent-wakes'
import { isSettledWorkspace } from '../../shared/workspace-lifecycle'
import { usageLimitProviderOfConversation } from '../../shared/usage-limits'
import { usageLimitsStore, usageRateLimit } from '../../main/usage-limits/store'
import { createStudioUsageLimitResumes, studioConversationUsageLimits } from './studio-usage-limit-resumes'
import { studioPullRequestWakes } from './studio-pull-request-wakes'
import { createStudioScheduledAgents } from './studio-scheduled-agents'
import { createEnvironmentReadiness } from '../environment/environment-readiness'
import { sharedGhRunner } from '../../main/github/gh'
import { createStudioScheduledMessages, studioHeldMessages, studioScheduledSends } from './studio-scheduled-messages'
import { AGENT_COMPACT_ORIGIN, createStudioAutoCompact, sendStudioCompaction } from './studio-auto-compact'
import { createConversationSelfCompact } from '../../main/automation/conversation-self-compact'
import { createFileViews } from '../file-views/file-views'
import { createEditorStates } from '../editor-state/editor-state'
import { createAgentSecrets, type AgentSecrets } from '../agent-secrets/agent-secrets'
import { createSecretMask } from '../agent-secrets/secret-mask'
import { createMcpServerForm } from '../mcp-servers/mcp-server-form'
import { createMcpServerValueStore, MCP_SERVER_VALUES_FILE } from '../mcp-servers/mcp-server-values'
import { createAgentSurfaces } from '../agent-surfaces/agent-surfaces'
import { createArtifacts } from '../artifacts/artifacts'
import { createElsewhereThreads, type ElsewhereThreads } from '../projects/elsewhere-threads'
import { everySubagent } from '../projects/every-subagent'
import { artifactLinkFor, chatLinkFor } from '../../../packages/studio-protocol/src/chat-link'
import { subagentLiveStatusOf } from '../../shared/conversation/subagentStatus'
import { createProjectAgent, type ProjectAgent } from '../projects/project-agent'
import { studioProjectRoutineChats } from './studio-project-routines'
import { createProjects } from '../projects/projects'
import { PROJECTS_DIRNAME } from '../projects/projects-store'
import { createSettledChatsSettingsStore } from '../../main/settled-chats-settings-store'
import { machineLaunchEnvOf, personSettingsFor } from '../../shared/person-settings'
import { createPersonSettingsPush, type PersonSettingsPush } from './person-settings-push'
import { createPersonSettingsReceiver, type PersonSettingsReceiver } from './person-settings-receiver'
import { createShownChatsPush, type ShownChatsPush } from './shown-chats-push'
import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { createStudioSettlement } from './studio-settlement'
import { createStudioWorktreePool, WORKTREE_QUIT_WAIT_MS } from './studio-worktree-pool'
import { createStudioAgents } from './studio-agent-services'
import type { StudioAgentSkillsDeps } from './studio-agent-skills'
import {
  createStudioAgentTerminals,
  type StudioAgentTerminals,
  type StudioTerminalHost,
} from './studio-agent-terminals'
import { copy } from '../../shared/copy'
import {
  chatAgentSetup,
  machineAgentSetup,
  onMachineAgentSetupNoted,
  setChatAgentSetupResolver,
} from '../platform/agent-setup-mode'
import { createAgentSetupImportService, type RecentChatSession } from '../agent-setup-import/agent-setup-import-service'
import { sessionsMoveFor } from '../agent-setup-import/session-copy'
import { STUDIO_DATABASE_FILENAME } from '../db/database'
import { workspaceLastActiveAt } from '../../shared/workspace-lifecycle'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/public'
import { trimMessageText } from '../../shared/conversation/messageText'

// The client id that a switch of a long-lived agent's model is sent under.
const RESIDENTS_CLIENT_ID = 'studio-residents'

// The Studio core: the services the server owns (studio-server design, section
// 4.1), composed once. The desktop builds it inside Electron main, from
// `createAppServices`, with the Electron platform; the standalone server
// (src/server/main.ts) builds it under plain Node with the Node platform. Both
// go through this function, so there is one wiring of the core and not two
// that drift.
//
// What is here: launch settings and the machines they name, the workspace
// registry and its sync, git's machine resolver, the conversation runtime and
// the backend every caller drives chats through (providers, checkpoints, the
// thread index and transcripts are the runtime's), the model catalog, the
// launch service that starts a chat for a caller with no window, the worktree
// pool the chats' worktrees are leased from and brought back by, the pull
// request record, which reacts to chats and so is the server's (owner ruling
// 2026-10-03), and the local servers the agents started, which are checked
// where the agents run (owner ruling 2026-10-04). The MCP
// gateway is composed beside it (studio-gateway.ts), because the desktop adds
// tools to it that act on windows and terminals.
//
// And the terminals and their agents (studio-agent-terminals.ts): the ptys,
// the reporter's listener and the launches, here in every mode; and the agent
// CLIs and their setup (studio-agent-services.ts), in every mode too.
//
// What is not, yet: the module host and its bundled modules (they still take
// the shell's account bridge), and everything the shell owns.
// What is not, ever: the browser (owner ruling 2026-10-02: the server draws
// nothing). It is a toolset a client offers, which the gateway lists and
// routes (src/server/tools/).

export type StudioCoreOptions = {
  /** How a small public file is read: through the desktop's shell, or with Node's own `fetch` when absent. */
  readPublicFile?: PublicFileReader
  /** Which kind of process this core runs in; decides the lock and secret rules below. */
  role: StudioRole
  /**
   * Where this core's server runs: a WSL distribution's or an SSH machine's,
   * which no first-run screen reaches. `local` when not said.
   */
  hostKind?: 'local' | 'wsl' | 'ssh'
  /**
   * How a Claude chat's child reaches this process's MCP gateway, on the machine
   * its `claude` runs on. Null for no gateway entry.
   */
  resolveStudioMcpServer?: ConversationRuntimeOptions['resolveStudioMcpServer']
  /**
   * What the process around the core adds to its terminal agents: the
   * shell's part of a launch (over the shell bridge) and, in process, the
   * shell's observers of the sessions (studio-agent-terminals.ts). Absent,
   * terminals still run here, launched without the shell's preparation.
   */
  terminalHost?: StudioTerminalHost
  /**
   * The ids of the workspace windows open on this machine now (the
   * registry's `workspaceWindows[].id`), read at each call: the desktop that
   * holds them, in process. Absent (a server on its own, or one apart from the
   * desktop), no window is known to show anything, and an extension's `send`
   * reaches only the terminals it opened.
   */
  liveWorkspaceWindowIds?: () => ReadonlySet<string>
  /** What the desktop's shell adds to the agents' skills: its Trash and its GitHub token. */
  agentSkills?: StudioAgentSkillsDeps
  /**
   * What a desktop's Studio is extended with (`extensions`): given, the core
   * holds the marketplace, the CLI catalogue, the extension scaffold and the
   * hosted feeds. The shell adds Studio's own plugin in a workspace, which it installs, and
   * is told when what is installed changes. Absent (a server on a WSL or SSH
   * machine), none of it is served.
   */
  extensions?: Pick<StudioExtensionsDeps, 'studioPluginStatus' | 'changed'>
  /**
   * Who turns the scheduler on. A process with a module kernel (the desktop,
   * in process and out) turns it on and off with the person's Scheduled
   * agents switch (`modules/scheduled-agents-switch.ts`); a server with none
   * runs its schedules from the start. `core` unless said.
   */
  scheduledAgentsSwitch?: 'core' | 'modules'
  /**
   * Windows: the Studio servers inside this PC's WSL distributions (phase 7),
   * each of which holds that distribution's chats.
   * This core supervises them and reaches each over its owner connection.
   */
  wslServers?: (deps: { readHostSettings: () => Partial<Record<ExecutionHostId, ExecutionHostSettings>> }) => WslServers
  /**
   * Other environments' Studios (an SSH machine's), as the desktop's own
   * callers reach a chat one holds: the gateway's tools and modules act on it
   * there, as a client of that machine.
   */
  environmentClients?: EnvironmentClients | null
}

export { StudioDataDirBusyError, StudioDataDirUnusableError } from './take-data-dir'

export type StudioCore = ReturnType<typeof createStudioCore>

/**
 * What a chat's session start does before its agent starts. Everything that
 * listens for an agent's launch hears it, as it does for a terminal agent, so
 * that sync reads the agents' setups. Then the start waits for the one-time
 * import of the person's setup, and for its session to be copied in.
 */
export function beforeChatSessionStart(deps: {
  noteAgentLaunch: () => void
  beforeAgentStart: (input: { cli: string; sessionId: string | null; setup: AgentSetupMode }) => Promise<void>
}): NonNullable<ConversationRuntimeOptions['beforeSessionStart']> {
  return ({ workspaceId, agentId, providerId, resumeSessionId }) => {
    deps.noteAgentLaunch()
    return deps.beforeAgentStart({
      cli: providerId,
      sessionId: resumeSessionId ?? null,
      setup: chatAgentSetup({ workspaceId, agentId }),
    })
  }
}

/**
 * The searcher a paired device's mention searches run under: no window's
 * sender id is below zero, so its searches never supersede a window's, and
 * each device's own channel keeps its searches from superseding another's.
 */
const TAILNET_FILE_SEARCH_SENDER = -1

export function createStudioCore(platform: StudioPlatform, options: StudioCoreOptions) {
  // Installed first, so a free function deep in the graph (the credential
  // store, a resource lookup) reads this platform even when the caller has not
  // installed one. The desktop's entry has already installed the same one.
  if (installedStudioPlatform() !== platform) installStudioPlatform(platform)
  const dataDir = platform.paths.dataDir()
  // Read before anything opens the database: whether this data folder was
  // used by an earlier build, which is how the one-time import of the
  // agents' setup tells an upgrade from a new install.
  const databaseExisted = existsSync(join(dataDir, STUDIO_DATABASE_FILENAME))
  const taken = takeDataDir(platform, options.role)
  const dataDirLock = taken.lock
  // Opened once the data is in this build's format, before any store is
  // built; refused, in words, when it is damaged or cannot be kept there.
  const database = openDataDirDatabase(dataDir, dataDirLock)
  // The choices for the area skills that BuildDog no longer ships (removed on
  // 2026-12-06). Nothing reads the file, so it goes the first time a build
  // without them starts.
  void rm(join(dataDir, 'studio-area-skills.json'), { force: true }).catch(() => undefined)
  // Extensions' approvals are read by the folder's path wherever they are checked.
  const stopKeepingApprovals = keepExtensionApprovalsIn(dataDir, database)

  const logDiagnostic =
    (source: 'agents' | 'workspace') =>
    (diagnostic: { level: 'warning'; title: string; message: string; details?: string }) => {
      void writeDiagnosticLog({ ...diagnostic, source })
    }

  // The agent-launch settings (CLI runtimes, MCP, knowledge roots, last CLI,
  // spawn permission preset). The core owns them: clients read and patch this
  // store, and every launch the core makes reads it.
  const agentLaunchSettings = createAgentLaunchSettingsStore({
    resolveUserDataDir: () => platform.paths.dataDir(),
    logDiagnostic: logDiagnostic('agents'),
  })
  const secretMask = createSecretMask()
  maskCustomAgentValues(secretMask)
  // The values that the person saved as secrets for their MCP servers. Every
  // chat's servers are filled from here, and the settings never hold one.
  const mcpServerValues = createMcpServerValueStore({
    path: join(platform.paths.dataDir(), MCP_SERVER_VALUES_FILE),
    cipher: platform.secrets,
    mask: secretMask,
  })
  agentLaunchSettings.subscribe((record) => {
    void mcpServerValues.keepOnly(record.settings.mcp.servers).catch((error: NodeJS.ErrnoException) =>
      // not-copy: this only goes to the log, which no window shows.
      console.warn('[mcp-servers] The values of a removed server could not be deleted.', error.code),
    )
  })
  const chatMcpServer = async (server: McpServerConfig) =>
    conversationMcpServer(await mcpServerValues.openedAndFilled(server))
  // The prefix every worktree branch this process names starts with, and the
  // ones its cleanup recognises: read from the record on each use, so a
  // change in Settings ▸ Worktrees names the next one.
  setWorktreeBranchPrefixReader(() => effectiveAgentLaunchSettings(agentLaunchSettings.get()).worktreeBranchPrefix)
  // What every launch here exports beyond its own environment: on a WSL
  // distribution's server, what its desktop keeps for it (person-settings.ts).
  setMachineLaunchEnvReader(() => machineLaunchEnvOf(agentLaunchSettings.get()))

  // The machines this computer offers (shared/execution-host.ts): this one,
  // and on Windows each WSL distribution. One registry, installed for the whole
  // process, so a launch, the reaper and the git runner resolve a host against
  // the same per-machine settings.
  // Built before the WSL servers (below), so their status is read when listed.
  let wslServersForHosts: WslServers | null = null
  const noWslServers = (distro: string) =>
    new WslSetupError(copy.server.core.studioCore.buildDogCannotStartAServer(distro), { fatal: true, code: 'start' })
  // The launch tokens of this desktop's WSL terminal agents, which the gateway
  // of each distribution's own Studio proves them by (wsl-launch-tokens.ts).
  const wslLaunchTokens = createWslLaunchTokens(
    {
      connect: (distro) => {
        const servers = wslServersForHosts
        return servers ? servers.manager.connect(distro) : Promise.reject(noWslServers(distro))
      },
      current: (distro) => wslServersForHosts?.manager.current(distro) ?? null,
    },
    log('WSL terminal agents', { source: 'terminal' }),
  )
  const hosts = createHostRegistry({
    readHostSettings: () => agentLaunchSettings.get().hosts,
    // Git, the home and watches in a distribution are its own Studio's.
    machine: createWslMachineAccess(() => wslServersForHosts?.manager ?? null, noWslServers),
    server: (distro) => {
      const servers = wslServersForHosts
      if (!servers) return undefined
      const status = servers.manager.status(distro)
      return {
        state: status.state,
        ...(status.transport ? { transport: status.transport } : {}),
        ...((status.reason ?? status.transportReason) ? { reason: status.reason ?? status.transportReason } : {}),
      }
    },
    // A WSL terminal's agent reports through, and reaches the tools of, its
    // distribution's server, which this core supervises: started for the
    // launch, held while it runs, told the launch's token.
    distribution: {
      connect: async (distro) => {
        const servers = wslServersForHosts
        if (!servers) throw noWslServers(distro)
        const connection = await servers.manager.connect(distro)
        return {
          agentStateSocket: connection.agentStateSocket,
          dataDir: connection.dataDir,
          sessionDir: connection.terminals.sessionDir,
          pidDir: connection.terminals.pidDir,
          nodePath: connection.terminals.nodePath,
          resourcesDir: connection.terminals.resourcesDir,
        }
      },
      terminalHost: async (distro, { start }) => {
        const servers = wslServersForHosts
        if (!servers) return null
        const connection = start ? await servers.manager.connect(distro) : servers.manager.current(distro)
        return connection ? terminalHostOf(connection) : null
      },
      hold: (distro, key) => wslServersForHosts?.manager.hold(distro, key),
      release: (distro, key) => wslServersForHosts?.manager.release(distro, key),
      issueLaunchToken: (distro, identity) => wslLaunchTokens.issue(distro, identity),
      revokeLaunchToken: (distro, token) => wslLaunchTokens.revoke(distro, token),
    },
  })
  installHostRegistry(hosts)
  let lastHostSettings = JSON.stringify(agentLaunchSettings.get().hosts)
  agentLaunchSettings.subscribe((record) => {
    const next = JSON.stringify(record.settings.hosts)
    if (next === lastHostSettings) return
    lastHostSettings = next
    hosts.notifyChanged()
  })
  // The agent CLIs on this machine and what they are set up with, served by
  // every Studio (`agent-runtimes`, `agent-setup`).
  // What a desktop's Studio is extended with.
  const extensions = options.extensions
    ? createStudioExtensions({
        paths: platform.paths,
        openWorkspaceRoots: () => listKnownWorkspaceRoots(workspaceSyncService.getSnapshot()),
        ...options.extensions,
      })
    : null
  const agents = createStudioAgents(platform, {
    agentLaunchSettings,
    ...(options.agentSkills ? { skills: options.agentSkills } : {}),
  })
  const machineName = () =>
    agentLaunchSettings.get().machineMarks?.[LOCAL_MACHINE_MARK_ID]?.name?.trim() || shortHostName(readHostName())
  /** Whether an agent may start in a folder, by where the skills and MCP servers that it would read came from. */
  const sourcesGate = (workspaceRoot: string) =>
    refusedSourcesGate({
      workspaceRoot,
      settings: agentLaunchSettings.get().mcp,
      mcpConfig: agents.services.mcpConfig,
      machine: machineName(),
    })

  // The authoritative workspace registry. Routing lives in the record, so no
  // side-map of names, folders or modes is needed beside it.
  const workspaceRegistryStore = createWorkspaceRegistryStore({
    database,
    logDiagnostic: logDiagnostic('workspace'),
  })
  // Read strictly when the data folder was taken: never an id for one run.
  const ownEnvironmentId = readKeptStudioEnvironmentId(dataDir)
  const workspaceRegistry = createWorkspaceRegistryService({
    store: workspaceRegistryStore,
    // A chat's view is kept at its address: this Studio's id for its own, and
    // for a paired chat's record the id its route last answered as.
    addressing: {
      ownEnvironmentId: () => ownEnvironmentId,
      environmentOfRoute: (route) => readRouteEnvironmentIds(dataDir).get(route) ?? null,
    },
    logDiagnostic: logDiagnostic('workspace'),
  })
  const workspaceSyncService = createWorkspaceSyncService({
    registry: workspaceRegistry,
    resolveResumeCapabilities: cliResumeCapabilities,
  })
  // A chat's workspace made, or taken back, for the services that start chats
  // with no window: a launch, an import and a transfer.
  const systemWorkspaces = {
    createWorkspace: (request: Parameters<typeof workspaceSyncService.createWorkspace>[0]) => {
      const created = workspaceSyncService.createWorkspace(request, 'system')
      return created.ok ? { ok: true as const, workspaceId: created.result.workspace.id } : created
    },
    removeWorkspace: (workspaceId: string) => {
      workspaceSyncService.removeWorkspace(workspaceId, 'system')
    },
  }
  // This PC's WSL distributions' Studio servers, supervised by this core
  // (Windows only), and every other environment's Studio this desktop's
  // callers reach a chat on: a distribution's over this core's own owner
  // connection to it, an SSH machine's over main's.
  const wslServers =
    process.platform === 'win32' && options.wslServers
      ? options.wslServers({ readHostSettings: () => agentLaunchSettings.get().hosts })
      : null
  const wslTerminalSessions: WslTerminalSessions | null = wslServers
    ? createWslTerminalSessions(wslServers.manager, log('WSL terminal agents', { source: 'terminal' }))
    : null
  if (wslServers) {
    wslServersForHosts = wslServers
    // Settings › Machines reads the server's state with the machine list.
    wslServers.onStatus(() => hosts.notifyChanged())
    // A new connection may have missed a revoke: it is told every live token.
    wslServers.onConnected((connection) => wslLaunchTokens.connected(connection.distro, connection))
    // The run's first connection to a distribution ends what an earlier run's
    // WSL terminals left running there.
    wslServers.onConnected((connection) => wslTerminalSessions?.connected(connection))
    // A CLI installed or removed in a distribution: what a launch knows of
    // that machine's CLIs is forgotten, and read again when next asked.
    wslServers.onConnected((connection) =>
      followCliPathsChanged(connection, (distro) => invalidateCliAvailabilityOnHost(wslHostId(distro))),
    )
  }
  const environmentClients = combineEnvironmentClients(
    wslServers
      ? createWslEnvironmentClients({
          manager: wslServers.manager,
          onConnected: (listener) => wslServers.onConnected(listener),
        })
      : null,
    options.environmentClients ?? null,
  )
  // Git for a repository runs on the machine of the open workspace holding
  // it, which is where its agents run theirs: a `C:\` folder of a WSL
  // workspace in that distribution, and a folder inside a distribution on
  // This PC when its workspace runs here (owner ruling 2026-10-03). A folder
  // no workspace holds goes by where it lives. macOS and Linux have one
  // machine, so their git never asks.
  installGitHostResolver((cwd) => {
    if (process.platform !== 'win32') return null
    const id = gitHostIdForPath(cwd, workspaceSyncService.getSnapshot().state.workspaces)
    return id ? hosts.get(id) : null
  })

  // The terminal agents (studio-agent-terminals.ts), built once the chats and
  // sub-agents they read exist, below; read lazily by what is built before.
  let agentTerminals: StudioAgentTerminals | null = null

  // The worktree pool, its dependency installs, the `worktree.*` tools and the
  // chat-folder guard every turn passes (studio-worktree-pool.ts): this
  // core's in every mode, beside the agents that work in the slots.
  const worktrees = createStudioWorktreePool({
    platform,
    database,
    workspaceRegistry,
    workspaceSyncService,
    // Read when a step asks, long after `conversations` below is set.
    liveConversationPaths: () => conversations.liveConversationWorkspaceRoots(),
    conversations: () => conversations,
    // This core's own terminals, read where they run: one starting in a slot
    // holds it until it is live, through the same holds the pool takes.
    listTerminalSessions: () => agentTerminals?.list() ?? [],
    // What a desktop's windows have in front here, as settling reads it. Set
    // below too. Only a server that a desktop owns waits to hear: a WSL
    // distribution's, an SSH machine's or a chat container's, whose kind is
    // `ssh` too. A standalone one goes by its own windows and browsers.
    shownElsewhere: () =>
      settlement.shownElsewhere() ??
      (options.hostKind === 'wsl' || options.hostKind === 'ssh' ? null : new Set<string>()),
  })

  // The conversation runtime: chat sessions and the providers and agent CLI
  // children behind them, transcripts, the thread index and checkpoints. Owned
  // here so the owner's shutdown disposes its child processes.
  // The saved approvals, which a revoked app's tools leave with it.
  const approvalRules = new ConversationApprovalRuleStore(database)
  // Extensions' agent hooks: bound to the workers once the module kernel holds
  // them (server-modules.ts, app-main.ts), and run as each action's invoker.
  const extensionHooks = createExtensionHooks()
  const installedClis = async () => {
    const found = await detectAgentCliAvailability({ cliRuntimes: agentLaunchSettings.get().cliRuntimes })
    return Object.fromEntries(Object.entries(found).map(([cli, entry]) => [cli, entry?.installed]))
  }
  // As a chat's own model picker switches it (`conversation.setModel`). Read
  // when a setting changes, long after the host below exists.
  const setChatModel = async (chat: { workspaceId: string; agentId: string }, modelId: string): Promise<boolean> => {
    const host = createConversationHost()
    const key = host.resolveKey(chat.workspaceId, chat.agentId)
    if (!key) return false
    // Some agent CLIs name their own models, and a server that has just started
    // has not heard them yet, so the switch would be refused. Asked for first,
    // but not for long: a chat that is being opened waits for this.
    const agent = workspaceRegistry.getRecord(chat.workspaceId)?.agents?.[chat.agentId]
    const providerId = agent?.conversation?.providerId
    if (providerId) {
      const asked = conversations.listAgentModels({ providerId, cwd: key.workspaceRoot, probe: true }).catch(() => null)
      await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, 10_000).unref())])
    }
    const switched = await host.command(key, RESIDENTS_CLIENT_ID, randomUUID(), { kind: 'setModel', modelId })
    if (!switched.ok)
      void writeDiagnosticLog({
        level: 'warning',
        source: 'workspace',
        title: 'Chat model',
        message: switched.message ?? modelId,
      })
    return switched.ok
  }
  // Delete a chat that no list offers a Settle or a Delete for (a long-lived
  // agent's, a project's), ending what its agents run first.
  const deleteChatWithItsAgents = async (
    workspaceId: string,
  ): Promise<{ ok: true } | { ok: false; message: string }> => {
    // The sub-agents that wait for their turn first, the ones for another
    // machine or a container too: each one stopped below would hand its place
    // to the next of them.
    for (const [agentId, agent] of Object.entries(everySubagentHere.agentsOf(workspaceId) ?? {}))
      if (agent.subagentQueued) await everySubagentHere.stop({ workspaceId, agentId })
    const listed = conversations.listSessions({ workspaceId })
    for (const session of listed.ok ? listed.sessions : [])
      if (session.status !== 'stopped') await conversations.stopSession({ sessionId: session.sessionId })
    // Only a settled chat is deleted, and this one is in no list to be settled from.
    conversationLifecycle.settle(workspaceId, true, 'system')
    const [deleted] = await worktrees.settledChatDeletion('ui').delete([workspaceId])
    return deleted?.ok ? { ok: true } : { ok: false, message: deleted?.message ?? '' }
  }
  // The long-lived agents' chats and browser, on the server in their container alone.
  const residentsComputer =
    process.env[RESIDENTS_ENV] === '1'
      ? createResidentsComputer({
          env: process.env,
          home: homedir(),
          browserAllowed: residentsBrowserAllowed(policyInForce()?.document ?? null),
          records: () => workspaceRegistry.getRecords(),
          // Read when a chat is first made, long after what makes it exists.
          launch: (request) => conversationLaunchService.launch(request),
          permissionPreset: () => capPermissionPreset(policyInForce()?.document ?? null, 'bypass'),
          installedClis,
          setModel: (chat, modelId) => setChatModel(chat, modelId),
          setAutoCompact: (workspaceId) => {
            conversationLifecycle.setAutoCompact(workspaceId, true, 'system')
          },
          unsettle: (workspaceId) => {
            conversationLifecycle.settle(workspaceId, false, 'system')
          },
          deleteChat: (workspaceId) => deleteChatWithItsAgents(workspaceId),
          log: log("The agents' computer", { level: 'warning' }),
        })
      : null
  // Who started an agent here, as its record keeps it.
  const agentStarterOf = ({ workspaceId, agentId }: { workspaceId?: string; agentId: string }) => {
    if (workspaceId) return workspaceRegistry.getRecord(workspaceId)?.agents[agentId]?.startedBy
    for (const record of workspaceRegistry.getRecords()) {
      const agent = record.agents?.[agentId]
      if (agent) return agent.startedBy
    }
    return undefined
  }
  const hookInvokers = createHookInvokers({
    // Read when a hook runs, by which time the resolver below exists.
    resolveAgentPermissionPreset: (input) => resolveAgentPermissionPreset(input),
    agentStarterOf,
  })
  const chatInvoker = (chat: { workspaceId: string; agentId: string }) =>
    hookInvokers.ofAgent(workspaceRegistry.getRecord(chat.workspaceId)?.agents[chat.agentId])
  // Each project's knowledge base: set over the protocol by any client
  // (`knowledgeBase.*`, served beside the agents' setup) and resolved here for
  // every chat as it starts, whichever client started it.
  const projectRootOfFolder = (folder: string) => {
    // A folder no record names (a pooled worktree's slot) is filed by the
    // worktree convention, as a record without its repository would be.
    const record = workspaceRegistry.getRecords().find((entry) => samePath(entry.folderPath, folder))
    return workspaceProjectRootOf(record ?? { folderPath: folder })
  }
  const knowledgeBases = createStudioKnowledgeBases({
    settings: agentLaunchSettings,
    dataDir: () => platform.paths.dataDir(),
    projectRootOf: projectRootOfFolder,
    projectRootOfChat: (workspaceId) => {
      const record = workspaceRegistry.getRecord(workspaceId)
      return record ? workspaceProjectRootOf(record) : null
    },
    mcpServer: chatMcpServer,
    ghClone: ghCloneRepository,
    gitClone: gitCloneRepository,
    gitPull: gitPullRepository,
    ghRepositories: ghListRepositories,
  })
  agents.setup.knowledgeBases = knowledgeBases
  // Where each project's New chat leaves its Worktree switch, for every client.
  agents.setup.newChatMemory = createStudioNewChatMemory({
    settings: agentLaunchSettings,
    projectRootOf: projectRootOfFolder,
  })
  // The setup that each chat's agent runs in, as every launch on this server
  // asks it (`chatAgentSetup`): the one on the chat's record, else this
  // machine's now, which is written onto the record so that the chat resumes
  // in it whatever the machine uses later.
  setChatAgentSetupResolver(({ workspaceId, agentId }) => {
    const agent = workspaceRegistry.getRecord(workspaceId)?.agents[agentId]
    if (!agent) return null
    if (agent.agentSetup) return agent.agentSetup
    const setup = machineAgentSetup()
    // A chat from before the setting takes its setup here too. One that ran
    // already has its history in the global folder: each start copies the
    // session that it resumes into BuildDog's folder first
    // (`agentSetupImport.beforeAgentStart`, below).
    workspaceSyncService.updateWorkspaceAgent(workspaceId, agentId, { agentSetup: setup }, 'system', 0)
    return setup
  })
  // The one-time import of the person's existing setup into BuildDog's own
  // folders (server/agent-setup-import/). On an upgrade it runs by itself,
  // with the last week of BuildDog's own chats, and every agent start below
  // waits for it. Started once the terminals and chats are wired.
  const agentSetupImport = createAgentSetupImportService({
    dataDir: () => dataDir,
    // A WSL distribution's or an SSH machine's server imports by itself, since no first-run screen asks it.
    ...(options.hostKind ? { hostKind: options.hostKind } : {}),
    earlierUse: () =>
      databaseExisted || workspaceRegistry.getRecords().some((record) => Object.keys(record.agents ?? {}).length > 0),
    recentSessions: (since) => recentChatSessions(since),
    log: log('Agent setup import', { level: 'warning', source: 'agents' }),
  })
  // The sessions of BuildDog's own chats that ran in the last week and have
  // no setup on record yet, which ran in the global folders. A terminal chat
  // in a WSL distribution is left to its launch, which copies its session there.
  async function recentChatSessions(since: number): Promise<RecentChatSession[]> {
    const found: RecentChatSession[] = []
    for (const record of workspaceRegistry.getRecords()) {
      if (workspaceLastActiveAt(record) < since) continue
      for (const [agentId, agent] of Object.entries(record.agents ?? {})) {
        if (agent.agentSetup) continue
        const providerId = agent.runtimeKind === 'conversation' ? agent.conversation?.providerId : undefined
        if (providerId) {
          const root = conversationWorkingRoot(agent, record.folderPath)
          if (!root || !sessionsMoveFor(providerId)) continue
          const sessionId = await conversationRuntime
            .resumeSessionOf({ workspaceRoot: root, workspaceId: record.id, agentId, providerId })
            .catch(() => null)
          if (sessionId) found.push({ cli: providerId, sessionId })
        } else if (agent.cli && sessionsMoveFor(agent.cli) && !isWslHostId(agent.hostId)) {
          const sessionId =
            agent.harnessSessionId ?? (cliResumeCapabilities(agent.cli).sessionIdFromCaller ? agent.cliSessionId : null)
          if (sessionId) found.push({ cli: agent.cli, sessionId })
        }
      }
    }
    return found
  }
  // The values that people gave this server's agents, which no chat's record may hold.
  // Since when a chat has waited for the person to answer a secret its agent
  // asked for. The asks (`agentSecrets`, below) say, once they are made.
  let secretAwaitedSince: AgentSecrets['waitingSince'] = () => undefined
  // What a chat's model can do, from the list that its pickers draw from.
  const chatModelTraits = async (providerId: string, modelId: string) => {
    const cli = cliForConversationProvider(providerId)
    const hidden = cli ? agentLaunchSettings.get().cliRuntimes[cli]?.removedModels : undefined
    return discoveredModelTraits(await readDiscoveredCliModelCatalogs(), providerId, modelId, hidden)
  }
  // What a project's agent is told and remembers (project-agent.ts). The
  // projects are read below, before any chat starts.
  let projectAgent: Pick<ProjectAgent, 'instructionFor' | 'memoryFor' | 'leads'> = {
    instructionFor: () => null,
    memoryFor: async () => null,
    leads: () => false,
  }
  // The project's threads that are chats on other machines (elsewhere-threads.ts), made below with the projects.
  let threadsElsewhere: ElsewhereThreads | null = null
  const conversationRuntime = new ConversationRuntime({
    database,
    secretMask,
    // Set below, once what it stands on is built; no chat starts before then.
    chatAway: (chat) => chatTransfers.away(chat),
    chatForked: async (from, to, until) => {
      await Promise.all([artifacts.fork(from, to, until), agentSurfaces.fork(from, to, until)])
    },
    transcriptDeleted: (chat) => agentSurfaces.remove(chat),
    beforeSessionStart: beforeChatSessionStart({
      noteAgentLaunch: () => noteAgentLaunch(),
      beforeAgentStart: async (input) => {
        await mcpServerValues.open()
        await agentSetupImport.beforeAgentStart(input)
      },
    }),
    extensionHooks,
    chatInvoker,
    // A send that names who it is from (a launch's first message) runs as them.
    starterInvoker: (startedBy) => hookInvokers.ofAgent({ startedBy }),
    secretStore: getSharedCredentialStore(),
    approvalRules,
    attachmentStore: new ConversationAttachmentStore(dataDir),
    uploadRoots: [join(dataDir, TAILNET_UPLOADS_DIRNAME), join(dataDir, WEB_UPLOADS_DIRNAME)],
    planStore: new ConversationPlanStore(dataDir),
    outbox: new ConversationOutbox(database),
    personAwaitedSince: (chat) => secretAwaitedSince(chat),
    hasOpenSubagents: ({ workspaceId, agentId }) =>
      Object.values(everySubagentHere.agentsOf(workspaceId) ?? {}).some(
        (agent) => agent?.subagentOf?.agentId === agentId && !agent.subagentEnd,
      ),
    heldChatMode: ({ workspaceId, agentId }) => {
      const agent = workspaceRegistry.getRecord(workspaceId)?.agents[agentId]
      return agent?.conversationModeHeld && agent.conversationMode !== 'default' ? agent.conversationMode : undefined
    },
    fastMode: ({ workspaceId, agentId }) => ({
      on: workspaceRegistry.getRecord(workspaceId)?.agents[agentId]?.conversationFast === true,
      clear: () =>
        void workspaceSyncService.updateWorkspaceAgent(workspaceId, agentId, { conversationFast: undefined }, 'system'),
    }),
    reasoningEffortOf: ({ workspaceId, agentId }) =>
      workspaceRegistry.getRecord(workspaceId)?.agents[agentId]?.conversationReasoningEffort,
    modelTraits: (providerId, modelId) => chatModelTraits(providerId, modelId),
    releasableAskHold: ({ workspaceId, agentId }) => {
      const agent = workspaceRegistry.getRecord(workspaceId)?.agents[agentId]
      if (!agent?.conversationModeHeld || agent.conversationMode !== 'ask' || agent.subagentReadOnly) return null
      return {
        // Through the bus that every window hears, so that a chat view's next
        // send names the default mode rather than Ask.
        release: () => {
          workspaceSyncService.updateWorkspaceAgent(
            workspaceId,
            agentId,
            { conversationMode: 'default', conversationModeHeld: undefined },
            'system',
          )
        },
      }
    },
    subagentPresetCeiling: ({ workspaceId, agentId, current }) => {
      const agents = workspaceRegistry.getRecord(workspaceId)?.agents
      const agent = agents?.[agentId]
      if (!agent?.subagentOf) return undefined
      if (agent.subagentReadOnly) return current
      const parent = agents?.[agent.subagentOf.agentId]
      return parent?.cliPermissionPreset ? normalizeCliPermissionPreset(parent.cliPermissionPreset) : current
    },
    // Asked only by a session that has started, so `beforeAgentStart` has opened the values.
    userMcpServers: () =>
      userWideChatMcpServers(agentLaunchSettings.get().mcp?.servers, (server) =>
        conversationMcpServer(mcpServerValues.filled(server)),
      ),
    ...(options.resolveStudioMcpServer ? { resolveStudioMcpServer: options.resolveStudioMcpServer } : {}),
    // Every session start and turn, whoever sent it, finds the chat's folder
    // where it should be first: a slot the pool gave back is brought back.
    // Nor does it start where it would read a skill from a source that the policy refuses.
    prepareChatFolder: async (input) => {
      const folder = await worktrees.prepareChatFolder(input)
      if (!folder.ok) return folder
      return sourcesGate(input.workspaceRoot)
    },
    knowledgeBaseFor: async (chat) => {
      // A long-lived agent's chat is given its prompt and notes where a
      // project's chat is given its knowledge base, which every chat runtime
      // takes as standing instructions. So are the agent of a project and its
      // threads, beside the knowledge base of the folder that they work in.
      const instruction = await residentsComputer?.instructionFor(chat)
      if (instruction) return { instruction }
      const standing = projectAgent.instructionFor(chat)
      const base = await knowledgeBases.forChat(chat)
      return standing ? { ...base, standing, ...(projectAgent.leads(chat) ? { compacted: true } : {}) } : base
    },
    knowledgeBaseKeyFor: (chat) => {
      const standing = projectAgent.instructionFor(chat)
      const base = knowledgeBases.keyForChat(chat)
      return standing ? `${standing}\0${base ?? ''}` : base
    },
    chatMemoryFor: (chat) => projectAgent.memoryFor(chat),
  })
  conversationRuntime.startIdleSweep(powerActivity)
  // The turns the last run left open end now, in their chats' logs, rather
  // than when someone next opens each chat; never by a process running
  // without its lock. (A server this one took over has exited by now.)
  // First, a chat move a crash cut short is finished (chat-moves.ts), so the
  // history read after it is under the project its record names.
  let openTurnsClosed: Promise<void> = Promise.resolve()
  if (dataDirLock)
    openTurnsClosed = settleInterruptedChatMoves({
      database,
      folderOf: (workspaceId) => workspaceRegistry.getRecord(workspaceId)?.folderPath?.trim() || null,
      moveFolder: moveConversationStorage,
      log: log('Conversation move', { level: 'warning' }),
    })
      .catch((error: unknown) => {
        console.warn(
          '[studio-core] chat moves cut short could not be read:',
          error instanceof Error ? error.message : error,
        )
      })
      .then(() => conversationRuntime.recoverInterruptedTurns())
      // The turns that the last run left open stopped without anyone asking:
      // the app crashed or was killed. They are sent on (usage-limits/resume.ts).
      .then((chats) => usageLimitResumes.noteInterruptedTurns(chats))
      .catch((error: unknown) => {
        console.warn('[studio-core] open turns could not be closed:', error instanceof Error ? error.message : error)
      })
  // What only the runtime's owner does with it: the flush and the shutdown at
  // the end. Everything else goes through the backend.
  // Set before any chat is stopped: a session that closes for a stop frees no
  // place for a sub-agent that waits for one.
  let shuttingDown = false
  const conversationOwner = {
    flushTranscripts: () => conversationRuntime.flushTranscripts(),
    // Each WSL server drains its own chats, within the quit's ten seconds,
    // beside this process's, once it has ended what this desktop's WSL
    // terminals left there (ending `wsl.exe` does not reach Linux processes).
    shutdown: async () => {
      shuttingDown = true
      await Promise.all([
        (wslTerminalSessions?.endAll(2_000) ?? Promise.resolve())
          .then(() => wslServers?.manager.shutdown({ budgetMs: 8_000 }))
          .catch(() => undefined),
        wslServers?.access.close().catch(() => undefined),
        conversationRuntime.shutdown(),
      ])
    },
  }
  // What every caller drives chats through; the runtime itself is only for
  // what its owner does (the idle sweep, flush, shutdown). A chat another
  // environment holds (an SSH machine's, a WSL distribution's) never runs in
  // this process: it is that environment's Studio's, reached as its client.
  const conversations: ConversationBackend = refuseOtherEnvironments(localConversationBackend(conversationRuntime), {
    recordOf: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
  })

  // What becomes of a sub-agent once it runs. Its end and its parent's stop
  // come from the runtime's events, here, and its record goes through the bus
  // so every window sees it.
  const subagentKey = (chat: { workspaceId: string; agentId: string }) => {
    const record = workspaceRegistry.getRecord(chat.workspaceId)
    const workspaceRoot = conversationWorkingRoot(record?.agents[chat.agentId], record?.folderPath)
    return workspaceRoot ? { ...chat, workspaceRoot } : null
  }
  const subagents = createSubagentLifecycle({
    agentsOf: (workspaceId) => workspaceRegistry.getRecord(workspaceId)?.agents ?? null,
    workspaceIds: () => workspaceRegistry.getRecords().map((record) => record.id),
    writeEnd: ({ workspaceId, agentId }, subagentEnd) => {
      workspaceSyncService.updateWorkspaceAgent(
        workspaceId,
        agentId,
        { subagentEnd, subagentQueued: undefined },
        'system',
      )
    },
    moveEnd: ({ workspaceId, agentId }, subagentEnd) => {
      workspaceSyncService.updateWorkspaceAgent(workspaceId, agentId, { subagentEnd }, 'system')
    },
    writeRound: ({ workspaceId, agentId }, subagentRound) => {
      workspaceSyncService.updateWorkspaceAgent(
        workspaceId,
        agentId,
        { subagentEnd: undefined, subagentQueued: undefined, subagentRound },
        'system',
      )
    },
    removeAgent: ({ workspaceId, agentId }) => {
      workspaceSyncService.updateWorkspaceAgent(workspaceId, agentId, null, 'system')
    },
    session: (chat) => newestSessionOf(conversations, chat),
    awaitsPerson: (chat) => secretAwaitedSince(chat) !== undefined,
    outlastsParent: (parent) => projectAgent.leads(parent),
    interrupt: (sessionId) => conversations.interrupt({ sessionId }),
    rest: (sessionId) => conversations.suspendSession({ sessionId }),
    readEvents: async (chat, turns) => {
      const key = subagentKey(chat)
      if (!key) return []
      const read = await conversations.readConversationSync(key, { turnLimit: turns })
      if (!read.ok) return []
      return read.kind === 'snapshot' ? read.page.events : read.events
    },
    deleteTranscript: async (chat) => {
      const key = subagentKey(chat)
      if (key) await conversations.deleteTranscript(key)
    },
    log: (message) => console.warn(`[subagents] ${message}`),
  })
  conversations.onEvent((event) => subagents.onConversationEvent(event))
  const everySubagentHere = everySubagent(
    {
      agentsOf: (workspaceId) => workspaceRegistry.getRecord(workspaceId)?.agents ?? null,
      session: (chat) => newestSessionOf(conversations, chat),
      awaitsPerson: (chat) => secretAwaitedSince(chat) !== undefined,
      lifecycle: subagents,
    },
    () => threadsElsewhere,
  )
  const keepSubagentAnswer = async (
    parent: { workspaceId: string; agentId: string },
    answered: Parameters<typeof conversationRuntime.markSubagentAnswer>[1],
  ): Promise<void> => {
    const key = subagentKey(parent)
    if (!key) return
    await conversationRuntime.markSubagentAnswer(key, answered).catch((error: unknown) => {
      console.warn(`[subagents] An answer was not kept in the chat that showed its question: ${String(error)}`)
    })
  }
  // What the person answers to a sub-agent stays in the chat that showed the question.
  createSubagentAnswers({
    onEvent: (listener) => conversations.onEvent(listener),
    agentOf: (chat) => workspaceRegistry.getRecord(chat.workspaceId)?.agents[chat.agentId],
    before: async (chat) => {
      const key = subagentKey(chat)
      const read = key && (await conversationRuntime.readTranscript(key, { all: true, closeOpenTurns: false }))
      return read?.ok ? read.events : []
    },
    keep: keepSubagentAnswer,
  })
  conversationRuntime.onSessionIdle((summary) => subagents.onSessionIdle(summary))
  workspaceSyncService.subscribeEvents((event) => {
    if (event.type === 'workspace.agents_updated') subagents.onAgentsChanged(event.payload.workspaceId)
    // A chat that is gone takes its sessions and their processes with it,
    // rather than leaving them listed under no chat until the app quits.
    if (event.type === 'workspace.removed') {
      const { workspaceId } = event.payload
      void conversationRuntime
        .forgetWorkspaceSessions(workspaceId, {
          // An agent moved to another chat is followed there by its minted id.
          followedElsewhere: (agentId) =>
            isMintedAgentId(agentId) &&
            workspaceRegistry.getRecords().some((record) => record.id !== workspaceId && record.agents[agentId]),
        })
        .catch((error: unknown) => {
          console.warn(`[conversations] Ending a removed chat's sessions failed: ${String(error)}`)
        })
    }
  })

  // Whether a client of this server offers a sub-agent's sign-in with no
  // terminal, which is the one that is heard finishing: the CLI has such a
  // sign-in, this server runs it, and the CLI runs on this machine and not in
  // a WSL distribution that this server does not sign in to.
  function subagentSignInOffered(chat: { workspaceId: string; agentId: string }): boolean {
    if (everySubagentHere.worksElsewhere(chat)) return false
    const record = workspaceRegistry.getRecord(chat.workspaceId)
    const cli = cliForConversationProvider(record?.agents[chat.agentId]?.conversation?.providerId)
    const signsIn = options.role === 'desktop' || options.hostKind === 'wsl' || options.hostKind === 'ssh'
    return Boolean(record) && signsIn && agentSignInName(cli) !== null && !isWslHostId(workspaceHostIdOf(record!))
  }

  // Who hears that an agent is about to launch here: a chat's session or a
  // terminal agent. Told without waiting on them, so no launch is held up.
  const agentLaunchListeners = new Set<() => void>()
  const noteAgentLaunch = (): void => {
    for (const listener of [...agentLaunchListeners]) {
      try {
        listener()
      } catch (error) {
        console.warn(`[agents] A listener to an agent's launch failed: ${String(error)}`)
      }
    }
  }

  // The terminals and their agents run here, in every mode: the ptys, the
  // reporter's listener, the launch service every terminal launch goes
  // through, the control plane and the launch notices. None where this
  // process cannot load the pty module (a WSL distribution's server, or an SSH
  // machine's that has no build of it).
  agentTerminals = createStudioAgentTerminals({
    platform,
    mcpServerValues,
    sourcesGate,
    // A desktop that could not take the directory carries on as builds
    // before the lock did, its reporter included; any other process listens
    // only with the lock, so two never share the socket.
    reporterListens: dataDirLock !== null || options.role === 'desktop',
    database,
    workspaceRegistry,
    workspaceSyncService,
    agentLaunchSettings,
    conversations,
    subagents: { ...everySubagentHere, onStopped: subagents.onStopped },
    openChat: async (chat) => {
      const host = createConversationHost()
      const key = host.resolveKey(chat.workspaceId, chat.agentId)
      if (key) await host.resume?.(key)
    },
    signInOffered: subagentSignInOffered,
    awaitsPerson: everySubagentHere.awaitsPerson,
    outlastsParent: (parent) => projectAgent.leads(parent),
    extensionHooks,
    chatInvoker,
    agentInvoker: (agent) => hookInvokers.ofAgent(agent),
    onChatIdle: (listener) => {
      conversationRuntime.onSessionIdle(listener)
    },
    setChatIdleThresholdMs: (value) => conversationRuntime.setIdleThresholdMs(value),
    ...(options.terminalHost ? { host: options.terminalHost } : {}),
    beforeLaunch: noteAgentLaunch,
    beforeAgentStart: (input) => agentSetupImport.beforeAgentStart(input),
  })
  agentSetupImport.start()
  // What extensions' workers reach of the terminals here, and which they opened
  // (extension-terminals.ts); a workspace on another machine keeps its own.
  const extensionTerminals = createExtensionTerminals({
    terminals: () => {
      const terminals = agentTerminals
      if (!terminals) return null
      return {
        list: () => terminals.runtime.sessions.listTerminals(),
        spawnShell: ({ sessionId, terminalId, workspaceId, cwd, mayStart }) =>
          terminals.runtime.sessions.spawnTerminal(
            headlessTerminalViewer(),
            {
              sessionId,
              terminalId,
              workspaceId,
              cwd,
              cols: 120,
              rows: 30,
              kind: 'terminal',
              shellOnly: true,
              visible: false,
            },
            { mayStart },
          ),
        write: async (sessionId, data, stillMay) => {
          const written = await terminals.controlPlane.write({ sessionId }, data, stillMay ? { stillMay } : {})
          return written.ok
            ? { ok: true as const }
            : { ok: false as const, reason: written.reason, message: written.message }
        },
        readTail: (sessionId, maxBytes) => terminals.runtime.readTerminalOutputTail(sessionId, { maxBytes }),
        kill: (sessionId) => terminals.runtime.sessions.killTerminal(sessionId),
      }
    },
    // What a live window on this machine shows now: where `send` may type,
    // besides the extension's own terminals. Only the desktop that holds the
    // windows knows which are open; anywhere else, none is.
    shownWorkspaces: () => workspacesShownIn(workspaceRegistry.getState(), options.liveWorkspaceWindowIds?.() ?? null),
    agentTitle: (workspaceId, agentId) =>
      (workspaceId ? workspaceRegistry.getRecord(workspaceId)?.agents[agentId]?.name : undefined) ?? null,
    workspace: (workspaceId) => {
      const record = workspaceRegistry.getRecord(workspaceId)
      if (!record) return null
      return {
        folderPath: record.folderPath ?? null,
        remote: workspaceHostIdOf(record) !== LOCAL_HOST_ID,
      }
    },
  })
  // Studio's events, as extensions hear them: bound to the workers once the
  // module kernel holds them (server-modules.ts, app-main.ts).
  const extensionEvents = createExtensionEvents()
  const stopStudioEvents = followStudioEvents(extensionEvents, {
    workspaces: {
      records: () => workspaceRegistry.getRecords(),
      subscribe: (listener) => workspaceRegistry.subscribe(() => listener()),
    },
    terminals: agentTerminals
      ? {
          list: () => agentTerminals!.runtime.sessions.listTerminals(),
          onChanged: (listener) => agentTerminals!.onChanged(listener),
          onAgentPhase: (listener) => agentTerminals!.runtime.registerAgentPhaseListener(listener),
        }
      : null,
    onChatEvent: (listener) => conversations.onEvent(listener),
    terminalTitle: (terminalId) => extensionTerminals.titleOf(terminalId),
  })

  // What this desktop's WSL terminals' agents report from inside their
  // distribution, relayed by its server on each connection to it.
  if (wslServers && agentTerminals) {
    const listener = agentTerminals.agentState
    wslServers.onConnected((connection) =>
      followRelayedAgentState(
        connection,
        (line) => listener.ingestLine(line),
        log('WSL terminal agents', { source: 'terminal' }),
      ),
    )
  }

  // The ids that the person added to a CLI's models here, and the ones they removed.
  const personModels = {
    userModels: (cli: string) => agentLaunchSettings.get().cliRuntimes[cli]?.models,
    removedModels: (cli: string) => agentLaunchSettings.get().cliRuntimes[cli]?.removedModels,
  }
  const conversationModelCatalog = createConversationModelCatalog({
    listClis: () => listPluginRegistryEntries(),
    readDiscovered: () => readDiscoveredCliModelCatalogs(),
    ...personModels,
    manifest: () => sharedModelManifest().current(),
  })

  // The agent CLIs this Studio runs, with what its own model picker offers for
  // each: `cliRuntimes.list`, and what a chat can move to.
  const studioCliRuntimes = createStudioCliRuntimes({
    listPlugins: () => getPluginRegistry().loaded(),
    // The model picker's sources, read where the picker's are: the
    // discovery cache under this Studio's data, and the person's own ids.
    readCliModelSources: async () => ({
      discovered: await readDiscoveredCliModelCatalogs().catch(() => ({})),
      ...personModels,
      manifest: sharedModelManifest().current(),
    }),
    namesOwnModels: (cli) =>
      conversationRuntime.getProviderCapabilities(conversationProviderForCli(cli) ?? '')?.models !== undefined,
  })

  // A launched chat's first message, written down until it is answered, and
  // sent at the next start when a stop cut it off (conversation-first-messages.ts).
  const firstMessages = createPendingFirstMessages({
    database,
    imagesRoot: join(dataDir, FIRST_MESSAGE_IMAGES_DIRNAME),
    warn: log('New chats', { level: 'warning' }),
  })
  // What nothing points at any more, removed in the background once per start.
  if (dataDirLock)
    void sweepDataFolder({
      dataDir,
      firstMessages,
      log: log('Data folder'),
    })
  // What deleted chats took of the disk, given back a little at a time: those
  // deleted now, and what an earlier run did not get to.
  const freeSpace = createFreeSpaceReclaimer(database, log('Data folder'))
  freeSpace.soon()
  const searchFill = startChatSearchFill(database, log('Data folder'))
  workspaceSyncService.subscribeEvents((event) => {
    if (event.type === 'workspace.removed') freeSpace.soon()
  })
  // Starting a chat for a caller with no window to start it in (a paired
  // machine's New chat, `conversation.create`, a module). The record goes
  // through the sequenced bus like any agent the core registers, so every
  // client hears about the chat the moment it exists.
  const conversationLaunchService = createConversationLaunchService({
    firstMessages,
    extensionHooks,
    // Whoever asked for the launch: the extension's caller, or the starter
    // the launch names (the connection, the gateway caller, the person).
    hookInvoker: (startedBy) => activeInvoker() ?? hookInvokers.ofAgent({ startedBy }),
    getWorkspace: (workspaceId) => workspaceRegistry.getRecord(workspaceId) ?? null,
    getLaunchSettings: () => agentLaunchSettings.get(),
    mcpServer: chatMcpServer,
    writeAgent: (workspaceId, agentId, agent) =>
      workspaceSyncService.updateWorkspaceAgent(workspaceId, agentId, agent, 'system'),
    listWorkspaces: () => workspaceRegistry.getRecords(),
    ...systemWorkspaces,
    persisted: () => workspaceSyncService.flush(),
    startSession: (input) => {
      noteAgentLaunch()
      return conversations.startSession(input)
    },
    send: (input) => conversations.sendTurn(input),
    commandReceipt: (sessionId, commandId) => conversations.commandReceipt(sessionId, commandId),
    recordProjectUse: (folderPath) => {
      agentLaunchSettings.update({ projectUse: { folderPath, at: Date.now() } }, 'system')
    },
    // A turn mode needs a provider that can run one; the others ignore it.
    runsTurnMode: (providerId, mode) => runsTurnMode(conversationRuntime.getProviderCapabilities(providerId), mode),
    // The levels the CLI's picker offers, from the same manifests it reads.
    reasoningLevels: (cli) =>
      listPluginRegistryEntries()
        .find((entry) => entry.id === cli)
        ?.reasoningSelection?.levels.map((level) => level.id) ?? [],
    // The levels that a chat runs on its model, which an extension's chat is held to.
    providerEfforts: async (providerId, modelId) =>
      modelEfforts(
        conversationRuntime.getProviderCapabilities(providerId)?.reasoningEfforts,
        (await chatModelTraits(providerId, modelId))?.effortLevels,
      ),
    // A new chat's worktree, cut by the machine the chat runs on, as a
    // scheduled run's is: from this core's worktree pool (a fresh one when the
    // pool declines), on the default branch, locked to its branch until the
    // chat claims it.
    getRepoRoot: (folderPath, hostId) =>
      withGitHost(hostId ? hosts.get(hostId) : null, () => getGitRepoRoot(folderPath)),
    createWorktree: async (input) => {
      const created = await withGitHost(input.hostId ? hosts.get(input.hostId) : null, () =>
        createGitWorktree({
          repoRoot: input.repoRoot,
          containerPath: input.containerPath,
          destinationPath: input.destinationPath,
          branchName: input.branchName,
          baseRef: input.baseRef ?? 'HEAD',
          fromPool: true,
          // A base an extension's hook named is forked from as named.
          ...(input.baseRef !== undefined ? { baseRefNamed: true } : {}),
          copyIncludedFiles: true,
          // The chat is created after its worktree, so the branch names the owner.
          agentLockOwner: input.branchName,
          // Every caller here is a client with a call timeout of its own (a
          // paired device's New chat, `conversation.create`): the chat is
          // made while the project's dependency install runs, and its first
          // message waits for it instead.
          dependencyInstall: 'start',
        }),
      )
      if (!created.ok) {
        const commit = await withGitHost(input.hostId ? hosts.get(input.hostId) : null, () =>
          runGitCommand(input.repoRoot, ['rev-list', '--max-count=1', '--all']),
        )
        const noCommits = commit.ok && !commit.stdout.trim()
        return { ok: false, message: created.message, ...(noCommits ? { noCommits } : {}) }
      }
      const installing = startedDependencyInstall(created.data.dependencyInstall)
      return {
        ok: true,
        path: created.data.path,
        branch: created.data.branch ?? input.branchName,
        baseRef: created.data.baseRef,
        ...(installing ? { dependencyInstall: installing } : {}),
      }
    },
    // The worktrees a new chat may be started in, read as `workspace.checkout`
    // reads them for the picker that named one: bare entries dropped, the main
    // worktree first. Asked of the machine the chat runs on.
    listWorktrees: async (repoRoot, hostId) => {
      const listed = await withGitHost(hostId ? hosts.get(hostId) : null, () =>
        listGitWorktrees(repoRoot, { resolvedRoot: true }),
      )
      if (!listed.ok) return null
      return listed.data.worktrees
        .filter((entry) => !entry.bare)
        .map((entry) => ({ path: entry.path, branch: entry.branch }))
    },
    // The same installer a terminal launch's skill-at-spawn uses, into the
    // folder the chat works in (a run's worktree when it has one).
    ensureSkillInstalled: (workingRoot, skillId) => ensureSkillInstalled(workingRoot, skillId),
    warn: log('Chat launch', { level: 'warning' }),
  })

  // The OpenCode and Grok sessions that the chats here run, kept so that the
  // import never offers one back (chat-session-record.ts).
  const chatSessionRecord = createChatSessionRecord(() => dataDir)
  conversationRuntime.onEvent((event) => {
    const sessionId = event.payload?.providerSessionId
    if (
      (event.type === 'session_started' || event.type === 'session_updated') &&
      typeof sessionId === 'string' &&
      RECORDED_CHAT_PROVIDERS.includes(event.providerId)
    )
      chatSessionRecord.note(sessionId)
  })
  // A chat's turn that worked in its checkout, or a revert there, for the
  // views of that checkout's git (git/chat-checkout-activity.ts).
  followChatCheckoutActivity({
    onEvent: (listener) => conversationRuntime.onEvent(listener),
    folderOf: ({ sessionId, workspaceId, agentId }) => {
      const record = workspaceRegistry.getRecord(workspaceId)
      return (
        conversationRuntime.sessionWorkspaceRoot(sessionId) ??
        conversationWorkingRoot(record?.agents[agentId], record?.folderPath)
      )
    },
    dropCounts: invalidateCheckoutSummary,
    resolveCheckout: resolveCheckoutForCwd,
    noteActivity: (gitRoot) => getGitRepoWatch().noteActivity(gitRoot),
  })
  // The sessions a person ran in an agent CLI's own terminal, brought in as
  // chats (conversation-import-service.ts). The CLIs' homes it reads are this
  // machine's, so the chats it writes are this process's own runtime's: a
  // session ran here, in a folder here.
  const conversationImport = createConversationImportService({
    listWorkspaces: () => workspaceRegistry.getRecords(),
    ...systemWorkspaces,
    importTranscript: (input) => conversationRuntime.importTranscript(input),
    getLaunchSettings: () => agentLaunchSettings.get(),
    // The sessions on record, and those that the chats here resume now, for
    // a chat that has not run since the record began.
    chatSessionIds: async () => {
      const ids = [...(await chatSessionRecord.ids())]
      for (const record of workspaceRegistry.getRecords())
        for (const [agentId, agent] of Object.entries(record.agents ?? {})) {
          const providerId = agent.runtimeKind === 'conversation' ? agent.conversation?.providerId : undefined
          const root =
            providerId && RECORDED_CHAT_PROVIDERS.includes(providerId)
              ? conversationWorkingRoot(agent, record.folderPath)
              : null
          if (!providerId || !root) continue
          const sessionId = await conversationRuntime
            .resumeSessionOf({ workspaceRoot: root, workspaceId: record.id, agentId, providerId })
            .catch(() => null)
          if (sessionId) ids.push(sessionId)
        }
      return ids
    },
  })

  // Chats that go on on another of the owner's machines, and those that come
  // from one (chat-transfer-domain.ts).
  const chatTransfers = createChatTransferDomain({
    database,
    dataDir: () => dataDir,
    record: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    records: () => workspaceRegistry.getRecords(),
    runtime: conversationRuntime,
    readPictures: (events) => readChatPictures(conversationRuntime, events),
    environmentId: () => ownEnvironmentId,
    packArtifacts: (chat) => artifacts.pack(chat),
    keepArtifacts: (chat, moved) => artifacts.unpack(chat, moved),
    packSurfaces: (chat) => agentSurfaces.pack(chat),
    keepSurfaces: (chat, moved) => agentSurfaces.unpack(chat, moved),
    packPullRequests: (chat) => pullRequests.record.pack(chat),
    keepPullRequests: (chat, moved, left) => pullRequests.record.receive(chat, moved, left),
    messageWaiting: (workspaceId) => messageWaitingIn(workspaceId),
    messageScheduled: (chat) =>
      scheduledMessages
        .state()
        .messages.some(
          (message) =>
            message.workspaceId === chat.workspaceId && message.agentId === chat.agentId && isStillAhead(message),
        ),
    ofProject: (workspaceId) => Boolean(projects?.idOfChat(workspaceId)),
    ...systemWorkspaces,
    holdFolder: (path) => worktrees.holdUnused(path, copy.server.chatTransfer.makingRoom),
    setChoices: (workspaceId, choices) => {
      workspaceSyncService.updateWorkspaceFields(workspaceId, choices, 'system')
    },
    settle: (workspaceId, settled) => void conversationLifecycle.settle(workspaceId, settled, 'system'),
    send: async (chat, message, commandId) => {
      const host = createConversationHost({ origin: { kind: 'studio', reason: 'chat-transfer' } })
      const key = host.resolveKey(chat.workspaceId, chat.agentId)
      const sent = key && (await host.command(key, 'studio-chat-transfer', commandId, { kind: 'send', message }))
      // not-copy: it goes to the diagnostics log.
      if (!sent?.ok) throw new Error(sent ? sent.message : 'the chat has no folder')
      // News of its pull requests that came along with it goes after this message.
      pullRequests.pruneWatches()
    },
    name: machineName,
    installed: (cli) =>
      knownCliAvailability({ cliRuntimes: agentLaunchSettings.get().cliRuntimes })[cli]?.installed !== false,
    log: log('Chat transfer', { level: 'warning' }),
  })

  // A chat whose CLI does not go on by itself when the agents it left working
  // are done is told what they did (background-agent-wakes.ts).
  const backgroundAgentWakes = createBackgroundAgentWakes({
    session: (sessionId) => {
      const listed = conversations.listSessions()
      return listed.ok ? listed.sessions.find((session) => session.sessionId === sessionId) : undefined
    },
    mayWake: (chat, session) => {
      const record = workspaceRegistry.getRecord(chat.workspaceId)
      const agent = record?.agents[chat.agentId]
      if (!record || !agent || agent.subagentOf || isSettledWorkspace(record)) return false
      if (session.phase === 'waiting_for_input' || secretAwaitedSince(chat) !== undefined) return false
      const provider = usageLimitProviderOfConversation(session.providerId)
      if (provider && usageRateLimit(provider).limited) return false
      return !scheduledMessages
        .state()
        .messages.some(
          (message) => message.queued && message.workspaceId === chat.workspaceId && message.agentId === chat.agentId,
        )
    },
    send: (input) => conversations.sendTurn(input),
    log: (message) => console.warn(`[background-agents] ${message}`),
  })
  conversations.onEvent(backgroundAgentWakes.onConversationEvent)
  conversationRuntime.onSessionIdle(backgroundAgentWakes.onSessionIdle)

  // The pull requests the conversations opened (pull-request-domain.ts): heard
  // from a chat's create calls, from a client's forwarded terminal tool calls,
  // and from the gateway's `pull_request.link`. Every client reads it through
  // `pullRequests.*`. With no `gh` on this machine it shows what it has, as
  // last read. A pull request an agent asked to have watched
  // (`pull_request.watch`) wakes its chat through the same send a resume
  // after a usage limit takes, marked as Studio's (studio-pull-request-wakes.ts).
  const pullRequests = createPullRequestDomain({
    database,
    conversations,
    wakes: studioPullRequestWakes({
      conversations,
      workspaceRecord: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
      workspaceRemoved: (workspaceId) => isWorkspaceTombstoned(workspaceRegistry.getTombstones(), workspaceId),
      // Called only once a wake goes, long after the core is composed.
      createHost: (hostOptions) => createConversationHost(hostOptions),
      log: log('Pull request watch'),
    }),
    // An open pull request is probed every couple of minutes while a window
    // is in front, and far less often while none is.
    // A watch whose read fails for want of `gh` here holds, and says so.
    recordOptions: { focus: powerActivity, ghLacking: (reason) => readiness.ghLacking(reason) },
    workspaceFolder: (workspaceId) => workspaceRegistry.getRecord(workspaceId)?.folderPath ?? null,
    log: log('Pull request record', { level: 'warning' }),
  })

  // The local servers the conversations' agents started (local-server-domain.ts):
  // linked through the gateway's `local_server.link`, checked from here, where
  // the agents run, and read by every client through `localServers.*`. A
  // command the agent gave without a folder runs where its chat works (the
  // session's own root, a worktree, when it has one), else in the workspace's
  // folder; a folder on another machine is not one to run in here.
  const localFolder = (folder: string | null | undefined) => (folder && !isMachinePath(folder) ? folder : null)
  const localServers = createLocalServerDomain({
    database,
    conversationFolder: (key) => {
      const latest = newestSessionOf(conversations, key)
      const sessionRoot = latest ? conversations.sessionWorkspaceRoot(latest.sessionId) : null
      return localFolder(sessionRoot) ?? localFolder(workspaceRegistry.getRecord(key.workspaceId)?.folderPath)
    },
    // Read from the registry's tombstones rather than from a missing record:
    // a registry that failed to load is not a person removing every workspace.
    workspaceRemoved: (workspaceId) => isWorkspaceTombstoned(workspaceRegistry.getTombstones(), workspaceId),
    log: log('Local servers', { level: 'warning' }),
  })
  // What this machine's agents started and left running (agent-process-domain.ts):
  // read from the processes themselves on each ask, where the agents run.
  const processes = createAgentProcessDomain({
    // A program is left behind only once its chat is: settled, removed, or
    // its workspace gone. A registry with no records at all may simply not
    // have loaded, which is not every chat removed.
    chatOpen: (workspaceId, agentId) => {
      if (isWorkspaceTombstoned(workspaceRegistry.getTombstones(), workspaceId)) return false
      const record = workspaceRegistry.getRecord(workspaceId)
      if (!record) return workspaceRegistry.getRecords().length > 0 ? false : null
      if (record.settledAt) return false
      if (agentId && !record.agents[agentId]) return false
      return true
    },
    log: log('Agent processes', { level: 'warning' }),
  })
  // A removed workspace's servers go with it, whichever door removed it.
  const stopPruningLocalServers = workspaceRegistry.subscribe(() => void localServers.prune())
  // A settled or deleted chat's pull request watches stop with it: there is
  // nobody to wake. Waking from sleep looks again at news a timer held.
  const stopFollowingWatchedChats = [
    workspaceRegistry.subscribe(() => pullRequests.pruneWatches()),
    powerActivity.onResume(() => pullRequests.wakeWatches()),
  ]

  // What an agent of this app is running on now, for the gateway's launch cap:
  // an agent may start agents only at its own preset or stricter.
  const resolveAgentPermissionPreset: AgentPermissionResolver = createAgentPermissionResolver({
    listConversationSessions: (agentId) => {
      const listed = conversations.listSessions({ agentId })
      return listed.ok ? listed.sessions : []
    },
    listTerminalSessions: () => agentTerminals?.list() ?? [],
    readAgentRecordPreset: (workspaceId, agentId) => {
      const agent = workspaceRegistry.getRecord(workspaceId)?.agents[agentId]
      return agent ? { found: true, preset: agent.cliPermissionPreset } : { found: false }
    },
  })

  // The machine a chat runs on and its pull requests, as a paired phone's
  // list shows them: read from the registry, the launch settings and the pull
  // request record, never from a machine or GitHub.
  const machineContext = (): ConversationMachineContext => ({
    hostName: readHostName(),
    platform: process.platform,
    marks: agentLaunchSettings.get().machineMarks,
  })
  const listedChangeCounts = createListedChangeCounts({
    lastKnown: lastKnownCheckoutSummary,
    read: (checkoutPath) => getWorkspaceChangeSummary({ checkoutPath }),
    resolve: resolveCheckoutForCwd,
  })
  const listMarks = {
    // What a paired desktop's management of each chat reads: whether it
    // compacts by itself, by its own Auto compact switch or by this
    // machine's default where it left that unset.
    manageOf: (keys: Array<{ workspaceId: string; agentId: string }>) => {
      const byDefault = effectiveAgentLaunchSettings(agentLaunchSettings.get()).autoCompactChats === true
      return new Map(
        keys.map((key) => {
          const record = workspaceRegistry.getRecord(key.workspaceId)
          const own = record?.projectId ? true : record?.autoCompactEnabled // a project's chat always does
          return [`${key.workspaceId}:${key.agentId}`, { autoCompact: typeof own === 'boolean' ? own : byDefault }]
        }),
      )
    },
    machineReader: () => {
      const context = machineContext()
      return (workspaceId: string) => conversationHostOf(workspaceRegistry.getRecord(workspaceId) ?? null, context)
    },
    pullRequestsOf: async (keys: Array<{ workspaceId: string; agentId: string }>) => {
      const found = await pullRequests.list({ conversations: keys })
      return new Map(
        found.conversations.map((entry) => [
          `${entry.workspaceId}:${entry.agentId}`,
          conversationPullRequestsOf(entry.pullRequests),
        ]),
      )
    },
    // The local servers the chats' agents linked, as the record last checked
    // them: what a paired machine's strip draws under the chat.
    localServersOf: async (keys: Array<{ workspaceId: string; agentId: string }>) => {
      const found = await localServers.list({ conversations: keys })
      return new Map(
        found.conversations.map((entry) => [
          `${entry.workspaceId}:${entry.agentId}`,
          conversationLocalServersOf(entry.servers),
        ]),
      )
    },
    selfMachine: () => tailnetSelfMachine(machineContext()),
    branchesOf: (workspaceIds: string[]) =>
      conversationBranchesOf(
        workspaceIds,
        (workspaceId) => workspaceRegistry.getRecord(workspaceId)?.folderPath ?? null,
        resolveCheckoutForCwd,
      ),
    // The chat's own folder (its worktree, when the agent works in one),
    // with the last counts that the sidebar's shared reading holds. The list
    // never waits for git: what is stale is read behind it.
    checkoutsOf: async (keys: Array<{ workspaceId: string; agentId: string; live: boolean }>) => {
      const found = await conversationCheckoutsOf(
        keys,
        ({ workspaceId, agentId }) => {
          const record = workspaceRegistry.getRecord(workspaceId)
          if (!record) return null
          const agent = record.agents[agentId]
          const path = conversationWorkingRoot(agent, record.folderPath)
          if (!path) return null
          const agentWorktree = agent?.execution?.mode === 'worktree' && Boolean(agent.execution.cwd?.trim())
          return { path, worktree: agentWorktree || Boolean(record.worktree) }
        },
        listedChangeCounts.known,
      )
      listedChangeCounts.readBehind()
      return found
    },
  }
  // A chat's rest and its person-clocks, written for a paired device to the
  // same record the sidebar writes (conversation-lifecycle.ts). Busy is
  // anything ending the chat's processes would cut short: a chat's turn
  // starting, running or waiting on the person, an agent it launched still
  // working in the background under any parent phase, or one of its agent
  // terminals mid-turn (`conversationSessionWorking`, `terminalAgentWorking`).
  const terminalWorking = (workspaceId: string) =>
    (agentTerminals?.list() ?? []).some(
      (session) => session.kind === 'agent' && session.workspaceId === workspaceId && terminalAgentWorking(session),
    )
  const chatWorking = (workspaceId: string) => {
    const listed = conversations.listSessions({ workspaceId })
    if (listed.ok && listed.sessions.some(conversationSessionWorking)) return true
    return terminalWorking(workspaceId)
  }
  // An agent's own chat turn, and nothing else: no other chat or agent
  // terminal of the workspace at work (`onlyOwnChatTurn`).
  const onlyOwnTurn = (workspaceId: string, agentId: string) => {
    const listed = conversations.listSessions({ workspaceId })
    return listed.ok && onlyOwnChatTurn(listed.sessions, agentId) && !terminalWorking(workspaceId)
  }
  // A message held for the end of a turn: the scheduled messages, created
  // below, hold the ones a paired machine queued and the ones that came due
  // mid-turn.
  const messageWaitingIn = (workspaceId: string) =>
    scheduledMessages
      .state()
      .messages.some(
        (message) =>
          message.workspaceId === workspaceId &&
          !message.failure &&
          (message.queued === true || message.waitingSince !== undefined || message.sending === true),
      )
  const conversationLifecycle = createConversationLifecycle({
    getRecord: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    updateWorkspaceFields: (workspaceId, patch, actor) =>
      workspaceSyncService.updateWorkspaceFields(workspaceId, patch, actor),
    rewindVisit: (workspaceId, lastVisitedAt, actor) =>
      workspaceSyncService.rewindVisit(workspaceId, lastVisitedAt, actor),
    // A person's name, as a window's Rename writes one: locked, and stamped now.
    renameWorkspace: (workspaceId, name, actor) =>
      workspaceSyncService.renameWorkspace(workspaceId, name, true, actor, Date.now()),
    isWorking: chatWorking,
    // A window's own Settle and Snooze: an agent at work, not one waiting on the person.
    onlyTurnOf: onlyOwnTurn,
    messageWaiting: messageWaitingIn,
    log: log('Conversation settle'),
    // The transcripts' index too, as the list reads it: after a restart a
    // chat-only conversation's finishes are on record only there.
    latestChatTurnEnd: async (workspaceId) => {
      const workspaceRoot = workspaceRegistry.getRecord(workspaceId)?.folderPath
      const indexed = workspaceRoot
        ? await conversations.listThreads({ workspaceId, workspaceRoot }).catch(() => null)
        : null
      const indexedEnd = Math.max(
        -1,
        ...(indexed?.ok ? indexed.threads : []).map((thread) => thread.lastTurnEndedAt ?? -1),
      )
      const listed = conversations.listSessions({ workspaceId })
      return latestTurnEnd(listed.ok ? listed.sessions : [], { workspaceId }, indexedEnd)
    },
  })
  // A settle an agent asked for on its own chat goes ahead, or is let go, on
  // that chat's events: every chat's, a distribution's or an SSH machine's
  // included. For the core's life, as the chats are.
  conversations.onEvent((event) => conversationLifecycle.onConversationEvent(event))
  // Moving a chat to another folder and its project (conversation-move.ts):
  // the chat's sessions end, its history goes to the new project's store, and
  // its agent starts there on the next turn. A move its agent asked for waits
  // on that agent's turn, as a settle does.
  const conversationMove = createConversationMove({
    getRecord: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    updateWorkspaceFields: (workspaceId, patch, actor) =>
      workspaceSyncService.updateWorkspaceFields(workspaceId, patch, actor),
    isFolder: isDirectory,
    isWorking: chatWorking,
    onlyTurnOf: onlyOwnTurn,
    messageWaiting: messageWaitingIn,
    stopChats: async (workspaceId) => {
      const listed = conversations.listSessions({ workspaceId })
      const live = listed.ok ? listed.sessions.filter((session) => session.status !== 'stopped') : []
      for (const session of live) await conversations.stopSession({ sessionId: session.sessionId })
      await conversationRuntime.flushTranscripts()
    },
    // The chat's rows go with its store folder: renamed to the new store's in
    // one transaction that notes the move, then its files; the note goes once
    // the record is written (chat-moves.ts).
    moveStorage: async (workspaceId, fromFolder, toFolder) => {
      const segment = conversationStorageSegment(workspaceId)
      const move = {
        workspaceId,
        fromFolder,
        toFolder,
        fromKey: chatKey(workspaceStorePath(fromFolder, 'conversations', segment)),
        toKey: chatKey(workspaceStorePath(toFolder, 'conversations', segment)),
      }
      if (move.fromKey === move.toKey) return
      // A store that already holds rows of this chat refuses the rename (its keys), and nothing moves.
      await database.batch(beginChatMoveStatements(move))
      try {
        await moveConversationStorage(workspaceId, fromFolder, toFolder)
      } catch (error) {
        await database.batch(undoChatMoveStatements(move))
        throw error
      }
    },
    // Once the record with the new folder is committed, not merely asked for.
    moveSettled: async (workspaceId) => {
      await workspaceSyncService.whenWritten()
      await endChatMove(database, workspaceId)
    },
    log: log('Conversation move'),
  })
  conversations.onEvent((event) => conversationMove.onConversationEvent(event))

  // The rest sweep (studio-settlement.ts): main settles a quiet chat and
  // wakes a resting one that works again, with or without a window open, on
  // the Settled chats settings each window pushes here. It runs where the chat
  // is, so on every server that a desktop owns too. Such a server holds no
  // windows, so it waits until that desktop has handed it the person's
  // settings and said which of its chats the desktop's windows have in front
  // (`shownChatsPush`, below).
  const settledChatsSettings = createSettledChatsSettingsStore({
    resolveUserDataDir: () => platform.paths.dataDir(),
    logDiagnostic: logDiagnostic('workspace'),
  })
  const settlement = createStudioSettlement({
    registry: workspaceRegistry,
    conversations,
    pullRequests: {
      whenLoaded: () => pullRequests.record.whenLoaded(),
      forWorkspace: (workspaceId) => pullRequests.record.forWorkspace(workspaceId),
      onChanged: (listener) => pullRequests.onChanged(listener),
    },
    settings: settledChatsSettings,
    terminals: {
      list: () => agentTerminals?.list() ?? [],
      ...(agentTerminals
        ? {
            onChanged: agentTerminals.onChanged,
            end: (workspaceId: string) => agentTerminals.endWorkspaceTerminals(workspaceId),
          }
        : {}),
    },
    lifecycle: conversationLifecycle,
    recordTurnEnd: (workspaceId, at) => {
      workspaceSyncService.updateWorkspaceFields(workspaceId, { lastTurnEndedAt: at }, 'system')
    },
    onResume: (listener) => powerActivity.onResume(listener),
    shownElsewhere: options.role !== 'desktop',
    log: log('Rest sweep'),
  })
  settlement.start()
  // The usage limits, read again when somebody looks at them and the last
  // reading is old: a window's list, or a paired device that opens a chat.
  const refreshUsageLimits = createUsageLimitsRefresher({
    store: usageLimitsStore(),
    read: usageLimitReads(() => agentLaunchSettings.get().cliRuntimes as ConversationCliRuntimeOverrides),
  })
  // The composer's `/` lists, one set for the process, made on first ask: a
  // window's `conversation-commands:list` (server-chat.ts) and a paired
  // desktop's read of a chat here (`conversation-commands`) share its probes,
  // their limits and its disk cache.
  let commandLists: ConversationCommandsService | null = null
  const conversationCommands = (): ConversationCommandsService =>
    (commandLists ??= createConversationCommandsService({
      cliRuntimes: () => agentLaunchSettings.get().cliRuntimes,
      cache: createConversationCommandsDiskCache({ file: join(dataDir, CONVERSATION_COMMANDS_CACHE_FILE) }),
      // Each skill wears its plugin's artwork, on this machine's lists and
      // on what a paired machine and the phone read of a chat here.
      decorate: (catalog) => agents.skills.skillArtwork.decorate(catalog),
    }))
  // The conversation host every remote door wraps: the tailnet lane a paired
  // device follows chats through, and the Studio RPC a local app does. One
  // factory, so a chat lists, resumes and switches the same by either.
  // `origin` is for Studio's own sends (a resume after a usage limit): they
  // are not the person writing, so each is recorded as Studio's and the chat
  // keeps its place in the lists ordered by when the person last did.
  // `lifecycleList` is for a door that advertises `conversation-lifecycle`
  // (the tailnet lane and the Studio RPC): its list leaves settled chats out,
  // in the sidebar's order.
  // `hookAs` is for sends nobody typed that the extensions' prompt hooks
  // check (a sub-agent's next task, a first message resent after a stop).
  const createConversationHost = (
    hostOptions: {
      origin?: ConversationMessageOrigin
      hookAs?: ConversationPromptHookAs
      lifecycleList?: boolean
    } = {},
  ) =>
    createConversationGatewayHost(
      conversations,
      (workspaceId) => workspaceRegistry.getRecord(workspaceId)?.folderPath ?? null,
      () =>
        workspaceRegistry
          .getRecords()
          .filter((record) => Boolean(record.folderPath))
          .map((record) => ({
            workspaceId: record.id,
            workspaceRoot: record.folderPath!,
          })),
      // A chat's own agent record carries the preset the person last chose
      // for it; a chat without one starts on the app-wide spawn default, as a
      // new chat in a window does.
      (key) =>
        parseCliPermissionPreset(
          workspaceRegistry.getRecord(key.workspaceId)?.agents[key.agentId]?.cliPermissionPreset,
        ) ?? effectiveAgentLaunchSettings(agentLaunchSettings.get()).lastAgentSpawnPermissionPreset,
      // The chat's title, which this desktop's tab and sidebar show, so a
      // remote lists the chat as it is called here rather than by its first
      // message, and never by its agent's name.
      (key) => workspaceRegistry.getRecord(key.workspaceId)?.name,
      // The chat's CLI catalog as this machine's own picker lists it, so a
      // paired device offers the same models and can switch to no other.
      conversationModelCatalog,
      listMarks,
      {
        workspaceOf: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
        cliRuntimes: () => agentLaunchSettings.get().cliRuntimes as ConversationCliRuntimeOverrides,
        agentClis: studioCliRuntimes,
        agentInstalled: (cli) =>
          knownCliAvailability({ cliRuntimes: agentLaunchSettings.get().cliRuntimes })[cli]?.installed,
        // What chats sent, the pictures their steps returned, and pasted images.
        imageRoots: () => [
          join(dataDir, CONVERSATION_ATTACHMENTS_DIRECTORY),
          join(dataDir, CONVERSATION_TOOL_IMAGES_DIRECTORY),
          attachmentImagesRoot(),
        ],
        ...(hostOptions.lifecycleList ? { lifecycleList: true } : {}),
        ...(hostOptions.hookAs ? { sendHookAs: hostOptions.hookAs } : {}),
        ...(hostOptions.origin
          ? { sendOrigin: hostOptions.origin }
          : {
              noteUserMessage: (workspaceId: string, at: number) =>
                conversationLifecycle.noteUserMessage(workspaceId, at, 'gateway'),
            }),
        reasoningEffortOf: (key) =>
          workspaceRegistry.getRecord(key.workspaceId)?.agents[key.agentId]?.conversationReasoningEffort,
        fastOf: (key) => workspaceRegistry.getRecord(key.workspaceId)?.agents[key.agentId]?.conversationFast === true,
        // A phone's switch moves the chat's record as the chat view's own does,
        // through the same bus, so it outlives the session it was applied to.
        writeAgentChoice: (key, patch) => {
          if (!workspaceRegistry.getRecord(key.workspaceId)?.agents[key.agentId]) return
          workspaceSyncService.updateWorkspaceAgent(key.workspaceId, key.agentId, patch, 'system')
        },
        // A message a paired machine queued while the chat's turn ran is held
        // here, among the scheduled messages below, and sent from here when the
        // turn ends: the machine that typed it may sleep or close meanwhile.
        heldMessages: studioHeldMessages(() => scheduledMessages, dataDir),
        // A fork a paired machine asked for joins the chat's workspace as a
        // window's Fork from here adds one (forkFromHere.tsx): named after the
        // chat beside the workspace's others, the chat's twin in its engine,
        // folder and choices, written through the same bus.
        forks: {
          name: (chat, newAgentId) => {
            const record = workspaceRegistry.getRecord(chat.workspaceId)
            const parent = record?.agents[chat.agentId]
            if (!record || !parent?.conversation)
              return { ok: false, message: copy.server.core.studioCore.thisChatCannotBeForked }
            if (record.agents[newAgentId]) return { ok: false, message: copy.server.core.studioCore.thatChatIdIsTaken }
            const taken = Object.values(record.agents).map((agent) => agent.name)
            return { ok: true, name: forkName(parent.name || copy.server.core.studioCore.chat, taken) }
          },
          add: (chat, newAgentId, name) => {
            const parent = workspaceRegistry.getRecord(chat.workspaceId)?.agents[chat.agentId]
            if (!parent?.conversation) return { ok: false, message: copy.server.core.studioCore.theChatItWasForked }
            const written = workspaceSyncService.updateWorkspaceAgent(
              chat.workspaceId,
              newAgentId,
              { ...defaultAgent(newAgentId, name), ...forkedAgentPatch(parent, name) },
              'system',
            )
            return written.ok ? { ok: true } : { ok: false, message: written.message }
          },
        },
        // A paired desktop's composer: the files a mention names, searched as
        // the @ picker here searches, and the chat CLI's `/` list.
        searchFiles: async (input) => {
          // Loaded on the first search: the searcher's ignore-file reader is
          // a dependency a server bundle resolves only beside node_modules,
          // and starting must not need it.
          const { searchFiles } = await import('../../main/filesystem-search')
          return searchFiles(TAILNET_FILE_SEARCH_SENDER, {
            rootPath: input.rootPath,
            query: input.query,
            limit: input.limit,
            purpose: 'mention',
            channel: input.channel,
          })
        },
        commandsOf: (input) =>
          conversationCommands().list({
            cli: input.cli,
            cwd: input.cwd,
            ...(input.refresh ? { refresh: true } : {}),
          }),
        // A message a paired machine scheduled into a chat here for a time is
        // kept among the same scheduled messages, and sent from here then.
        scheduledSends: studioScheduledSends(() => scheduledMessages),
        // What this machine's agents reported of their plans' limits, and the
        // resume it sends a chat a limit stopped, for a paired machine's strip
        // and tray.
        usageLimits: studioConversationUsageLimits(() => usageLimitResumes, undefined, refreshUsageLimits),
        // What moves a paired machine's panel for a chat here.
        subagentChanges: subagentChangesOf({
          onEvent: (listener) => conversations.onEvent(listener),
          // Its pull requests are kept in a record of their own.
          onRecords: (listener) => {
            const stops = [
              workspaceRegistry.subscribe(listener),
              pullRequests.onChanged(listener),
              threadsElsewhere?.onChanged(listener) ?? (() => undefined),
            ]
            return () => stops.forEach((stop) => stop())
          },
        }),
        subagentPullRequests: (chat) =>
          everySubagentHere.worksElsewhere(chat)
            ? (threadsElsewhere?.pullRequestsOf(chat) ?? [])
            : conversationPullRequestsOf(pullRequests.record.forConversation(chat)),
        // A project's threads on other machines, listed beside the ones here.
        subagentsElsewhere: {
          agentsOf: (workspaceId) => threadsElsewhere?.agentsOf(workspaceId) ?? {},
          session: (chat) => threadsElsewhere?.session(chat),
          placeOf: (chat) => threadsElsewhere?.placeOf(chat) ?? null,
        },
        // A paired machine's Diff tab for a chat here: read in the chat's own
        // folder, as its counts are.
        checkoutChanges: createConversationCheckoutChanges({
          checkoutOf: ({ workspaceId, agentId }) => {
            const record = workspaceRegistry.getRecord(workspaceId)
            if (!record) return null
            return conversationWorkingRoot(record.agents[agentId], record.folderPath)
          },
        }),
      },
    )

  // A chat a usage limit stopped picks up again when the limit resets
  // (usage-limits/resume.ts, wired in studio-usage-limit-resumes.ts). The
  // limits are reported in this process, by the chats it runs; the resume goes
  // through the same send a paired device's does, marked as Studio's.
  const usageLimitResumes = createStudioUsageLimitResumes({
    dataDir,
    storage: createSnapshotStorage(database, 'usage_limit_resumes'),
    conversations,
    workspaceRecord: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    createHost: (hostOptions) => createConversationHost(hostOptions),
    beforeSubagentResume: (chat, task) => resumeSubagentRound(chat, task),
    afterSubagentResume: (chat, result) => {
      // Sent: the parent hears from the round itself, so the notice that it
      // was still owed about the stop goes. Refused: the round fails, as a
      // refused `subagent.resume` does, and the parent's notice stands.
      if (result.ok) agentTerminals?.launchNotices.withdraw(chat)
      else subagents.fail(chat, result.message ?? copy.server.core.studioCore.theResumeDidNotReach)
    },
    stopAskedAt: (sessionId) => conversationRuntime.stopAskedAt(sessionId),
    log: log('Usage limits'),
  })
  // Read once: the person's settings wait on it, in either direction (below).
  const usageLimitResumesRead = usageLimitResumes.start()

  // A sub-agent that the app runs and that Studio resumes goes on as a new
  // round of its task, as `subagent.resume` sends one: its end is cleared, and
  // its parent hears this round's end. The notice that its parent was owed
  // about the stop goes only once the resume is sent (`afterSubagentResume`
  // above), so that a resume that never goes out leaves the parent told.
  function resumeSubagentRound(chat: { workspaceId: string; agentId: string }, task: string): number | null {
    const agent = workspaceRegistry.getRecord(chat.workspaceId)?.agents[chat.agentId]
    const parentId = agent?.subagentOf?.agentId
    if (!agent || !parentId) return null
    const firstLine = task.split('\n', 1)[0]!.trim()
    const round = subagents.beginRound(
      chat,
      firstLine.length > 200 ? `${firstLine.slice(0, 199).trimEnd()}…` : firstLine,
    )
    if (!round) return null
    const notices = agentTerminals?.launchNotices
    if (!notices) return round.startedAt
    const session = newestSessionOf(conversations, chat)
    const providerId = agent.conversation?.providerId ?? session?.providerId
    const cli = cliForConversationProvider(providerId)
    // Linked again under the session it has now. A parent whose session is
    // not open yet (after a restart) keeps the link that the notices brought
    // back, which finds the sub-agent by its chat.
    notices.link({
      parent: { workspaceId: chat.workspaceId, agentId: parentId },
      child: {
        ...chat,
        sessionId: session?.sessionId ?? chat.agentId,
        transport: 'conversation',
        name: agent.name,
        subagent: true,
        ...(cli ? { cli } : {}),
      },
    })
    return round.startedAt
  }

  // A sub-agent whose CLI was not signed in goes on with its task once the
  // person has signed in beside it, on the same path (subagent-sign-in.ts).
  const subagentSignIns = createSubagentSignIns({
    agentsOf: (workspaceId) => workspaceRegistry.getRecord(workspaceId)?.agents ?? null,
    session: (chat) => newestSessionOf(conversations, chat),
    cliOf: (agent) => cliForConversationProvider(agent.conversation?.providerId),
    setupOf: (chat) => chatAgentSetup(chat),
    lastMessage: async (chat, until) => {
      const key = subagentKey(chat)
      if (!key) return null
      const read = await conversations.readConversationSync(key, { turnLimit: 50 })
      if (!read.ok) return null
      const events = read.kind === 'snapshot' ? read.page.events : read.events
      const sent = events.findLast((event) => event.type === 'user_message' && event.createdAt <= until)
      return typeof sent?.payload?.text === 'string' ? sent.payload.text : null
    },
    rest: (sessionId) => conversations.suspendSession({ sessionId }),
    beginRound: (chat, taskLine) => resumeSubagentRound(chat, taskLine),
    send: async (chat, message, commandId, hookAs) => {
      const host = createConversationHost({ origin: SUBAGENT_TASK_ORIGIN, ...(hookAs ? { hookAs } : {}) })
      // Where its session ran, which is its parent's worktree when that has one.
      const key = subagentKey(chat)
      if (!key) return { ok: false, message: copy.server.core.studioCore.theResumeDidNotReach }
      // The notice that its parent was still owed about the missing sign-in
      // goes once the chat has taken the task, which then reports its own end.
      const stopWatching = conversations.onEvent((event) => {
        if (event.type !== 'user_message' || event.payload?.commandId !== commandId) return
        if (event.workspaceId === chat.workspaceId && event.agentId === chat.agentId)
          agentTerminals?.launchNotices.withdraw(chat)
      })
      try {
        const sent = await host.command(key, 'studio-subagent-sign-in', commandId, { kind: 'send', message })
        if (sent.ok) return { ok: true }
        return {
          ok: false,
          message: sent.message ?? copy.server.core.studioCore.theResumeDidNotReach,
          ...(sent.failure ? { failure: sent.failure } : {}),
        }
      } finally {
        stopWatching()
      }
    },
    fail: (chat, message, refused) => {
      // A turn that ran has ended the round, and its parent hears that end.
      const ended = workspaceRegistry.getRecord(chat.workspaceId)?.agents[chat.agentId]?.subagentEnd
      subagents.fail(chat, message, refused)
      // Refused for want of a sign-in still, what the parent was told stands.
      if (!ended && refused.failure?.kind !== 'auth_expired')
        agentTerminals?.launchNotices.subagentFailed(chat, message)
    },
    log: (message) => console.warn(`[subagents] ${message}`),
  })

  // A sub-agent's record says when Studio resumes it, so that its row says so
  // wherever it is drawn: this window's panel reads the record, and a paired
  // machine reads the row that the conversation host builds from it.
  const subagentsWithResume = new Set<string>()
  for (const record of workspaceRegistry.getRecords())
    for (const [agentId, agent] of Object.entries(record.agents))
      if (agent?.subagentEnd?.resumeAt !== undefined) subagentsWithResume.add(`${record.id}\0${agentId}`)
  // Its own writes announce a change of the records, which calls it again:
  // that call waits for this one to finish, and then runs once.
  let syncingSubagentResumes: 'idle' | 'busy' | 'again' = 'idle'
  function syncSubagentResumes(): void {
    if (syncingSubagentResumes !== 'idle') {
      syncingSubagentResumes = 'again'
      return
    }
    do {
      syncingSubagentResumes = 'busy'
      syncSubagentResumesOnce()
    } while ((syncingSubagentResumes as string) === 'again')
    syncingSubagentResumes = 'idle'
  }
  function syncSubagentResumesOnce(): void {
    const scheduled = new Map<string, number>()
    for (const notice of usageLimitResumes.state().notices)
      // Only a limit's: the row says that it waits for the limit.
      if (notice.resumeAt !== null && notice.reason !== 'restart')
        scheduled.set(`${notice.workspaceId}\0${notice.agentId}`, notice.resumeAt)
    for (const key of new Set([...scheduled.keys(), ...subagentsWithResume])) {
      const [workspaceId, agentId] = key.split('\0') as [string, string]
      const agent = workspaceRegistry.getRecord(workspaceId)?.agents[agentId]
      const end = agent?.subagentOf ? agent.subagentEnd : undefined
      if (!end) {
        subagentsWithResume.delete(key)
        continue
      }
      const resumeAt = scheduled.get(key)
      if (end.resumeAt === resumeAt) continue
      const { resumeAt: _was, ...rest } = end
      workspaceSyncService.updateWorkspaceAgent(
        workspaceId,
        agentId,
        { subagentEnd: resumeAt !== undefined ? { ...rest, resumeAt } : rest },
        'system',
      )
      if (resumeAt === undefined) subagentsWithResume.delete(key)
      else subagentsWithResume.add(key)
    }
  }
  usageLimitResumes.onChanged(() => syncSubagentResumes())
  workspaceSyncService.subscribeEvents((event) => {
    if (event.type === 'workspace.agents_updated') syncSubagentResumes()
  })
  const stopFollowingResumes = [
    // A timer stands still while the computer sleeps; waking reads the clock again.
    powerActivity.onResume(() => usageLimitResumes.wake()),
    powerActivity.onScreenLockChange((locked) => {
      if (!locked) usageLimitResumes.wake()
    }),
    // A deleted chat's resume goes with it.
    workspaceRegistry.subscribe(() => usageLimitResumes.prune()),
  ]

  // A Claude chat with Auto compact on is compacted by Studio while it sits
  // idle, just before its prompt cache expires (conversation-auto-compact.ts,
  // wired in studio-auto-compact.ts): this core's own chats' sessions (a
  // distribution's and an SSH machine's are compacted there); the send goes
  // through the same door a resume after a usage limit takes, marked as
  // Studio's. Looked at again whenever a chat, its record or the default
  // moves, and on waking, since a timer stands still while the machine sleeps.
  const autoCompact = createStudioAutoCompact({
    conversations,
    workspaceRecord: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    enabledByDefault: () => effectiveAgentLaunchSettings(agentLaunchSettings.get()).autoCompactChats,
    projectChat: (chat) => {
      if (!projectAgent.leads(chat)) return null
      const agents = Object.entries(everySubagentHere.agentsOf(chat.workspaceId) ?? {})
      // A thread's question is answered in the project's chat too.
      const asked = agents.some(
        ([agentId, agent]) =>
          agent.subagentOf?.agentId === chat.agentId &&
          subagentLiveStatusOf(agent, everySubagentHere.session({ ...chat, agentId })) === 'needs_input',
      )
      return { held: asked || messageWaitingIn(chat.workspaceId) }
    },
    createHost: (hostOptions) => createConversationHost(hostOptions),
    log: log('Auto compact'),
  })
  // The files a chat's agent showed the person in the chat (`file.view`),
  // which the person saves from the chat (`fileViews.*`): kept here, beside
  // the chats, so a paired device and a browser tab save on this machine.
  // What each chat's editor shows (`editor.open`), whose files are read and saved as the views' are.
  const editorStates = createEditorStates()
  const fileViews = createFileViews({
    database,
    editorShows: ({ workspaceId }, path) => editorStates.shows(workspaceId, path),
    folderOf: ({ workspaceId, agentId }) => {
      const record = workspaceRegistry.getRecord(workspaceId)
      return conversationWorkingRoot(record?.agents[agentId], record?.folderPath) ?? null
    },
  })
  // An agent compacting its own chat (`conversation.compact`): held until its
  // turn ends, then sent as the auto compaction's is, through the same door,
  // as Studio's own message that says the agent asked for it.
  let selfCompactHost: ReturnType<typeof createConversationHost> | null = null
  const selfCompact = createConversationSelfCompact({
    sessionOf: (workspaceId, agentId) => {
      const listed = conversations.listSessions({ workspaceId, agentId })
      return (listed.ok ? listed.sessions : []).find((session) => session.status !== 'stopped') ?? null
    },
    messageWaiting: messageWaitingIn,
    send: (session, commandId) => {
      selfCompactHost ??= createConversationHost({ origin: AGENT_COMPACT_ORIGIN })
      return sendStudioCompaction(selfCompactHost, session, commandId)
    },
    log: log('Conversation compact'),
  })
  conversations.onEvent((event) => selfCompact.onConversationEvent(event))
  retireDogChat({
    records: () => workspaceRegistry.getRecords(),
    unmark: ({ workspaceId, agentId }) =>
      workspaceSyncService.updateWorkspaceAgent(workspaceId, agentId, { dog: undefined }, 'system'),
    settle: (workspaceId) => conversationLifecycle.settle(workspaceId, true, 'system'),
  })
  const stopFollowingAutoCompact = [
    workspaceRegistry.subscribe(() => autoCompact.recompute()),
    agentLaunchSettings.subscribe(() => autoCompact.recompute()),
    powerActivity.onResume(() => autoCompact.recompute()),
  ]

  // Messages a person scheduled into a chat from its composer's "+"
  // (scheduled-messages/scheduled-messages.ts, wired in
  // studio-scheduled-messages.ts): sent when their time comes through the same
  // send a paired device's takes, as the person's own words.
  const scheduledMessages = createStudioScheduledMessages({
    dataDir,
    storage: createSnapshotStorage(database, 'scheduled_messages'),
    conversations,
    workspaceRecord: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    createHost: () => createConversationHost(),
    resumesFirst: (chat) => usageLimitResumes.restartResumeDue(chat),
    log: log('Scheduled messages'),
  })
  void scheduledMessages.start()
  // A person's Stop on a session holds back what waits in its chat.
  const holdQueueOf = (sessionId: string) => {
    const listed = conversations.listSessions()
    const session = listed.ok ? listed.sessions.find((entry) => entry.sessionId === sessionId) : undefined
    if (session) scheduledMessages.holdBack(session)
  }

  // An answer that a person gave an agent on a card of its chat reaches it as
  // the person's next message, held until its turn ends, as a paired machine's
  // queued message is, and is taken back when a call of the agent's reads it first.
  const agentAnswers = {
    deliver: (
      chat: { workspaceId: string; agentId: string },
      text: string,
      source: string,
      byPerson = true,
      shown?: string,
    ) => {
      const held = scheduledMessages.hold(chat, shown ?? text, source, undefined, byPerson, undefined, text)
      return held.ok ? { ok: true as const, id: held.id } : { ok: false as const, reason: held.reason }
    },
    withdraw: (id: string, text: string) => {
      // Only a message that still waits and holds this answer alone: one joined with other words keeps them.
      const waiting = scheduledMessages.state().messages.find((message) => message.id === id)
      if (waiting?.queued && waiting.text === trimMessageText(text)) scheduledMessages.update({ kind: 'delete', id })
    },
  }

  // The surfaces that chats' agents draw in their chats (`surface.show`,
  // `surface.ask`): kept here beside the chats, so every client draws the same
  // one. A press reaches the agent as the person's next message, held until
  // its turn ends, as a paired machine's queued message is.
  const agentSurfaces = createAgentSurfaces({
    database,
    mask: secretMask,
    ...agentAnswers,
    deliver: (chat, text, source, shown) => agentAnswers.deliver(chat, text, source, true, shown),
    turnRunning: ({ workspaceId, agentId }) => {
      const listed = conversations.listSessions({ workspaceId, agentId })
      return (listed.ok ? listed.sessions : []).some((session) => conversationTurnOpen(session))
    },
    log: log('Agent surfaces'),
  })
  conversations.onEvent((event) => {
    if (event.type === 'turn_completed' || event.type === 'turn_failed' || event.type === 'session_closed')
      agentSurfaces.turnEnded({ workspaceId: event.workspaceId, agentId: event.agentId })
  })

  // What chats' agents save under a name for the person (`artifact.save`): kept
  // here beside the chats, and deleted with them.
  const artifacts = createArtifacts({ database, mask: secretMask, log: log('Artifacts') })
  const stopSweepingArtifacts = workspaceRegistry.subscribe(artifacts.sweeper(() => workspaceRegistry.getTombstones()))

  // The person's projects, and the one chat of each. The long-lived agents'
  // computer keeps none: its chats are theirs.
  const projects = residentsComputer
    ? null
    : createProjects({
        root: join(dataDir, PROJECTS_DIRNAME),
        chats: {
          record: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
          records: () => workspaceRegistry.getRecords(),
          deleted: (workspaceId) => isWorkspaceTombstoned(workspaceRegistry.getTombstones(), workspaceId),
          sessions: (workspaceId) => {
            const listed = conversations.listSessions({ workspaceId })
            return listed.ok ? listed.sessions : []
          },
          rename: (workspaceId, name) => void conversationLifecycle.rename(workspaceId, name, 'system'),
          delete: (workspaceId) => deleteChatWithItsAgents(workspaceId),
        },
        elsewhere: {
          sessions: (chatId) => threadsElsewhere?.sessions(chatId) ?? [],
          remove: async (chatId, threads) => threadsElsewhere?.remove(chatId, threads),
        },
        routines: studioProjectRoutineChats({
          conversations,
          messageWaiting: messageWaitingIn,
          createHost: (hostOptions) => createConversationHost(hostOptions),
        }),
        log: log('Projects', { level: 'warning' }),
      })
  if (projects)
    threadsElsewhere = createElsewhereThreads({
      list: projects.elsewhere,
      ownEnvironmentId: () => ownEnvironmentId,
      projectName: projects.nameOfChat,
      keepAnswer: keepSubagentAnswer,
      reportFailed: (chat, message) => agentTerminals?.launchNotices.subagentFailed(chat, message),
      sentOn: (chat) => agentTerminals?.launchNotices.withdraw(chat),
      log: log('Threads on other machines', { level: 'warning' }),
    })
  threadsElsewhere?.onEvent((event) => {
    agentTerminals?.launchNotices.onConversationEvent(event)
    projects?.chatMoved(event.workspaceId)
  })
  threadsElsewhere?.lifecycle.onStopped((chat) => agentTerminals?.launchNotices.subagentStopped(chat))
  // Where one opens: a thread elsewhere by its own address, and one here under the agent that started it.
  const threadAddress = ({ workspaceId, agentId }: { workspaceId: string; agentId: string }) => {
    const place = threadsElsewhere?.placeOf({ workspaceId, agentId })
    if (place) return { environmentId: place.environmentId, chatId: place.chatId, under: [] }
    const over = workspaceRegistry.getRecord(workspaceId)?.agents[agentId]?.subagentOf?.agentId
    return { environmentId: ownEnvironmentId, chatId: workspaceId, under: over ? [over] : [] }
  }
  const projectsAgent = projects
    ? createProjectAgent({
        projects,
        agentsOf: everySubagentHere.agentsOf,
        statusOf: (chat) =>
          subagentLiveStatusOf(
            everySubagentHere.agentsOf(chat.workspaceId)?.[chat.agentId],
            everySubagentHere.session(chat),
          ),
        placeOf: (chat) => threadsElsewhere?.placeOf(chat) ?? null,
        pullRequestsOf: (chat) =>
          everySubagentHere.worksElsewhere(chat)
            ? (threadsElsewhere?.pullRequestsOf(chat) ?? [])
            : pullRequests.record.forConversation(chat),
        artifactsOf: async (chat) =>
          everySubagentHere.worksElsewhere(chat) ? (threadsElsewhere?.artifactsOf(chat) ?? []) : artifacts.list(chat),
        threadLink: ({ workspaceId, agentId }) => {
          const { under, ...address } = threadAddress({ workspaceId, agentId })
          return chatLinkFor(address, agentId, under)
        },
        artifactLink: (chat, artifactId) =>
          artifactLinkFor({ ...threadAddress(chat), agentId: chat.agentId, artifactId }),
      })
    : null
  if (projectsAgent) projectAgent = projectsAgent
  const stopFollowingProjectChats = projects
    ? [
        workspaceRegistry.subscribe(() => projects.chatsChanged()),
        conversations.onEvent((event) => projects.chatMoved(event.workspaceId)),
        // A timer stands still while the computer sleeps; waking reads the clock again.
        powerActivity.onResume(() => projects.routines.wokeUp()),
      ]
    : []

  // The passwords and keys that chats' agents ask the person for
  // (`secret.ask`), kept here with the chats. A settled or deleted chat's
  // values are forgotten with it.
  const agentSecrets = createAgentSecrets({
    ...agentAnswers,
    // The person answered a card and wrote nothing, so what their Stop held back stays held.
    deliver: (chat, text, source) => agentAnswers.deliver(chat, text, source, false),
    storage: createSnapshotStorage(database, 'agent_secrets'),
    runDir: join(dataDir, 'run'),
    cipher: platform.secrets,
    mask: secretMask,
    chatState: ({ workspaceId, agentId }) => {
      if (isWorkspaceTombstoned(workspaceRegistry.getTombstones(), workspaceId)) return 'gone'
      const record = workspaceRegistry.getRecord(workspaceId)
      // A registry with no records at all may simply not have loaded.
      if (!record) return workspaceRegistry.getRecords().length > 0 ? 'gone' : null
      if (!record.agents[agentId]) return 'gone'
      return record.settledAt ? 'rest' : 'open'
    },
    waitingChanged: (chat) => conversationRuntime.personAwaitedChanged(chat),
    log: log('Agent secrets', { level: 'warning' }),
  })
  secretAwaitedSince = agentSecrets.waitingSince
  // Once the kept asks are read: a sub-agent that waits on one was not cut off
  // by the last quit, and a chat that waits on one needs its session for every
  // list to say so. No agent's process starts until the chat's next turn.
  const coreStartedAt = Date.now()
  const chatsAwaitingSecrets = agentSecrets.waitingChats()
  // The sub-agents that the last quit cut off are ended first, so that they
  // take no place from the ones that wait for their turn (subagent-start.ts).
  const subagentsReconciled = chatsAwaitingSecrets.then(
    () => subagents.reconcile(coreStartedAt),
    () => subagents.reconcile(coreStartedAt),
  )
  void chatsAwaitingSecrets.then(async (chats) => {
    await subagentsReconciled
    await openTurnsClosed
    const host = createConversationHost()
    for (const chat of chats) {
      const key = host.resolveKey(chat.workspaceId, chat.agentId)
      // not-copy: this only goes to the log, which no window shows.
      if (key) await host.resume?.(key).catch(() => console.warn('[secrets] A chat that waits could not be resumed.'))
    }
  })
  const stopSweepingSecrets = workspaceRegistry.subscribe(() => agentSecrets.sweep())

  // The first messages of chats a launch made that the last stop cut off,
  // sent now through each chat's ordinary send under the id they were meant
  // to go under: one that went before the stop is answered from the chat's
  // receipt and runs no second turn.
  void recoverFirstMessages({
    store: firstMessages,
    findChat: (launchCommandId) => {
      for (const record of workspaceRegistry.getRecords())
        for (const [agentId, agent] of Object.entries(record.agents ?? {}))
          if (agent?.launchCommandId === launchCommandId) return { workspaceId: record.id, agentId }
      return null
    },
    send: async (chat, commandId, message) => {
      // One nobody typed meets the extensions' prompt hooks again, as sent
      // again; a person's own words never do.
      const hookAs = recoveryHookAs(message)
      const host = createConversationHost({
        ...(message.subagentTask ? { origin: SUBAGENT_TASK_ORIGIN } : {}),
        ...(hookAs ? { hookAs } : {}),
      })
      const key = host.resolveKey(chat.workspaceId, chat.agentId)
      if (!key) return { ok: false, message: copy.server.core.studioCore.theChatIsNoLonger }
      // Its pictures go from where they were kept, as a held message's do.
      const images = (message.images ?? []).map((image) => ({
        path: firstMessages.imagePath(commandId, image),
        name: image.name ?? image.file,
        mediaType: image.mediaType,
        bytes: image.byteLength,
      }))
      const sent = await host.command(
        key,
        FIRST_MESSAGE_CLIENT_ID,
        commandId,
        {
          kind: 'send',
          message: message.message,
          ...(message.skills?.length ? { skills: message.skills } : {}),
          ...(message.mode ? { mode: message.mode } : {}),
        },
        undefined,
        {
          ...(images.length ? { carried: { images, files: [] } } : {}),
          ...(message.limit ? { limit: message.limit } : {}),
        },
      )
      return sent.ok
        ? { ok: true }
        : {
            ok: false,
            message: sent.message ?? copy.server.core.studioCore.theChatDidNotTake,
            ...(sent.code ? { code: sent.code } : {}),
          }
    },
    answered: async (chat, commandId) => {
      const host = createConversationHost()
      const key = host.resolveKey(chat.workspaceId, chat.agentId)
      return key ? host.sentBefore(key, FIRST_MESSAGE_CLIENT_ID, commandId) : true
    },
    warn: log('New chats', { level: 'warning' }),
  }).catch(() => undefined)
  const stopFollowingScheduledMessages = [
    powerActivity.onResume(() => scheduledMessages.wake()),
    powerActivity.onScreenLockChange((locked) => {
      if (!locked) scheduledMessages.wake()
    }),
    // A deleted chat's scheduled messages go with it.
    workspaceRegistry.subscribe(() => scheduledMessages.prune()),
  ]

  // The modules beside this core, once a kernel has loaded them: what an
  // extension's schedule is held to, and whether its extension is here.
  // Null on a server with no kernel (standalone, WSL, SSH).
  let moduleKernel: {
    permissions(moduleId: string): readonly string[] | undefined
    loaded(): readonly string[]
  } | null = null

  // What this machine has and lacks for its background work
  // (environment-readiness.ts): what holds a schedule or a watch, and what
  // `environment.readiness` answers.
  const readiness = createEnvironmentReadiness({
    machine: readHostName,
    clis: () => {
      const known = knownCliAvailability({ cliRuntimes: agentLaunchSettings.get().cliRuntimes })
      return listPluginRegistryEntries().map((entry) => ({
        id: entry.id,
        name: entry.displayName || entry.id,
        installed: known[entry.id] ? known[entry.id]!.installed === true : null,
      }))
    },
    mcpServers: () => agentLaunchSettings.get().mcp?.servers,
    skillKnown: (skillId) => findBuiltinSkill(skillId) !== null,
    extensions: () => moduleKernel?.loaded() ?? null,
    gh: readGhHere,
    schedules: () => scheduledAgents.service.list(),
    watches: () =>
      pullRequests.record.watches().flatMap((watched) => {
        const entry = pullRequests.record
          .forConversation(watched.conversation)
          .find((candidate) => candidate.url === watched.url)
        return entry
          ? [
              {
                url: watched.url,
                title: entry.title || `#${entry.number}`,
                ...(entry.watch?.waiting ? { waiting: entry.watch.waiting } : {}),
              },
            ]
          : []
      }),
  })

  // Scheduled agents (studio-scheduled-agents.ts): this server's schedules,
  // run in its chats from its worktree pool, whatever kind of server it is.
  const scheduledAgents = createStudioScheduledAgents({
    platform,
    database,
    conversations,
    // A schedule's run is the person's own, on the schedule they keep.
    // Its prompt is not typed now, so the extensions' prompt hooks check it.
    launch: (request) =>
      conversationLaunchService.launch({
        ...request,
        startedBy: { kind: 'person' },
        promptHookAs: { inputKind: 'launch', from: 'studio' },
      }),
    createConversationHost: () => createConversationHost(),
    workspaceRecords: () => workspaceRegistry.getRecords(),
    gitHost: (hostId) => (hostId ? hosts.get(hostId) : null),
    // Run now goes past a sign-in this machine only believes is missing: the
    // CLI then says for itself whether it is signed in.
    waitingFor: (agent, context) => readiness.scheduleWaitingFor(agent, { signIn: !context?.asked }),
  })
  if ((options.scheduledAgentsSwitch ?? 'core') === 'core') void scheduledAgents.start()

  // A chat is titled here, from its own events, rather than by a window: the
  // chats that most need a title are the ones a phone or a paired machine
  // started while no window was watching (chat-titler.ts). The heuristic
  // lands at once; a model-written title replaces it when the person has them
  // on, on the setting each window pushes to this process (absent, the
  // window's own default: on, with the engine left to the CLIs installed).
  const textGenerationSettings = createTextGenerationSettingsStore({
    resolveUserDataDir: () => platform.paths.dataDir(),
    logDiagnostic: logDiagnostic('agents'),
  })
  const chatTitler = createChatTitler({
    onEvent: (listener) => conversations.onEvent(listener),
    getWorkspace: (workspaceId) => workspaceRegistry.getRecord(workspaceId),
    rename: (workspaceId, name) => workspaceSyncService.renameWorkspace(workspaceId, name, true, 'system').ok,
    settings: () => textGenerationSettings.get(),
    candidateClis: () => listPluginRegistryEntries().map((entry) => entry.id),
    // The availability this process already holds, never a fresh probe: a
    // CLI it has not looked at yet is kept, and the generator itself answers
    // for one that turns out to be missing. One that the managed policy
    // refuses counts as missing, so that an allowed one is used.
    installed: (cli) =>
      agentPolicyRefusal(cli)
        ? false
        : knownCliAvailability({ cliRuntimes: agentLaunchSettings.get().cliRuntimes })[cli]?.installed,
    cliRuntimes: () => agentLaunchSettings.get().cliRuntimes,
    generate: (request) => generateChatTitle(request),
    // The chat's first message is in the transcript of its oldest thread.
    firstPrompt: async (workspaceId) => {
      const workspaceRoot = workspaceRegistry.getRecord(workspaceId)?.folderPath
      if (!workspaceRoot) return null
      const listed = await conversations.listThreads({ workspaceId, workspaceRoot })
      if (!listed.ok) return null
      for (const thread of [...listed.threads].sort((a, b) => a.createdAt - b.createdAt)) {
        const events = await conversations
          .readPeekTranscript({ workspaceRoot, workspaceId, agentId: thread.agentId })
          .catch(() => [])
        for (const event of events) {
          const prompt = promptOf(event)
          if (prompt) return prompt
        }
      }
      return null
    },
    log: log('Chat title not generated', { source: 'agents' }),
  })

  // The person's settings (shared/person-settings.ts). A desktop hands them to
  // each server that it owns, when it connects and on every change: its WSL
  // distributions here, its SSH machines and chat containers from the
  // desktop's server process, which holds those connections
  // (`personSettingsPush.follow`). Any other server takes them as its own.
  const personSettingsPush: PersonSettingsPush | null =
    options.role === 'desktop'
      ? createPersonSettingsPush({
          settingsFor: (route) =>
            personSettingsFor(
              {
                launch: agentLaunchSettings.get(),
                textGeneration: textGenerationSettings.get(),
                settledChats: settledChatsSettings.known() ? settledChatsSettings.get() : null,
                usageLimitAutoResume: usageLimitResumes.state().autoResume,
                agentSetup: machineAgentSetup(),
              },
              route,
            ),
          onChanged: (listener) => {
            const stops = [
              agentLaunchSettings.subscribe(() => listener()),
              textGenerationSettings.subscribe(listener),
              settledChatsSettings.subscribe(listener),
              usageLimitResumes.onChanged(() => listener()),
              onMachineAgentSetupNoted(() => listener()),
            ]
            return () => {
              for (const stop of stops) stop()
            }
          },
          ready: usageLimitResumesRead,
          autoResume: {
            get: () => usageLimitResumes.state().autoResume,
            turnOn: () => void usageLimitResumes.update({ kind: 'auto', enabled: true }),
          },
          log: log('Settings on other machines', { source: 'agents' }),
        })
      : null
  // Which of each owned server's chats this desktop's windows have in front,
  // for the rest sweep there (shown-chats-push.ts).
  const shownChatsPush: ShownChatsPush | null =
    options.role === 'desktop'
      ? createShownChatsPush({
          desktop: ownEnvironmentId,
          shownFor: (route) => [
            ...(shownChatIdsByRoute(workspaceRegistry.getState()).get(canonicalRoute(route)) ?? []),
          ],
          onChanged: (listener) => workspaceRegistry.subscribe(listener),
          log: log('Rest sweep'),
        })
      : null
  /** A server that this desktop owns has connected: it is handed what it needs from the desktop. */
  const followOwnedServer =
    personSettingsPush && shownChatsPush
      ? (route: string, owner: StudioClient) => {
          personSettingsPush.follow(route, owner)
          shownChatsPush.follow(route, owner)
        }
      : null
  if (followOwnedServer && wslServers)
    wslServers.onConnected((connection) =>
      followOwnedServer(formatEnvironmentRoute({ kind: 'wsl', distro: connection.distro }), connection.owner),
    )
  const personSettings: PersonSettingsReceiver | null =
    options.role === 'desktop'
      ? null
      : createPersonSettingsReceiver({
          launchSettings: agentLaunchSettings,
          textGeneration: textGenerationSettings,
          settledChats: settledChatsSettings,
          usageLimitResumes: {
            ready: usageLimitResumesRead,
            setAuto: (enabled) => void usageLimitResumes.update({ kind: 'auto', enabled }, { handed: true }),
          },
        })

  /** The modules a kernel loaded beside this core: an extension's schedules are held to them. */
  function attachModules(kernel: NonNullable<typeof moduleKernel>): void {
    moduleKernel = kernel
    scheduledAgents.setModulePermissions((moduleId) => kernel.permissions(moduleId))
    scheduledAgents.service.notifyChanged()
  }

  /**
   * The core's own end, for a process that owns nothing else: the registry
   * flushed around the chats' end, the machines' helpers told to stop, the
   * data directory let go. The desktop's server stops with legs of its own
   * (desktop/desktop-server.ts), interleaved with its modules' and its gateway's.
   *
   * The lock is let go last, once the chats' shutdown has closed every
   * transcript, so a process that takes the directory next never finds a log
   * still being written. A stop cut short leaves the lock to be found
   * abandoned instead.
   */
  async function shutdown(): Promise<void> {
    shuttingDown = true
    const legs: Array<() => unknown> = [
      // First, while every chat still works: what the stop cuts short is
      // written down, to be sent on once the server is back.
      () => usageLimitResumes.recordRestart(),
      () => stopStudioEvents(),
      () => workspaceSyncService.flush(),
      () => pullRequests.flush(),
      () => localServers.flush(),
      () => conversationRuntime.flushTranscripts(),
      () => settlement.dispose(),
      () => personSettingsPush?.dispose(),
      () => shownChatsPush?.dispose(),
      // Both of Studio's own sends stop before the chats do, listeners first,
      // so none comes due on the way out and starts an agent the quit then has
      // to stop (or, stopped already, would be recorded as sent).
      () => {
        for (const stop of stopFollowingResumes.splice(0)) stop()
        return usageLimitResumes.dispose()
      },
      () => {
        for (const stop of stopFollowingScheduledMessages.splice(0)) stop()
        return scheduledMessages.dispose()
      },
      () => projects?.routines.close(),
      // What a thread elsewhere does from here on is heard when this server is back.
      () => threadsElsewhere?.close(),
      () => scheduledAgents.stop(),
      () => {
        for (const stop of stopFollowingAutoCompact.splice(0)) stop()
        autoCompact.dispose()
      },
      // An install the quit cuts short is not recorded, so its worktree
      // installs again at its next lease.
      () => worktrees.installer.shutdown({ waitMs: WORKTREE_QUIT_WAIT_MS }),
      () => chatTitler.dispose(),
      () => agents.stop(),
      // A child's notices are kept for the next run, the reporter stops
      // hearing frames, and every pty ends with its painted screen kept.
      () => agentTerminals?.launchNotices.freeze(),
      () => agentTerminals?.stopAgentState(),
      () => agentTerminals?.shutdown(),
      // What the command lists learned is written before the process goes.
      () => commandLists?.dispose(),
      () => conversationOwner.shutdown(),
      // After the agents, which use it: Chrome writes its cookies as it closes.
      () => residentsComputer?.dispose(),
      // A lease or return in flight finishes its write, and each pool's
      // container lock is given up so another Studio can take it over.
      () => {
        worktrees.stopSweeps()
        return worktrees.pool.shutdown({ waitMs: WORKTREE_QUIT_WAIT_MS })
      },
      () => {
        for (const stop of stopFollowingWatchedChats.splice(0)) stop()
        pullRequests.dispose()
        stopSweepingSecrets()
        agentSecrets.dispose()
        stopSweepingArtifacts()
      },
      () => {
        for (const stop of stopFollowingProjectChats.splice(0)) stop()
        return projects?.dispose()
      },
      // The servers the Studio itself started stop with it: nothing would be
      // left to stop them from.
      () => {
        stopPruningLocalServers()
        return localServers.dispose()
      },
      () => workspaceSyncService.flush(),
      () => hosts.dispose(),
    ]
    for (const leg of legs) {
      try {
        await leg()
      } catch {
        // Best effort, leg by leg: the process is leaving either way.
      }
    }
    // Last, once every store has written: its close checkpoints the WAL.
    stopKeepingApprovals()
    freeSpace.stop()
    searchFill.stop()
    await database.close().catch(() => undefined)
    dataDirLock?.release()
  }

  return {
    /**
     * Hear each agent this core is about to launch (a chat's session, a
     * terminal agent), before it starts. Returns the unsubscriber.
     */
    onAgentLaunch(listener: () => void): () => void {
      agentLaunchListeners.add(listener)
      return () => void agentLaunchListeners.delete(listener)
    },
    /** The one-time import of the person's existing agent setup (`agentSync.importOffer`, `agentSync.import`). */
    agentSetupImport,
    /** Extensions' agent hooks, bound to the workers by whoever holds them. */
    extensionHooks,
    /** Studio's events, as extensions hear them; bound to the workers by whoever holds them. */
    extensionEvents,
    /** The terminals extensions' workers reach (`getTerminalService`). */
    extensionTerminals,
    hookInvokers,
    chatInvoker,
    /** Who started an agent here, as its record keeps it. */
    agentStarterOf,
    /** The long-lived agents' chats and browser; null anywhere but in their container. */
    residentsComputer,
    /** Other environments' Studios, as this desktop's callers reach a chat one holds; null where it reaches none. */
    environmentClients,
    /**
     * The SSH machines and WSL distributions this desktop knows: the ones
     * saved or answered. Where their schedules are.
     */
    machineRoutes: () => new Set(knownMachineRoutes(dataDir)),
    platform,
    role: options.role,
    /** Null only in a desktop that could not take the directory and carried on, as builds before the lock did. */
    dataDirLock,
    /** The data folder's database (`server/db/`): the stores that moved out of files keep their records in it. */
    database,
    agentLaunchSettings,
    mcpServerForm: createMcpServerForm({ settings: agentLaunchSettings, values: mcpServerValues }),
    // The agents that the person added on this machine, changed by the owner's clients alone.
    customAgents: createCustomAgentService({
      chats: conversationRuntime,
      registry: createAgentRegistry({ dataDir, readFile: options.readPublicFile }),
      installer: createAgentInstaller({ dataDir }),
    }),
    hosts,
    workspaceRegistry,
    workspaceSyncService,
    /**
     * The chats this Studio holds, as `workspaces.list` and the gateway's
     * `workspace.list` answer them: from its own records, in every mode.
     */
    workspaceList: createStudioWorkspaceList({
      snapshot: () => workspaceSyncService.getSnapshot(),
      readRepositoryIdentity: (folderPath) => readRepositoryIdentity(folderPath),
      projectUsage: () => agentLaunchSettings.get().projectUsage,
      projectOfChat: (workspaceId) => projects?.idOfChat(workspaceId) ?? null,
    }),
    /**
     * A project's checkout and what a chat in it can use, as
     * `workspaces.checkout` / `workspaces.extensions` and the gateway's
     * `workspace.checkout` / `workspace.extensions` answer them: read where
     * the folder is, in every mode.
     */
    workspaceReads: createStudioWorkspaceReads({
      snapshot: () => workspaceSyncService.getSnapshot(),
      readExtensions: createWorkspaceExtensionsReader({
        listWorkspaceSkills: (input) => agents.skills.workspaceSkills.listWorkspaceSkills(input),
        agentCapabilities: (input) => agents.skills.agentCapabilities.resolve(input),
        listSources: () => agents.skills.skills.listSources(),
      }),
    }),
    /**
     * The agent CLIs this Studio runs, as `cliRuntimes.list` and the gateway's
     * `cli.runtime.list` answer them: its plugins, with what its own model
     * picker offers for each, in every mode.
     */
    cliRuntimes: studioCliRuntimes,
    conversations,
    conversationOwner,
    subagents,
    /** What a finished sign-in does for the sub-agents that waited for it (subagent-sign-in.ts). */
    subagentSignIns,
    subagentSignInOffered,
    /** Windows: the WSL servers chats may run on, for Settings' status; null elsewhere. */
    wslServers,
    approvalRules,
    conversationModelCatalog,
    conversationLaunchService,
    conversationImport,
    /** Chats that go on on another machine, and those that come from one. */
    chatTransfers,
    resolveAgentPermissionPreset,
    createConversationHost,
    /** The change counts on the list of chats, which are read behind it (listed-change-counts.ts). */
    listedChangeCounts,
    /** This machine's own kind and colour, as a paired device draws it. */
    selfMachine: () => tailnetSelfMachine(machineContext()),
    conversationLifecycle,
    conversationMove,
    selfCompact,
    fileViews,
    /** What each chat's editor shows (editor-state.ts). */
    editorStates,
    /** The surfaces that chats' agents draw in their chats (agent-surfaces.ts). */
    agentSurfaces,
    /** What chats' agents saved under a name (artifacts.ts). */
    artifacts,
    /** The person's projects (projects.ts); null in the long-lived agents' container. */
    projects,
    /** A project's threads that are chats on other machines (elsewhere-threads.ts); null where there are no projects. */
    threadsElsewhere,
    /** All of a chat's sub-agents, wherever they run (every-subagent.ts). */
    everySubagent: everySubagentHere,
    /** Settles once the sub-agents that the last quit cut off are written down as ended. */
    subagentsReconciled,
    isShuttingDown: () => shuttingDown,
    /** What a project's agent is told and remembers (project-agent.ts); null where there are no projects. */
    projectsAgent,
    /** The secrets that chats' agents ask the person for (agent-secrets.ts). */
    agentSecrets,
    /** The Settled chats settings, as the windows push them; the rest sweep reads them. */
    settledChatsSettings,
    /** The rest sweep, for the module run states the windows push. */
    settlement,
    pullRequests,
    localServers,
    processes,
    usageLimitResumes,
    /** Settles once the resumes and their switch are read from the disk. */
    usageLimitResumesRead,
    refreshUsageLimits,
    /** The compactions set for idle chats, which a server is kept up for (background-work.ts). */
    autoCompact,
    scheduledMessages,
    holdQueueOf,
    /** This server's scheduled agents (studio-scheduled-agents.ts). */
    scheduledAgents,
    /** What this machine has and lacks for its background work (`environment.readiness`). */
    readiness,
    attachModules,
    /** The worktree pool, its installs and tools, the chat-folder guard (studio-worktree-pool.ts). */
    worktrees,
    /** The terminals and their agents (studio-agent-terminals.ts); null where no pty can start. */
    agentTerminals,
    /** The model-written chat titles setting, as the windows push it. */
    textGenerationSettings,
    /** Names the chats that run here, and names one again when asked. */
    chatTitler,
    /**
     * A desktop's push of the person's settings to the servers that it owns
     * (person-settings-push.ts); null on any other server.
     */
    personSettingsPush,
    followOwnedServer,
    /** Where a desktop's push of the person's settings is taken; null on a desktop. */
    personSettings,
    /** The agent CLIs (detection, installs, the version check) and their setup (studio-agent-services.ts). */
    agents,
    /** The marketplace, the CLI catalogue, the scaffold and the feeds; null where this Studio serves none. */
    extensions,
    /** The agent CLIs' catalogue, which a Studio without extensions has too. */
    cliCatalogue: extensions ?? createStudioCliCatalogue(),
    /** The composer's `/` lists, which a window's IPC and a paired desktop's reads share. */
    conversationCommands,
    shutdown,
  }
}

/** `gh` on this machine: its command, and whether it holds a sign-in (`gh auth token`). */
async function readGhHere(): Promise<{ installed: boolean | null; signedIn: boolean | null }> {
  const asked = await sharedGhRunner()
    .run(['auth', 'token'], { timeoutMs: 10_000 })
    .catch(() => null)
  if (!asked) return { installed: null, signedIn: null }
  if (!asked.found) return { installed: false, signedIn: null }
  if (asked.timedOut) return { installed: true, signedIn: null }
  return { installed: true, signedIn: asked.code === 0 && asked.stdout.trim().length > 0 }
}

/** This machine's host name, or empty when the OS will not say. */
function readHostName(): string {
  try {
    return hostname().trim()
  } catch {
    return ''
  }
}
