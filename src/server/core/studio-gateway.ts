import { conversationWorkingRoot, isSubagentRecord } from '../../shared/agent-state'
import type { McpToolRegistration } from '../../shared/modules/mcp-tools'
import type { AgentStarter } from '../../shared/agent-state'
import type { AgentFailure } from '../../../packages/conversation-protocol/src/failure'
import {
  readConversationMessageOrigin,
  type ConversationEvent,
  type ConversationEventType,
} from '../../shared/conversation-runtime'
import { createAutomationService } from '../../main/automation/automation-service'
import { createConversationTools, type ConversationToolsDeps } from '../../main/automation/conversation-tools'
import {
  chatRefOf,
  createConversationChatTools,
  type ConversationChatControl,
  type FoundChat,
} from '../../main/automation/conversation-chat-tools'
import {
  createSubagentTools,
  SUBAGENT_MAX_RUNNING,
  SUBAGENT_MAX_RUNNING_IN_PROJECT,
} from '../../main/automation/subagent-tools'
import { createSubagentStarter } from '../../main/subagent-start'
import { expandQuotesForAgent } from '../../shared/chat-quotes'
import { isAgentsMessage } from '../../shared/agent-message-heading'
import { withoutRewound } from '../../main/conversation-history'
import { createProjectTools } from '../projects/project-tools'
import { createProjectRoutineTools } from '../projects/project-routines'
import { LAUNCH_NOTICE_ORIGIN } from '../../main/agent-launch-notices'
import { SUBAGENT_TASK_ORIGIN } from '../../main/conversation-launch-service'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createConversationPullRequestTools } from '../../main/automation/conversation-pull-request-tools'
import { listPluginRegistryEntries } from '../../main/plugin-registry-instance'
import { readDiscoveredCliModelCatalogs } from '../../main/model-discovery/service'
import type { DiscoveredCliModelCatalog } from '../../shared/cli-model-catalog'
import { sharedGhRunner } from '../../main/github/gh'
import { createGhHostTokenResolver } from '../../main/github/host-token'
import {
  createConversationListChangeFilter,
  latestTurnEnd,
  movesWorkspaceList,
} from '../../main/automation/conversation-lifecycle'
import { gatewayCallerStarter, launchPermissionCeiling } from '../../main/automation/launch-permission-cap'
import { detectAgentCliAvailability } from '../../main/cli-availability'
import type { AgentCliAvailabilityMap } from '../../shared/workspace'
import { tailnetDeviceGrant } from '../../main/automation/tailnet/tailnet-studio-endpoint'
import { activeInvoker, ownerInvoker, type ExtensionInvoker } from '../../main/module-host/extension-invocation'
import { bindDevToolsToCaller } from '../../main/automation/extension-dev-tools'
import { extensionHookRefusal } from '../extensions/hooks/extension-hooks'
import { studioGrantPrincipal, studioPrincipal } from '../../../packages/studio-protocol/src/permissions'
import { createStudioGatewayTools } from '../../main/automation/studio-gateway-tools'
import { writeDiagnosticLog } from '../../main/diagnostics-service'
import { log } from './diagnostic-log'
import { toolSuccess, toolError } from '../../shared/modules/mcp-tools'
import type {
  StudioContainerChat,
  StudioConversationCreate,
  StudioListChange,
  StudioToolReach,
} from '../../../packages/studio-protocol/src/public'
import { createClientToolRegistry, type ClientToolRegistry } from '../tools/client-tool-registry'
import { createClientToolGateway, type ExpectedShellToolsets } from '../tools/client-tool-gateway'
import { cancelClientCallsAtTurnEnd } from '../tools/client-tool-turns'
import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import { createClientToolsetStore, type ConversationRef } from '../tools/client-toolset-store'
import { createPullRequestTools } from '../pull-requests/pull-request-tools'
import { studioPullRequestCreationDeps } from '../pull-requests/pull-request-creation'
import { createLocalServerTools } from '../local-servers/local-server-tools'
import { createFileViewTools } from '../file-views/file-view-tools'
import { createEditorShowTools } from '../../main/automation/editor-tools'
import { createEditorShowBackends } from '../../main/editor-reveal/editor-tool-backends'
import { KEY_TOOLSET } from '../residents/key-tools'
import { createAgentSecretTools, forFilesOnly } from '../agent-secrets/agent-secret-tools'
import { createArtifactTools } from '../artifacts/artifact-tools'
import { createAgentSurfaceTools } from '../agent-surfaces/agent-surface-tools'
import { createWorkspaceTools, type ContainerChatListing } from '../workspaces/workspace-tools'
import { createWorkspaceWithHooks } from '../extensions/hooks/workspace-hooks'
import { createCliRuntimeTools } from './cli-runtime-tools'
import { createContainerTools } from './container-tools'
import { createMachineTools, noOtherMachines } from './machine-tools'
import { createPairedDesktopClients, withPairedDesktops } from './paired-desktop-clients'
import type { EnvironmentClients } from '../../shared/environment-clients'
import type { EnvironmentEntry } from '../../shared/environments'
import type { ChatContainerEntry, ContainerPlaceView } from '../../shared/containers'
import { chatLinkFor } from '../../../packages/studio-protocol/src/chat-link'
import { readForkOf, readRepositoryIdentity } from '../../main/repository-identity'
import { machineNamed, nameOfMachine } from '../projects/elsewhere-machine-named'
import { projectThreadElsewhereInstruction } from '../projects/project-agent'
import {
  formatChatAddress,
  isChatAddress,
  parseEnvironmentRoute,
} from '../../../packages/studio-protocol/src/environment'
import type { StudioCore } from './studio-core'
import { studioBridgeScriptPath } from '../platform/studio-paths'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import type { StudioWorkspace } from '../../../packages/studio-protocol/src/workspaces'
import { readStudioEnvironmentId } from '../environment/environment-id'
import { projectFolders, workspaceFolders } from '../files/known-folders'
import { confineToRoots } from '../../main/studio-rpc/studio-file-confinement'
import {
  chatEnvironments,
  environmentCommand,
  environmentImageUploads,
  environmentPage,
  refusalOf,
  refusalThere,
} from './environment-chat-calls'
import type { ContainerChatOutcome, ConversationEnvironments } from '../../main/automation/conversation-tools'
import type { ChatContainerCreateInput } from '../desktop/chat-container-requests'
import { copy } from '../../shared/copy'
import type { ServerPlace } from './server-place'

// The Studio MCP gateway over a core: the always-on socket agents reach the
// app through, and the opt-in tailnet listener, where paired devices speak the
// Studio protocol. Composed beside the core rather than inside it,
// because the desktop adds tools that act on what only it has (windows,
// terminals, the browser pane); a standalone server serves
// the core's own tools alone.

/** The conversation events that change what a paired device's list says: a start, an end, a phase. */
const CONVERSATION_LIST_EVENTS = new Set<ConversationEventType>([
  'session_started',
  'session_closed',
  'user_message',
  'turn_started',
  'turn_completed',
  'turn_failed',
  'approval_requested',
  'approval_resolved',
])

/**
 * Whether a conversation event changes what a paired device's list says: one
 * of CONVERSATION_LIST_EVENTS, a chat that starts or stops waiting on the
 * person for a secret, or a session telling its agent's new model list, which
 * a device's model picker reads from the list.
 */
export function conversationEventMovesList(event: Pick<ConversationEvent, 'type' | 'payload'>): boolean {
  if (CONVERSATION_LIST_EVENTS.has(event.type)) return true
  if (event.type !== 'session_updated') return false
  if (typeof event.payload?.awaitingPerson === 'boolean') return true
  const capabilities = event.payload?.capabilities
  return typeof capabilities === 'object' && capabilities !== null && 'models' in capabilities
}

// The module host's contribution type, read off the tool set rather than
// imported from the host, whose file also names Electron's IPC types.
type GatewayToolsOptions = Parameters<typeof createStudioGatewayTools>[0]

export type StudioGatewayOptions = Pick<
  Parameters<typeof createAutomationService>[0],
  'onTailnetEvent' | 'onMeshEvent' | 'hasWindow' | 'tailnetBindAddress'
> & {
  /**
   * The gateway's app tools, given the core's own: the desktop places them
   * among its window and terminal tools, a server serves them as they are. The
   * order is the order agents list them in.
   */
  appTools?: (coreTools: McpToolRegistration[]) => McpToolRegistration[]
  /** Module-contributed tools, from the host kernel; empty until modules load. */
  resolveModuleTools?: GatewayToolsOptions['resolveModuleTools']
  /** Live enablement of a contributing module; resolved per call, never captured. */
  isModuleEnabled?: (moduleId: string) => boolean
  /**
   * The shell's toolsets this server lists from an agent's first `tools/list`
   * (the desktop's own, such as `browser`). A list that arrives before the
   * shell has offered them waits for them, up to five seconds. A server with
   * no shell of its own names none and never waits.
   */
  expectShellToolsets?: ExpectedShellToolsets
  /**
   * The routes this computer reaches an environment by, best first
   * (`formatEnvironmentRoute`), read from the environment registry the shell
   * keeps; none for one it does not know. What a chat's address or link is
   * routed by, for the agents' chat tools. A server with no shell (an SSH
   * machine's, a distribution's) knows only its own environment.
   */
  environmentRoutes?: (environmentId: string) => Promise<readonly string[]>
  /**
   * Every environment this computer knows, this machine first, read from the
   * same registry: what `machine.list` names the other machines by. Absent on
   * a server with no shell, which reaches no other machine.
   */
  environmentList?: () => Promise<EnvironmentEntry[]>
  /**
   * Where this server runs, when it is not the desktop's own: what
   * `machine.list` says this server is, where it lists no other machine.
   */
  place?: () => ServerPlace
  /**
   * This computer's clients of its paired desktops' Studios, in place of the
   * mesh's own (`paired-desktop-clients.ts`). Stood in by tests, which pair
   * with no real desktop.
   */
  pairedDesktopClients?: EnvironmentClients
  /**
   * Remember which agent started a chat through `conversation.create`, so it is
   * told when the chat's turn ends (agent-launch-notices.ts). The desktop in
   * process links; a server out of process cannot type into a terminal agent
   * and leaves it out.
   */
  linkLaunchedAgent?: ConversationToolsDeps['linkLaunchedAgent']
  /** Drop the notice a sub-agent's end would send, its parent having heard from a `wait`. */
  dismissLaunchNotice?: (childSessionId: string, chat?: { workspaceId: string; agentId: string }) => void
  /**
   * A chat's own container (docs/design/container-chats.md), while this
   * desktop makes them: the same requests that a window's and the phone's
   * `conversation.create` make. Absent where it makes none.
   */
  chatContainers?: GatewayChatContainers
}

/** What the agents' tools reach of a desktop's chat containers. */
export type GatewayChatContainers = {
  /** Make a container for a chat and start the chat there (`chat-container-requests.ts`). */
  create(input: ChatContainerCreateInput): Promise<ContainerChatOutcome>
  /** The places where one can be made, asked of the shell quietly (`shell.container.places`). */
  places(): Promise<ContainerPlaceView[]>
  /** A chat container that this desktop made, by its machine id, as main last said; null for any other machine. */
  entryOf(machine: string): ChatContainerEntry | null
  /** Start a chat's container that rests, because its chat is used; answered once its server answers. */
  start(machine: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** The chats in them, as this desktop last read them (`container-chat-rows.ts`). */
  chats(): StudioContainerChat[]
}

/** The tools that the server on the long-lived agents' computer leaves to the person's home desktop (server/residents/chat-tools.ts). */
function leftToTheirDesktop(tool: string): boolean {
  const family = tool.split('.')[0]!
  if (family === 'machine' || family === 'workspace') return true
  return family.split('_')[0] === 'conversation' && tool !== 'conversation.compact'
}

/** The chats in this desktop's containers, each by the address that the conversation tools take. */
function containerChatLister(containers: GatewayChatContainers) {
  return (): ContainerChatListing[] =>
    containers.chats().flatMap((row) => {
      const address = { environmentId: row.environmentId, chatId: row.workspace?.id }
      if (!isChatAddress(address)) return []
      return [
        {
          chat: formatChatAddress(address),
          link: chatLinkFor(address),
          name: row.workspace?.name || null,
          place: row.place,
          stopped: row.stopped,
          agentIds: row.workspace?.agentIds ?? row.conversations.map((thread) => thread.agentId),
        },
      ]
    })
}

/**
 * The chat container a route reaches, when it is one; null for any other.
 * Its chat is reached by an `ssh:` route, as an SSH machine's is.
 */
function chatContainerOfRoute(containers: GatewayChatContainers | undefined, route: string) {
  const parsed = parseEnvironmentRoute(route)
  return containers && parsed?.kind === 'ssh' ? containers.entryOf(parsed.machine) : null
}

/**
 * Ready a route for a call that has to reach the chat's server: a chat's
 * container that rests is started first, as a message from a window starts
 * it (docs/design/container-chats.md).
 */
function wakeRoute(containers: GatewayChatContainers | undefined) {
  return async (route: string): Promise<{ ok: true } | { ok: false; code: string; message: string }> => {
    const entry = chatContainerOfRoute(containers, route)
    if (!containers || !entry?.stopped) return { ok: true }
    const started = await containers.start(entry.machine)
    return started.ok ? started : { ok: false, code: 'unavailable', message: started.message }
  }
}

export type StudioGateway = ReturnType<typeof createStudioGateway>

/** What the client tools registry reads from the RPC that pairs apps, linked once that RPC exists. */
export type ClientToolLinks = {
  /** Which agents a paired app's tools reach. */
  reachOf?: (clientId: string) => StudioToolReach
  /** The client that started a conversation, from its record. */
  startedBy?: (conversation: ConversationRef) => string | null
}

export function createStudioGateway(core: StudioCore, options: StudioGatewayOptions = {}) {
  const { platform, workspaceSyncService, conversations } = core
  // The GitHub CLI's own sign-in for a host, which is what lets a pull request
  // there be read (`pull_request.link`).
  const gitHubHostToken = createGhHostTokenResolver(sharedGhRunner())
  // This computer's clients of the other machines' Studios: the core's own
  // (SSH machines and WSL distributions), and its paired desktops' over the
  // connection that the mesh below already holds to each.
  let automation: ReturnType<typeof createAutomationService> | null = null
  const reachedClients = withPairedDesktops(
    core.environmentClients,
    options.pairedDesktopClients ?? createPairedDesktopClients({ mesh: () => automation?.mesh() ?? null }),
  )
  // Where a chat an agent names lives, by its address: one lookup for every chat tool.
  let ownEnvironmentId: string | null = null
  // An agent in a chat that a paired device or app started here (or that Studio
  // cannot name the starter of) is asked by someone the other desktops never
  // granted, so it is not carried to them.
  const startedByAnother = (context: McpConnectionContext | undefined): boolean => {
    const metadata = context?.metadata
    if (metadata?.kind !== 'studio-agent' || !metadata.agentId) return false
    const starter = core.agentStarterOf({
      agentId: metadata.agentId,
      ...(metadata.workspaceId ? { workspaceId: metadata.workspaceId } : {}),
    })
    return starter?.kind === 'client' || starter?.kind === 'nobody'
  }
  // This Studio's own id, which the links that its tools answer with name.
  const ownId = () => (ownEnvironmentId ??= readStudioEnvironmentId(core.platform.paths.dataDir()))
  /** The agents that a sub-agent runs under, its chat's own first; none for a chat's own agent. */
  const agentsOver = ({ workspaceId, agentId }: { workspaceId: string; agentId: string }): string[] => {
    const agents = core.workspaceRegistry.getRecord(workspaceId)?.agents
    const over: string[] = []
    let parent = agents?.[agentId]?.subagentOf?.agentId
    while (parent && !over.includes(parent)) {
      over.unshift(parent)
      parent = agents?.[parent]?.subagentOf?.agentId
    }
    return over
  }
  const environments = chatEnvironments({
    startedByAnother,
    containers: {
      wake: wakeRoute(options.chatContainers),
      isChatContainer: (route) => chatContainerOfRoute(options.chatContainers, route) !== null,
    },
    clients: reachedClients,
    ownEnvironmentId: ownId,
    routesOf: options.environmentRoutes ?? null,
  })
  const chats = studioChatControl(core, reachedClients, environments, options.chatContainers)
  const projectOf = (chat: ConversationRef) => core.projects?.ofChat(chat) ?? null
  const threadsElsewhere = core.threadsElsewhere
  // What starts a chat's sub-agents, now or when their turn comes. A project's
  // agent hands out all of the project's work, so more of them run, and past
  // that they wait on the record rather than being refused.
  const sendTaskHere = subagentTaskSender(core)
  const sendTask: typeof sendTaskHere = (chat, message, starter) =>
    threadsElsewhere?.has(chat) ? threadsElsewhere.send(chat, message) : sendTaskHere(chat, message, starter)
  const subagentStarter = createSubagentStarter({
    launch: (request) => core.conversationLaunchService.launch(request),
    agentsOf: core.everySubagent.agentsOf,
    workspaceIds: () => core.workspaceRegistry.getRecords().map((record) => record.id),
    session: (workspaceId, agentId) => core.everySubagent.session({ workspaceId, agentId }),
    writeAgent: ({ workspaceId, agentId }, agent) => {
      const { subagentQueued: queued } = agent
      const chat = { workspaceId, agentId }
      if (threadsElsewhere?.has(chat) || (queued && 'start' in queued && queued.start.elsewhere))
        return threadsElsewhere?.write(chat, agent) ?? { ok: false }
      return workspaceSyncService.updateWorkspaceAgent(workspaceId, agentId, agent, 'system')
    },
    ...(threadsElsewhere ? { elsewhere: threadsElsewhere } : {}),
    maxRunning: (parent) => (projectOf(parent) ? SUBAGENT_MAX_RUNNING_IN_PROJECT : SUBAGENT_MAX_RUNNING),
    ...(options.linkLaunchedAgent ? { linkLaunchedAgent: options.linkLaunchedAgent } : {}),
    subagents: core.everySubagent,
    reportFailed: (chat, message) => core.agentTerminals?.launchNotices.subagentFailed(chat, message),
    sendTask,
    rest: (sessionId) => core.conversations.suspendSession({ sessionId }),
    log: log('Sub-agents', { level: 'warning' }),
  })
  const machineMarks = () => core.agentLaunchSettings.get().machineMarks
  /** What the person calls a machine, where this computer knows it. */
  const calledMachine = async (environmentId: string): Promise<{ name?: string }> => {
    const known = await options.environmentList?.().catch(() => [])
    const entry = known?.find((each) => each.environmentId === environmentId)
    return entry ? { name: nameOfMachine(entry, machineMarks()) } : {}
  }
  startWaitingSubagents(core, subagentStarter, async () => {
    if (!threadsElsewhere || !reachedClients) return
    await threadsElsewhere.begin({
      clients: reachedClients,
      place: async (environmentId) => {
        const placed = await environments.place({ environmentId, chatId: null })
        if (!placed.ok) return placed
        return placed.route === null
          ? { ok: false, code: 'unknown_environment', message: UNREACHABLE }
          : { ok: true, route: placed.route, ...(await calledMachine(environmentId)) }
      },
      wake: wakeRoute(options.chatContainers),
      launch: environments.launch,
      repositoryOf: async (folder) => {
        const identity = await readRepositoryIdentity(folder)
        const fork = identity && (await readForkOf(folder, identity).catch(() => null))
        return identity && fork ? { ...identity, fork } : identity
      },
      ...(options.chatContainers ? { createInContainer: containerThreadStarter(options.chatContainers) } : {}),
    })
  })
  // The routines that came due while the server was off run now, once the
  // threads that the last quit cut off are seen to, and with the tools in place.
  void core.subagentsReconciled.then(() => {
    if (!core.isShuttingDown()) core.projects?.routines.start()
  })
  const coreTools: McpToolRegistration[] = [
    ...createConversationTools({
      ownEnvironmentId: ownId,
      launch: (request) => core.conversationLaunchService.launch(request),
      // A chat on an SSH machine or in a WSL distribution starts and is tidied there.
      environments,
      firstMessageThere: async ({ route, chat, message, images, limit }) => {
        const found = await chats.findAt(route, chat.workspaceId)
        if (!found.ok) return found
        const key = found.chat.keyOf(chat.agentId)
        if (!key) return { ok: false, message: copy.server.conversationChatTools.theChatHasNoFolder }
        const target = { route, key }
        const staged = await chats.stageImages(target, FIRST_MESSAGE_CLIENT_ID, images)
        if (!staged.ok) return staged
        // Held there until the chat takes it, so the call answers without waiting on the turn.
        const sent = await chats.command(
          target,
          FIRST_MESSAGE_CLIENT_ID,
          randomUUID(),
          { kind: 'send', message, uploadIds: staged.uploadIds, queue: true },
          limit,
        )
        return sent.ok ? { ok: true } : { ok: false, message: sent.message ?? '' }
      },
      resolveAgentPermissionPreset: core.resolveAgentPermissionPreset,
      agentStarterOf: core.agentStarterOf,
      permissionModesOf: (cli) => listPluginRegistryEntries().find((entry) => entry.id === cli)?.permissionModes ?? [],
      lifecycle: core.conversationLifecycle,
      moveChat: core.conversationMove.move,
      // A chat's agent compacting its own chat once its turn ends.
      compactOwnChat: core.selfCompact.request,
      // A paired device moves a chat only into this machine's own projects,
      // never into another chat's folder (its worktree, a projectless chat's).
      deviceMayName: async (folder) => (await confineToRoots(folder, projectFolders(core.workspaceRegistry))).ok,
      ...(options.linkLaunchedAgent ? { linkLaunchedAgent: options.linkLaunchedAgent } : {}),
      ...(options.chatContainers ? { createInContainer: containerChatStarter(core, options.chatContainers) } : {}),
    }),
    // One chat's agent sending to, reading, waiting on and stopping another
    // chat here, through the same host a paired device's commands go through.
    ...createConversationChatTools({
      resolveAgentPermissionPreset: core.resolveAgentPermissionPreset,
      chats,
      promptHook: ({ workspaceId, agentId, message, context }) =>
        core.extensionHooks.wants('agent.prompt.before')
          ? core.extensionHooks
              .run(
                'agent.prompt.before',
                {
                  agent: null,
                  where: 'chat',
                  workspaceId,
                  agentId,
                  terminalId: null,
                  from: 'agent',
                  inputKind: 'send',
                  prompt: message,
                },
                core.hookInvokers.ofGatewayCaller(context),
              )
              .then((outcome) =>
                outcome.kind === 'deny'
                  ? { ok: false as const, message: extensionHookRefusal(outcome) }
                  : { ok: true as const, message: outcome.event.prompt },
              )
          : null,
    }),
    // A chat starting a sub-agent of its own, on the same chats and launch.
    ...createSubagentTools({
      launch: (request) => core.conversationLaunchService.launch(request),
      resolveAgentPermissionPreset: core.resolveAgentPermissionPreset,
      agentStarterOf: core.agentStarterOf,
      isKnownCli: (cli) => listPluginRegistryEntries().some((entry) => entry.id === cli),
      displayNames: async (cli, modelId) => {
        const entry = listPluginRegistryEntries().find((candidate) => candidate.id === cli)
        // The model's name is the one the CLI reported for it, as the pickers show it.
        const discovered = modelId
          ? await readDiscoveredCliModelCatalogs().catch((): Record<string, DiscoveredCliModelCatalog> => ({}))
          : {}
        const label = discovered[cli]?.models.find((candidate) => candidate.id === modelId)?.displayName?.trim()
        // An ACP model id carries its settings in brackets, which are no name.
        return { cli: entry?.displayName ?? cli, model: label || (modelId?.replace(/\[.*$/u, '') ?? null) }
      },
      ...(options.linkLaunchedAgent ? { linkLaunchedAgent: options.linkLaunchedAgent } : {}),
      ...(options.dismissLaunchNotice ? { dismissNotice: options.dismissLaunchNotice } : {}),
      subagents: core.everySubagent,
      // A resumed sub-agent's next task goes as its first did: Studio's
      // message, through the send that resumes a resting chat.
      sendTask,
      signInOffered: core.subagentSignInOffered,
      linkOf: (chat) => {
        const place = threadsElsewhere?.placeOf(chat)
        // One elsewhere is a chat there by its own address, and has none until it is made.
        if (place) return place.chatId ? chatLinkFor(place, chat.agentId) : null
        return chatLinkFor({ environmentId: ownId(), chatId: chat.workspaceId }, chat.agentId, agentsOver(chat))
      },
      providerResumes: (providerId) => core.conversations.getProviderCapabilities(providerId)?.resume === true,
      chats: {
        ...chats,
        // A sub-agent runs here, beside the chat that started it, or is a project's thread elsewhere.
        session: (workspaceId, agentId) => core.everySubagent.session({ workspaceId, agentId }),
        agentsOf: core.everySubagent.agentsOf,
      },
      starter: subagentStarter,
      ...(threadsElsewhere
        ? {
            elsewhere: {
              machine: machineNamed({
                ownEnvironmentId: ownId,
                ownName: () => core.selfMachine().name ?? null,
                marks: machineMarks,
                ...(options.environmentList ? { machines: options.environmentList } : {}),
                noOtherMachines: () => noOtherMachines(options.place?.()),
                place: environments.place,
              }),
              containerName: copy.server.projects.elsewhere.aContainer,
              part: (name) => projectThreadElsewhereInstruction({ name }),
              refused: async (chat, context, toEnd) => {
                const environmentId = threadsElsewhere.placeOf(chat)?.environmentId
                if (!environmentId) return null
                // Held to who asked the calling agent, as the start of one is.
                const placed = await environments.place({ environmentId, chatId: null }, context)
                if (!placed.ok && placed.code === 'tailnet_local_only') return placed.message
                return threadsElsewhere.unreachable(chat, toEnd)
              },
              placeOf: threadsElsewhere.placeOf,
            },
          }
        : {}),
      projectOf: (parent) => {
        const project = projectOf(parent)
        return project && { ...project, chatFolder: core.workspaceRegistry.getRecord(parent.workspaceId)?.folderPath }
      },
      personAsked: (parent) => personAskedOf(core, parent),
    }),
    // What a project's agent keeps outside its chat, and how it finds what was said.
    ...(core.projects && core.projectsAgent
      ? createProjectTools({
          projects: core.projects,
          agent: core.projectsAgent,
          search: (workspaceId, query) => searchProjectChats(core, workspaceId, query),
        }).concat(createProjectRoutineTools({ routines: core.projects.routines, projectOf }))
      : []),
    // A paired desktop's Create PR on one of this machine's chats: the
    // checkout, git, the forge's CLI and the drafting CLI are here, and so is
    // the record the pull request is kept in.
    ...createConversationPullRequestTools(studioPullRequestCreationDeps(core)),
    ...createPullRequestTools({
      link: (key, input) => core.pullRequests.linkForAgent(key, input),
      watch: (key, input) => core.pullRequests.watchForAgent(key, input),
      unwatch: (key, input) => core.pullRequests.unwatchForAgent(key, input),
      pullRequestsOf: (key) => core.pullRequests.record.forConversation(key),
      // A chat has sessions in the runtime; the agent calling is in one now.
      isChat: (key) => {
        const listed = conversations.listSessions({ workspaceId: key.workspaceId, agentId: key.agentId })
        return listed.ok && listed.sessions.length > 0
      },
      isSignedInGitHubHost: async (host) => Boolean(await gitHubHostToken(host)),
    }),
    ...createLocalServerTools({ link: (key, input) => core.localServers.linkForAgent(key, input) }),
    // Files an agent shows the person in its chat, to read and edit there.
    ...createFileViewTools({ views: core.fileViews }),
    // `editor.open` and `editor.open_diff`: what the chat's editor shows, written
    // here and drawn by each client that has the chat open (editor-state.ts).
    ...createEditorShowTools(
      createEditorShowBackends({
        findWorkspace: (workspaceId) => core.workspaceRegistry.getRecord(workspaceId) ?? null,
        listTerminalSessions: () => core.agentTerminals?.runtime.sessions.listTerminals() ?? [],
        userDataDir: () => platform.paths.dataDir(),
        record: ({ workspaceId, files, diff }) => {
          core.editorStates.record(workspaceId, { files, diff })
        },
      }),
    ),
    // Surfaces an agent draws in its chat, to show the person something live or ask with it.
    ...createAgentSurfaceTools({ surfaces: core.agentSurfaces }),
    // What an agent makes for the person and names, with its versions.
    ...createArtifactTools({
      artifacts: core.artifacts,
      folderOf: ({ workspaceId, agentId }) => {
        const record = core.workspaceRegistry.getRecord(workspaceId)
        return conversationWorkingRoot(record?.agents[agentId], record?.folderPath) ?? null
      },
      agentsOver,
      environmentId: ownId,
    }),
    // A password or a key that the agent asks the person for on a private card, and web requests made with one.
    ...createAgentSecretTools({
      secrets: core.agentSecrets,
      isChat: ({ workspaceId, agentId }) =>
        core.workspaceRegistry.getRecord(workspaceId)?.agents[agentId]?.runtimeKind === 'conversation',
    }),
    // `worktree.lease` and `worktree.release`: a worktree of the agent's own
    // from this core's pool, beside the chats that work in it. And
    // `worktree.cleanup`, which the person asks an agent for to clean this
    // machine's leftover worktrees up.
    ...core.worktrees.tools,
    // `workspace.*` and `cli.runtime.list`: this Studio's own workspaces, a
    // project's checkout and extensions read where its folder is, and the
    // CLIs it runs, from the same core reads the Studio protocol answers with.
    // Every Studio serves them, so an agent on a WSL distribution or an SSH
    // machine hears about the machine it runs on.
    ...createWorkspaceTools({
      ownEnvironmentId: ownId,
      getWorkspaceSyncSnapshot: () => workspaceSyncService.getSnapshot(),
      listWorkspaces: (listOptions) => core.workspaceList.list(listOptions),
      listTerminalSessions: () => core.agentTerminals?.runtime.sessions.listTerminals() ?? [],
      createWorkspace: (input, actor, context) =>
        createWorkspaceWithHooks(
          core.extensionHooks,
          () => activeInvoker() ?? core.hookInvokers.ofGatewayCaller(context),
          input,
          (request) => workspaceSyncService.createWorkspace(request, actor),
        ),
      deviceMayName: async (folder) => (await confineToRoots(folder, workspaceFolders(core.workspaceRegistry))).ok,
      studioDataDirs: () => [platform.paths.dataDir()],
      workspaceCheckout: (workspaceId, readOptions) => core.workspaceReads.checkout(workspaceId, readOptions),
      workspaceExtensions: (workspaceId, cli, readOptions) =>
        core.workspaceReads.extensions(workspaceId, cli, readOptions),
      ...(options.chatContainers ? { listContainerChats: containerChatLister(options.chatContainers) } : {}),
    }),
    ...createCliRuntimeTools({ listCliRuntimes: (cli) => core.cliRuntimes.list(cli) }),
    // `container.places`: where a chat's fresh container can be made, while this desktop makes them.
    ...createContainerTools(options.chatContainers ? { places: () => options.chatContainers!.places() } : {}),
    // `machine.list`: the other machines this computer reaches, and the chats on each.
    ...createMachineTools({
      ...(options.environmentList ? { machines: options.environmentList } : {}),
      ...(options.place ? { place: options.place } : {}),
      clients: reachedClients,
      ...(options.chatContainers ? { containerChats: () => options.chatContainers!.chats() } : {}),
      startedByAnother,
    }),
    // `computer.ask_for_help`: only the server in the long-lived agents' container has it.
    ...(core.residentsComputer?.tools ?? []),
  ]

  const callerInvoker = (context: McpConnectionContext | undefined): ExtensionInvoker => {
    const starter = gatewayCallerStarter(context, core.resolveAgentPermissionPreset, core.agentStarterOf)
    // A tool call, and the workspace its connection is bound to: a panel an extension opens for it lands there.
    const bound = {
      fromToolCall: true as const,
      ...(context?.metadata.workspaceId ? { workspaceId: context.metadata.workspaceId } : {}),
    }
    if (context?.metadata.kind !== 'remote-tailnet')
      return {
        ...ownerInvoker(
          launchPermissionCeiling(context, core.resolveAgentPermissionPreset),
          copy.server.core.studioGateway.theAgent,
          starter,
        ),
        ...bound,
      }
    const deviceId = context.metadata.deviceId
    const device = automation?.getTailnetStatus().devices.find((candidate) => candidate.id === deviceId)
    const grant = device ? tailnetDeviceGrant(device) : null
    return {
      principal: grant ? studioGrantPrincipal(grant) : studioPrincipal({ owner: false, permissions: [] }),
      permissionCeiling: grant?.ceiling ?? 'manual',
      label: copy.server.core.studioGateway.theDevice(context.metadata.deviceName ?? deviceId),
      starter,
      ...bound,
    }
  }
  // The gateway's own tools: what no client may offer under the same family.
  const resolveEveryGatewayTool = createStudioGatewayTools({
    resolveModuleTools: () => options.resolveModuleTools?.() ?? [],
    isModuleEnabled: (moduleId) => options.isModuleEnabled?.(moduleId) ?? false,
    // A module tool runs on its caller's behalf: an agent here is the person,
    // under its own launch cap, so a chat the module starts for a capped agent
    // is no looser than that agent; a paired device is what its Studio
    // connection carries (the same route `/tailnet/v1/studio` grants), read as
    // the device stands now, so a narrowed or revoked device holds less at once.
    // What the extension starts for its caller keeps who that is: the device,
    // or whoever started the calling agent, as its record keeps it.
    callerInvoker,
    warn: (details) => {
      void writeDiagnosticLog({
        level: 'warning',
        source: 'workspace',
        title: 'BuildDog MCP gateway',
        message: 'BuildDog MCP gateway',
        details,
      })
    },
    appTools: options.appTools ? options.appTools(coreTools) : coreTools,
  })

  // On the long-lived agents' computer the person's home desktop offers the
  // tools for chats and projects, for every machine that it reaches. This
  // server's own reach only the container, so it serves none of those families
  // but the one tool with which an agent compacts its own chat.
  const resolveGatewayTools = core.residentsComputer
    ? () => resolveEveryGatewayTool().filter((tool) => !leftToTheirDesktop(tool.name))
    : resolveEveryGatewayTool

  // Client toolsets: offered over the Studio RPC, listed to agents here. The
  // RPC that pairs apps links in each app's reach and who started a chat.
  const clientToolLinks: ClientToolLinks = {}
  const clientTools: ClientToolRegistry = createClientToolRegistry({
    store: createClientToolsetStore({
      database: core.database,
      log: log('Client tools', { level: 'warning' }),
    }),
    // Not `editor`: Studio serves `editor.open` and `editor.open_diff`, and the
    // shell still offers `editor.state`, which asks its windows. A tool of the
    // same spelling as one of Studio's is still refused (`servedTools`).
    servedFamilies: () =>
      new Set(
        resolveGatewayTools()
          .map((tool) => tool.name.split('.')[0]!)
          .filter((family) => family !== 'editor' && !(core.residentsComputer && family === 'conversation')),
      ),
    servedTools: () => resolveGatewayTools().map((tool) => tool.name),
    reservedNames: () =>
      new Set((options.resolveModuleTools?.() ?? []).map((contribution) => contribution.moduleId.toLowerCase())),
    reachOf: (clientId) => clientToolLinks.reachOf?.(clientId) ?? 'own',
    startedBy: (conversation) => clientToolLinks.startedBy?.(conversation) ?? null,
    // Offers and withdrawals land in the gateway's one audit, beside the RPC's
    // own records, with the toolset's name and size and nothing a tool was given.
    audit: (entry) =>
      automation?.gatewayAudit().record({
        connection: { kind: 'studio-client', clientId: entry.clientId, clientName: entry.clientName },
        tool: entry.tool,
        durationMs: 0,
        args: { toolset: entry.toolset, tools: entry.tools },
        // not-copy: The result recorded in the gateway audit file, which is a log that no window shows.
        result: entry.ok
          ? toolSuccess({ ok: true })
          : toolError(entry.code ?? 'refused', 'The BuildDog RPC request was not carried out.'),
      }),
    // The person hears once when an app first gives agents tools under a name
    // (decisions R82): the pairing tick was the consent, this is the notice.
    onFirstOffer: (entry) =>
      platform.notifier.notify({
        key: `client-tools:${entry.clientId}:${entry.toolset}`,
        title: copy.server.core.studioGateway.gaveAgentsTools(entry.clientName, entry.tools),
        body: copy.server.core.studioGateway.agentsCanNowCallIts(entry.title),
      }),
    log: log('Client tools'),
  })

  // Each agent connection's own list of client tools, which only grows.
  const clientGateway = createClientToolGateway({
    registry: clientTools,
    ...(options.expectShellToolsets ? { expectShellToolsets: options.expectShellToolsets } : {}),
  })
  // The order agents have always listed: the shell's toolsets in the slots
  // the browser tools held, Studio's own tools, then any app's.
  // The dev loop's tools that run extension code are held to who calls them
  // (extension-dev-tools.ts), whether this process serves them or the shell does.
  const served = (context?: McpConnectionContext) => {
    const tools = resolveGatewayTools()
    if (!core.residentsComputer) return tools
    // Their desktop keeps the keys for web APIs, so this server takes none.
    const secrets = clientTools.definitionOf(KEY_TOOLSET, 'ask') ? forFilesOnly(tools) : tools
    // A long-lived agent's own tools are offered in its own chat alone.
    return core.residentsComputer.offered(secrets, context)
  }
  const resolveTools = (context?: McpConnectionContext) =>
    bindDevToolsToCaller(
      [...clientGateway.builtIns(context), ...served(context), ...clientGateway.apps(context)],
      callerInvoker,
    )

  const automationService = createAutomationService({
    resolveUserDataDir: () => platform.paths.dataDir(),
    database: core.database,
    appVersion: platform.identity.version(),
    resolveBridgeScriptPath: () => studioBridgeScriptPath(platform.paths),
    ...(options.onTailnetEvent ? { onTailnetEvent: options.onTailnetEvent } : {}),
    ...(options.onMeshEvent ? { onMeshEvent: options.onMeshEvent } : {}),
    ...(options.hasWindow ? { hasWindow: options.hasWindow } : {}),
    ...(options.tailnetBindAddress === undefined ? {} : { tailnetBindAddress: options.tailnetBindAddress }),
    // How a paired device draws this machine, on the tailnet's `identity`.
    selfMachine: () => core.selfMachine(),
    // The run lock's holder removes a stale socket; nobody else does. A desktop
    // that could not take the lock still may, as builds before it did: its
    // single-instance lock already rules out a second app on this profile.
    holdsDataDir: () => (core.dataDirLock ? core.dataDirLock.isHeld() : core.role === 'desktop'),
    // The gateway's tool set: core app tools + canonical run tools merged once,
    // module-contributed tools read from the host kernel per request
    // and gated on their owner's live enablement.
    resolveGatewayTools: resolveTools,
    clientTools: {
      ready: () => clientGateway.ready(),
      // A tool reached by name before its toolset is listed is held to its caller too.
      fallback: (context, name) => {
        const tool = clientGateway.fallback(context, name)
        return tool ? bindDevToolsToCaller([tool], callerInvoker)[0]! : null
      },
      track: (context, notify) => clientGateway.track(context, notify),
    },
    logDiagnostic: (diagnostic) => {
      void writeDiagnosticLog({ ...diagnostic, source: 'workspace' })
    },
  })

  // The change feed: the registry's accepted events become one small push
  // to every client on the protocol (`conversations.changed`), folded to one
  // per list per moment, and a client re-reads only when told to. A patch of
  // the clocks alone, which the workspace list does not carry (a visit stamped
  // every few seconds while a chat is on screen), tells it nothing
  // (`movesWorkspaceList`).
  const listChanges = createListChangePush()
  const workspacesChanged = (): void => listChanges.tell('workspaces')
  const conversationsChanged = (): void => {
    core.listedChangeCounts.listMoved()
    listChanges.tell('conversations')
  }
  // A change count that moved is told on its own, not as the list moving: the
  // list that it makes a client read must not start the next round of reads.
  core.listedChangeCounts.onMoved(() => listChanges.tell('conversations'))
  workspaceSyncService.subscribeEvents((event) => {
    if (movesWorkspaceList(event)) workspacesChanged()
  })
  // The conversation list reads the desktop's records too (a chat settled,
  // renamed, written to or looked at), so the changes it reads are the same
  // push as a conversation event; `createConversationListChangeFilter` keeps
  // the visits stamped while a chat is on screen from becoming a push each.
  const listChanged = createConversationListChangeFilter({
    turnEndOf: (workspaceId) => {
      const listed = conversations.listSessions({ workspaceId })
      return listed.ok ? latestTurnEnd(listed.sessions, { workspaceId }) : undefined
    },
  })
  workspaceSyncService.subscribeEvents((event) => {
    if (listChanged(event)) conversationsChanged()
  })
  // A conversation's row on another machine shows its phase: running, waiting
  // on a person, done. The events that move it (never a token of a reply)
  // become the same throttled push.
  // The list names each chat's local servers too, and a server starting or
  // stopping moves none of the above: it is a push of its own.
  core.localServers.onChanged(() => conversationsChanged())
  // An agent's models, learned by asking it for a chat that had no session,
  // are on the list's rows for a device's model picker.
  conversations.onAgentModelsChanged?.(() => conversationsChanged())
  // Each row says whether its chat compacts by itself, which a chat that left
  // that unset takes from this machine's settings. In a WSL distribution those
  // arrive from the desktop, so no window there would hear of it otherwise.
  core.agentLaunchSettings.subscribe(() => conversationsChanged())
  conversations.onEvent((event) => {
    if (conversationEventMovesList(event)) conversationsChanged()
    // An interrupted turn stops what it was waiting on in a client too.
    cancelClientCallsAtTurnEnd(clientTools, event)
  })

  // A desktop that displaced a Studio server from its data directory opens
  // the socket only once that server has exited: closing its listener
  // removes the socket file at the shared path, which would take the
  // desktop's new one with it. Agent launches wait on the same.
  automation = automationService
  return {
    ...automationService,
    /** The client toolsets offered over the Studio RPC. */
    clientTools,
    /**
     * Studio's own tools, core and module, without any a client offers: what
     * a WSL server's agents are offered of this side beside the shell's
     * toolsets (phase 7, 3.7). Not those served to paired devices alone.
     */
    ownTools: (): McpToolRegistration[] => resolveGatewayTools(),
    /**
     * The names of the core's own tools, without any a module contributes:
     * what the module host refuses a module tool name against.
     */
    coreToolNames: (): ReadonlySet<string> => resolveEveryGatewayTool.coreToolNames(),
    /**
     * The chat that a tool's arguments name, by its address and as the person
     * knows it: what a long-lived agent's question to the person says, in this
     * desktop's words and never in the agent's.
     */
    chatNamed: async (args: Record<string, unknown>) => {
      const named = chatRefOf(args)
      const found = named.ok ? await chats.find(named.ref) : null
      if (!named.ok || !found?.ok) return null
      const environmentId = found.chat.route === null ? ownId() : named.ref.environmentId
      const address = { environmentId, chatId: found.chat.workspaceId }
      if (!isChatAddress(address)) return null
      const machines = found.chat.route === null ? [] : ((await options.environmentList?.().catch(() => [])) ?? [])
      const machine =
        found.chat.route === null
          ? (core.selfMachine().name ?? null)
          : (machines.find((entry) => entry.environmentId === environmentId)?.displayName ?? null)
      const asked = typeof args.agentId === 'string' ? args.agentId : null
      const presets = (await chats.threadsOn(found.chat.route))
        .filter((row) => row.workspaceId === found.chat.workspaceId && (asked === null || row.agentId === asked))
        .map((row) => row.permissionPreset ?? 'none')
      const ownSettings = presets.includes('none') && !presets.includes('bypass')
      return {
        chat: formatChatAddress(address),
        title: found.chat.title,
        machine,
        ...(ownSettings ? { ownSettings: true as const } : {}),
      }
    },
    /** Which agent CLIs are installed on a machine, by its environment id, or here for null; null when it does not say. */
    installedClis: async (environmentId: string | null): Promise<Record<string, boolean> | null> => {
      const place = await environments.place({ environmentId, chatId: null })
      if (!place.ok) return null
      let found: AgentCliAvailabilityMap
      if (place.route === null) {
        found = await detectAgentCliAvailability({ cliRuntimes: core.agentLaunchSettings.get().cliRuntimes })
      } else {
        const reached = await reachedClients?.clientFor(place.route)
        const answer = reached?.ok
          ? await reached.client.request('cliPlugins.availability', {}).catch(() => null)
          : null
        if (!answer?.ok) return null
        found = answer.availability
      }
      return Object.fromEntries(Object.values(found).map(({ cli, installed }) => [cli, installed]))
    },
    /** Hear that the chat or workspace list may read differently now (`conversations.changed`). */
    onListChanged: listChanges.listen,
    /**
     * Say that a list reads differently now for a reason the core does not
     * see: a chat container's row, which this desktop reads from the server
     * in the container (`containerChats.list`).
     */
    tellListChanged: (what: StudioListChange['what']) => listChanges.tell(what),
    /** Link in what the registry reads from the RPC that pairs apps. */
    linkClientTools: (links: ClientToolLinks) => Object.assign(clientToolLinks, links),
    shutdown: async () => {
      listChanges.close()
      // Every call still waiting on a client is answered before the sockets go.
      clientTools.close()
      await automationService.shutdown()
    },
    initialize: () => automationService.initialize(),
    whenGatewayReady: () => automationService.whenGatewayReady(),
  }
}

/** How long a burst of list changes is folded into one push per list. */
const LIST_CHANGE_FOLD_MS = 250

/** The `conversations.changed` push: one per list per moment, to whoever listens. */
function createListChangePush() {
  type What = StudioListChange['what']
  const listeners = new Set<(change: StudioListChange) => void>()
  const due = new Set<What>()
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    tell(what: What): void {
      if (listeners.size === 0) return
      due.add(what)
      timer ??= setTimeout(() => {
        timer = null
        const told = [...due]
        due.clear()
        for (const changed of told) for (const listener of [...listeners]) listener({ what: changed })
      }, LIST_CHANGE_FOLD_MS)
    },
    listen(listener: (change: StudioListChange) => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close(): void {
      if (timer) clearTimeout(timer)
      timer = null
      due.clear()
      listeners.clear()
    },
  }
}

/**
 * The chats an agent here drives (conversation-chat-tools.ts): this core's
 * own, and those another environment holds. Its sends are recorded as
 * Studio's, not the person's, so a chat an agent messages keeps its place in
 * the lists ordered by when the person last wrote.
 *
 * A chat is found where its address says it lives (`environments.place`,
 * environment-chat-calls.ts), and another environment's is asked of that
 * environment's Studio on the desktop's own client of it (`clients`: an SSH
 * machine's, a WSL distribution's or a paired desktop's), with the same
 * protocol methods a window sends,
 * never through this core's runtime (orchestrator ruling 1). A machine that
 * cannot be reached is said so in words.
 */
function studioChatControl(
  core: StudioCore,
  clients: EnvironmentClients | null,
  environments: ConversationEnvironments,
  containers?: GatewayChatContainers,
): ConversationChatControl & {
  stageImages: NonNullable<ConversationChatControl['stageImages']>
  /** A chat on the environment that a route reaches, by its id there. */
  findAt(route: string, chatId: string): ReturnType<ConversationChatControl['find']>
  /** The chats' agents as a machine lists them, or this core for null, each with the preset it runs or resumes on. */
  threadsOn(route: string | null): Promise<Array<{ workspaceId: string; agentId: string; permissionPreset?: string }>>
} {
  let host: ReturnType<StudioCore['createConversationHost']> | null = null
  const hostOf = () => (host ??= core.createConversationHost({ origin: LAUNCH_NOTICE_ORIGIN }))
  const localSession = localSessionOf(core)
  const remoteSession = async (route: string, workspaceId: string, agentId: string) => {
    // A chat whose container rests is at rest, and asking would start nothing.
    if (chatContainerOfRoute(containers, route)?.stopped) return undefined
    const reached = await clients?.clientFor(route)
    if (!reached?.ok) return undefined
    const listed = await reached.client.request('session.list', { workspaceId, agentId }).catch(() => null)
    if (!listed?.ok) return undefined
    return latestSession(listed.sessions)
  }
  const unknownChat = (chatId: string, where: string) => ({
    ok: false as const,
    code: 'unknown_workspace',
    message: copy.server.core.studioGateway.noChatOn(chatId, where),
  })
  // A chat this core holds.
  const here = (workspaceId: string) => {
    const record = core.workspaceRegistry.getRecord(workspaceId)
    if (!record) return unknownChat(workspaceId, copy.server.core.studioGateway.thisMachine)
    const conversing = Object.entries(record.agents).filter(([, agent]) => agent?.runtimeKind === 'conversation')
    const chat: FoundChat = {
      route: null,
      workspaceId,
      agents: conversing.map(([agentId]) => agentId),
      ownAgents: conversing.filter(([, agent]) => !isSubagentRecord(agent)).map(([agentId]) => agentId),
      title: record.name ?? null,
      keyOf: (agentId) => hostOf().resolveKey(workspaceId, agentId),
    }
    return { ok: true as const, chat }
  }
  // A chat another environment holds, as its Studio lists it.
  const there = async (route: string, chatId: string) => {
    const reached = await clients?.clientFor(route)
    if (!reached) return { ok: false as const, code: 'unavailable', message: UNREACHABLE }
    if (!reached.ok) return { ok: false as const, code: 'unavailable', message: reached.message }
    let rows: StudioWorkspace[]
    try {
      rows = (await reached.client.request('workspaces.list', {})).workspaces
    } catch (error) {
      return {
        ok: false as const,
        code: 'unavailable',
        message: refusalThere(route, reached.name, refusalOf(error)),
      }
    }
    const row = rows.find((workspace) => workspace.id === chatId)
    if (!row) return unknownChat(chatId, reached.name)
    // Its row names every agent, the sub-agents too, which its list of conversations leaves out.
    const agents = [...(row.agentIds ?? [])]
    const own =
      agents.length > 1
        ? await reached.client.request('conversation.list', {}).then(
            ({ conversations }) =>
              conversations.filter((each) => each.workspaceId === chatId).map((each) => each.agentId),
            () => [],
          )
        : []
    // A paired desktop finds a chat's folder itself, and is never told one
    // (`keyThere`), so its chat has a key whether or not its folder is listed.
    const workspaceRoot = row.folderPath ?? (parseEnvironmentRoute(route)?.kind === 'tailnet' ? '' : null)
    const chat: FoundChat = {
      route,
      workspaceId: row.id,
      agents,
      ...(own.length > 0 ? { ownAgents: own } : {}),
      title: row.name || null,
      keyOf: (agentId) => (workspaceRoot === null ? null : { workspaceId: row.id, agentId, workspaceRoot }),
    }
    return { ok: true as const, chat }
  }
  // A chat whose container rests, from its row as this desktop last read it: nothing there can be asked.
  const resting = (route: string, chatId: string) => {
    const entry = chatContainerOfRoute(containers, route)
    const row = entry?.environmentId
      ? containers?.chats().find((chat) => chat.environmentId === entry.environmentId)
      : undefined
    const workspace = row?.workspace?.id === chatId ? row.workspace : undefined
    if (!entry?.stopped || !row || !workspace) return null
    const folder = workspace.folderPath
    const chat: FoundChat = {
      route,
      workspaceId: chatId,
      agents: workspace.agentIds ?? row.conversations.map((thread) => thread.agentId),
      title: workspace.name || null,
      keyOf: (agentId) => (folder ? { workspaceId: chatId, agentId, workspaceRoot: folder } : null),
    }
    return { ok: true as const, chat }
  }
  const wake = wakeRoute(containers)
  // Where an agent's pictures for a chat here wait for its send: made once,
  // and made again if making it failed.
  let pictureFolder: Promise<string> | null = null
  const picturesHere = () => {
    const making = (pictureFolder ??= mkdtemp(join(tmpdir(), 'studio-conversation-images-')))
    making.catch(() => {
      if (pictureFolder === making) pictureFolder = null
    })
    return making
  }
  return {
    findAt: (route, chatId) => there(route, chatId),
    threadsOn: async (route) => {
      if (!route) return hostOf().list()
      const reached = await clients?.clientFor(route)
      if (!reached?.ok) return []
      return reached.client.request('conversation.list', {}).then(
        (answer) => answer.conversations,
        () => [],
      )
    },
    find: async (ref, options) => {
      const place = await environments.place(ref, options?.caller)
      if (!place.ok) return place
      const chatId = place.workspaceId ?? ref.chatId
      if (!place.route) return here(chatId)
      // A call that has to reach the chat starts its container; one that only looks answers from its row.
      if (options?.wake) {
        const woken = await wake(place.route)
        if (!woken.ok) return woken
      } else {
        const found = resting(place.route, chatId)
        if (found) return found
      }
      return there(place.route, chatId)
    },
    chatTitle: (workspaceId) => core.workspaceRegistry.getRecord(workspaceId)?.name,
    session: ({ route, key }) =>
      route ? remoteSession(route, key.workspaceId, key.agentId) : localSession(key.workspaceId, key.agentId),
    // Held to the caller's limit where the chat is: by this core's host, or by
    // the Studio on the machine that holds it, which is sent the limit only if
    // it says it holds a call to one (`caller-limit`).
    command: async ({ route, key }, clientId, commandId, command, limit, strictLimit) => {
      if (route) return environmentCommand(clients, route, key, commandId, command, limit, strictLimit)
      const held = limit ? { limit, ...(strictLimit ? { strictLimit } : {}) } : undefined
      return hostOf().command(key, clientId, commandId, command, undefined, held)
    },
    // A chat here takes them as the host takes a paired device's: written to
    // a file, and registered for this chat and this caller's next send.
    stageImages: async ({ route, key }, clientId, images) => {
      if (route) return environmentImageUploads(clients, route, images)
      const host = hostOf()
      if (!host.registerUpload)
        return {
          ok: false,
          code: 'unavailable',
          message: copy.main.studioRpc.studioConversationBackend.thisConversationCannotAcceptImages,
        }
      const folder = await picturesHere()
      const uploadIds: string[] = []
      for (const image of images) {
        const path = join(folder, randomUUID())
        await writeFile(path, Buffer.from(image.dataBase64, 'base64'))
        uploadIds.push(
          host.registerUpload({
            deviceId: clientId,
            workspaceId: key.workspaceId,
            agentId: key.agentId,
            path,
            name: image.name ?? 'picture',
            mediaType: image.mediaType,
            bytes: image.byteLength,
            dispose: () => void rm(path, { force: true }).catch(() => undefined),
          }),
        )
      }
      return { ok: true, uploadIds }
    },
    readPage: async ({ route, key }, page) => {
      if (route) return environmentPage(clients, route, key, page)
      if (page.before !== undefined) {
        const read = await core.conversations.readConversationPage(key, page.before, page.turns)
        return read.ok
          ? { ok: true, events: read.page.events, hasMore: read.page.hasMore, before: read.page.beforeCursor }
          : read
      }
      const read = await core.conversations.readConversationSync(key, { turnLimit: page.turns })
      if (!read.ok) return read
      if (read.kind === 'snapshot')
        return { ok: true, events: read.page.events, hasMore: read.page.hasMore, before: read.page.beforeCursor }
      return { ok: true, events: read.events, hasMore: false, before: null }
    },
  }
}

const UNREACHABLE = copy.server.core.studioGateway.thatMachineCannotBeReached

/**
 * An agent's chat in a fresh container, asked as a window's create asks it
 * (`studio-conversation-backend.ts`): the project's folder here, whose remote
 * is cloned in, and how the chat starts, already held to the caller's ceiling.
 */
function containerChatStarter(
  core: StudioCore,
  containers: GatewayChatContainers,
): NonNullable<ConversationToolsDeps['createInContainer']> {
  return async ({ place, workspaceId, request }) => {
    const folder = workspaceId ? (core.workspaceRegistry.getRecord(workspaceId)?.folderPath ?? null) : null
    if (workspaceId && !folder)
      return {
        ok: false,
        code: 'conversation_start_failed',
        message: copy.main.studioRpc.studioConversationBackend.thatProjectHasNoFolder,
      }
    const create = {
      ...(workspaceId ? { workspaceId } : { noProject: true as const }),
      ...(request.cli ? { cli: request.cli } : {}),
      ...(request.cliModel ? { model: request.cliModel } : {}),
      ...(request.prompt ? { prompt: request.prompt } : {}),
      ...(request.name ? { name: request.name } : {}),
      ...(request.permissionPreset ? { permissionPreset: request.permissionPreset } : {}),
      ...(request.permissionMode ? { permissionMode: request.permissionMode } : {}),
      ...(request.reasoningEffort ? { effort: request.reasoningEffort } : {}),
      ...(request.mode ? { mode: request.mode } : {}),
      container: { place },
    } as StudioConversationCreate
    return containers.create({ place, folder, request: create, launchCommandId: randomUUID() })
  }
}

/** A project's thread in a fresh container, asked in the same way: the project's repository is cloned in. */
function containerThreadStarter(
  containers: GatewayChatContainers,
): NonNullable<Parameters<NonNullable<StudioCore['threadsElsewhere']>['begin']>[0]['createInContainer']> {
  return ({ place, folder, agentId, launchId, name, start }) =>
    containers.create({
      place,
      folder,
      launchCommandId: launchId,
      request: {
        ...(folder ? { folder } : { noProject: true as const }),
        agentId,
        name,
        cli: start.cli,
        prompt: start.prompt,
        ...(start.cliModel ? { model: start.cliModel } : {}),
        ...(start.effort ? { effort: start.effort } : {}),
        ...(start.permissionPreset ? { permissionPreset: start.permissionPreset } : {}),
        ...(start.mode ? { mode: start.mode } : {}),
        container: { place },
      } as StudioConversationCreate,
    })
}

/** Who the first message of an agent's new chat on another machine comes from, as the command's client. */
const FIRST_MESSAGE_CLIENT_ID = 'studio-agent-first-message'

/** Who a sub-agent's later tasks come from, as the command's client: Studio itself. */
const SUBAGENT_TASK_CLIENT_ID = 'studio-subagent-tasks'

/**
 * A sub-agent's next task (`subagent.resume`), sent through its chat's host as
 * any message to it is: a resting one is resumed on its record's model,
 * effort, preset and held mode, in its CLI's own session. The task is the
 * parent agent's words, so it meets the extensions' `agent.prompt.before` in
 * the runtime, as whoever the parent is: a host per send, which holds that.
 */
function subagentTaskSender(core: StudioCore) {
  return async (
    chat: { workspaceId: string; agentId: string },
    message: string,
    starter: AgentStarter,
  ): Promise<{ ok: true } | { ok: false; message: string; failure?: AgentFailure }> => {
    const host = core.createConversationHost({
      origin: SUBAGENT_TASK_ORIGIN,
      hookAs: { inputKind: 'subagent', from: 'agent', starter },
    })
    const key = host.resolveKey(chat.workspaceId, chat.agentId)
    if (!key) return { ok: false, message: copy.server.core.studioGateway.theSubAgentHasNo }
    const sent = await host.command(key, SUBAGENT_TASK_CLIENT_ID, randomUUID(), { kind: 'send', message })
    return sent.ok
      ? { ok: true }
      : {
          ok: false,
          message: sent.message ?? copy.server.core.studioGateway.theSubAgentDidNot,
          ...(sent.failure ? { failure: sent.failure } : {}),
        }
  }
}

/**
 * Start the sub-agents that wait for their turn as the ones before them end:
 * looked at after each change of a chat's agents, once for a burst, and as the
 * server starts, when what the last run left open has been closed.
 */
function startWaitingSubagents(
  core: StudioCore,
  starter: Pick<ReturnType<typeof createSubagentStarter>, 'pump' | 'pumpAll'>,
  /** Find the threads that run on other machines again, so that they count among the ones that run. */
  followElsewhere: () => Promise<void>,
): void {
  const due = new Set<string>()
  let begun = false
  const lookAt = (workspaceId: string) => {
    due.add(workspaceId)
    if (due.size > 1) return
    setTimeout(() => {
      const ids = [...due]
      due.clear()
      if (begun && !core.isShuttingDown()) for (const id of ids) starter.pump(id)
    }, 0)
  }
  core.workspaceSyncService.subscribeEvents((event) => {
    if (event.type === 'workspace.agents_updated') lookAt(event.payload.workspaceId)
  })
  // One that ended there, or a machine that is back.
  core.threadsElsewhere?.onChanged(lookAt)
  void core.subagentsReconciled
    .then(() => (core.isShuttingDown() ? undefined : followElsewhere()))
    .catch((error: unknown) => console.warn(`[subagents] Threads elsewhere were not found again: ${String(error)}`))
    .then(() => {
      begun = true
      if (!core.isShuttingDown()) starter.pumpAll()
    })
}

/** How far back the person's last words to an agent are looked for: its turns since then may be answers to threads. */
const PERSON_ASKED_TURNS = 30

/** What the person last wrote to an agent: their last message, and what they added while that turn ran. */
async function personAskedOf(core: StudioCore, chat: ConversationRef): Promise<string[]> {
  const record = core.workspaceRegistry.getRecord(chat.workspaceId)
  const workspaceRoot = conversationWorkingRoot(record?.agents[chat.agentId], record?.folderPath)
  if (!workspaceRoot) return []
  const read = await core.conversations.readConversationSync(
    { ...chat, workspaceRoot },
    { turnLimit: PERSON_ASKED_TURNS },
  )
  if (!read.ok) return []
  const events = withoutRewound(read.kind === 'snapshot' ? read.page.events : read.events)
  // Another agent's message that waited for the turn to end is on record with
  // no origin, and a thread is not to be given its words as the person's.
  const fromPerson = (event: ConversationEvent) =>
    event.type === 'user_message' && !event.payload?.origin && !isAgentsMessage(String(event.payload?.text ?? ''))
  // A routine asks for its own work, so the person's last words are not what led to it.
  const fromRoutine = (event: ConversationEvent) =>
    event.type === 'user_message' && readConversationMessageOrigin(event.payload?.origin)?.reason === 'routine'
  const lastAsk = events.findLast((event) => fromPerson(event) || fromRoutine(event))
  if (lastAsk && fromRoutine(lastAsk)) return []
  const said = events.filter(fromPerson)
  const turnId = said.at(-1)?.payload?.turnId
  return said
    .filter((event, index) => index === said.length - 1 || (turnId !== undefined && event.payload?.turnId === turnId))
    .flatMap((event) => (typeof event.payload?.text === 'string' ? expandQuotesForAgent(event.payload.text) : []))
}

/** What was said in a project's chat and in its threads, whichever folders they work in. */
async function searchProjectChats(core: StudioCore, workspaceId: string, query: string) {
  const record = core.workspaceRegistry.getRecord(workspaceId)
  const agents = Object.entries(record?.agents ?? {})
  // The project's own chat is on record first, so its folder is the first asked.
  const roots = new Set(agents.flatMap(([, agent]) => conversationWorkingRoot(agent, record?.folderPath) ?? []))
  const found = await Promise.all(
    [...roots].map(async (workspaceRoot) => {
      const read = await core.conversations.searchThreads({ workspaceRoot, workspaceId, query }, { newestFirst: true })
      return read.ok ? read.hits : []
    }),
  )
  // The newest of each folder in turn, so that a talkative chat does not crowd out what a thread found.
  const longest = Math.max(0, ...found.map((hits) => hits.length))
  return {
    hits: Array.from({ length: longest }, (_, at) => found.flatMap((hits) => hits[at] ?? [])).flat(),
    titles: Object.fromEntries(agents.map(([agentId, agent]) => [agentId, agent.name])),
  }
}

/** This core's own sessions of a chat, newest first: what a sub-agent here is read by. */
function localSessionOf(core: StudioCore) {
  return (workspaceId: string, agentId: string): ConversationSessionSummary | undefined => {
    const listed = core.conversations.listSessions()
    if (!listed.ok) return undefined
    return latestSession(
      listed.sessions.filter((session) => session.workspaceId === workspaceId && session.agentId === agentId),
    )
  }
}

const latestSession = (sessions: readonly ConversationSessionSummary[]): ConversationSessionSummary | undefined =>
  [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0]
