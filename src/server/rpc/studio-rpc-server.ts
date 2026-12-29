import { welcomePolicy } from '../policy/machine-policy'
import { STUDIO_PRODUCT_NAME } from '../../shared/product-identity'
import { randomUUID } from 'node:crypto'
import { arch, platform } from 'node:os'
import type { Duplex } from 'node:stream'

import {
  CONVERSATION_CAPABILITIES,
  CONVERSATION_PROTOCOL_MIN_SUPPORTED,
  CONVERSATION_PROTOCOL_VERSION,
  STUDIO_CAPABILITIES,
  STUDIO_CHAT_ROWS_CAPABILITY,
  STUDIO_CHAT_CAPABILITIES,
  STUDIO_SESSION_FILE_UPLOADS_CAPABILITY,
  STUDIO_TERMINAL_HANDOFF_CAPABILITY,
  STUDIO_CHAT_EXPORT_CAPABILITY,
  STUDIO_CLIENT_TOOLS_CAPABILITY,
  STUDIO_CAPTURE_UPLOADS_CAPABILITY,
  STUDIO_FILE_SYSTEM_CAPABILITY,
  STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY,
  STUDIO_CHAT_CONTAINERS_CAPABILITY,
  STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY,
  STUDIO_GIT_CAPABILITY,
  STUDIO_WORKTREES_CAPABILITY,
  STUDIO_WORKSPACE_SYNC_CAPABILITY,
  STUDIO_EXTENSIONS_CAPABILITY,
  STUDIO_ACCESS_CAPABILITY,
  STUDIO_WEB_DEVICES_CAPABILITY,
  STUDIO_WEB_TAB_CAPABILITY,
  STUDIO_TAILNET_CAPABILITY,
  STUDIO_EXECUTION_HOSTS_CAPABILITY,
  STUDIO_FILES_CAPABILITY,
  STUDIO_PULL_REQUESTS_CAPABILITY,
  STUDIO_PULL_REQUEST_TOOL_CALLS_CAPABILITY,
  STUDIO_PULL_REQUEST_LINK_CAPABILITY,
  STUDIO_PULL_REQUEST_WATCH_CAPABILITY,
  STUDIO_LOCAL_SERVER_SHARE_CAPABILITY,
  STUDIO_PULL_REQUEST_CREATE_CAPABILITY,
  STUDIO_LOCAL_SERVERS_CAPABILITY,
  STUDIO_PROCESSES_CAPABILITY,
  STUDIO_BROWSER_TABS_CAPABILITY,
  STUDIO_CONTAINER_CHAT_LIST_CAPABILITY,
  STUDIO_CHAT_REST_SEEN_CAPABILITY,
  STUDIO_WORKSPACES_CAPABILITY,
  STUDIO_EXTENSION_EDITORS_CAPABILITY,
  STUDIO_EXTENSION_UPLOAD_CAPABILITY,
  STUDIO_SPEECH_CAPABILITY,
  STUDIO_EXTENSION_HOST_CAPABILITY,
  STUDIO_SURFACE_PANELS_CAPABILITY,
  STUDIO_SURFACE_SECRETS_CAPABILITY,
  STUDIO_TERMINALS_CAPABILITY,
  STUDIO_AGENT_RUNTIMES_CAPABILITY,
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_CUSTOM_AGENTS_CAPABILITY,
  STUDIO_MCP_SERVER_FORM_CAPABILITY,
  STUDIO_AGENT_REGISTRY_CAPABILITY,
  STUDIO_AGENT_SETUP_CAPABILITY,
  STUDIO_KNOWLEDGE_BASE_CAPABILITY,
  STUDIO_NEW_CHAT_MEMORY_CAPABILITY,
  STUDIO_ENVIRONMENT_READINESS_CAPABILITY,
  STUDIO_WINDOW_TICKETS_CAPABILITY,
  STUDIO_DEVICE_TICKETS_CAPABILITY,
  STUDIO_ENVIRONMENT_WORK_CAPABILITY,
  STUDIO_ENVIRONMENT_LAUNCH_TOKENS_CAPABILITY,
  STUDIO_ENVIRONMENT_TERMINAL_HOST_CAPABILITY,
  STUDIO_ENVIRONMENT_MACHINE_CAPABILITY,
  STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  STUDIO_CHAT_STORES_CAPABILITY,
  STUDIO_SHARES_CAPABILITY,
  STUDIO_PULL_REQUEST_READS_CAPABILITY,
  STUDIO_AGENT_SKILLS_CAPABILITY,
  STUDIO_SCHEDULES_CAPABILITY,
  STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY,
  STUDIO_CHAT_LIFECYCLE_CAPABILITY,
  STUDIO_CHAT_MOVE_CAPABILITY,
  STUDIO_CHAT_TRANSFER_CAPABILITY,
  STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY,
  STUDIO_FILE_VIEWS_CAPABILITY,
  STUDIO_EDITOR_STATE_CAPABILITY,
  STUDIO_AGENT_SECRETS_CAPABILITY,
  STUDIO_ARTIFACTS_CAPABILITY,
  STUDIO_PROJECTS_CAPABILITY,
  STUDIO_RESIDENTS_CAPABILITY,
  STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  STUDIO_AGENT_SURFACES_CAPABILITY,
  STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
  STUDIO_CONVERSATION_IMPORT_EVERY_AGENT_CAPABILITY,
  STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  STUDIO_HOME_MACHINE_CAPABILITY,
  STUDIO_HELD_SETTINGS_CAPABILITY,
  STUDIO_SHARED_PLACES_CAPABILITY,
  STUDIO_PROTOCOL_MIN_SUPPORTED,
  STUDIO_PROTOCOL_VERSION,
  type StudioCapability,
  type StudioEnvironment,
  type StudioProtocolWindow,
  type StudioWelcomeFrame,
} from '../../../packages/studio-protocol/src/public'
import {
  createStudioRpcConnection,
  type StudioRpcConnection,
  type StudioRpcConnectionOptions,
  type StudioRpcStreamSources,
} from './studio-rpc-connection'
import { createStudioRpcListener, type StudioRpcListener } from './studio-rpc-listener'
import { createStudioRpcRouter, type StudioRpcRouterOptions } from './studio-rpc-router'
import { readDriveMountRoot } from '../wsl/drive-mount-root'
import type {
  StudioAuthenticator,
  StudioChatBackend,
  StudioConversationBackend,
  StudioFollowedBackend,
} from './studio-rpc-types'
import { copy } from '../../shared/copy'

// The Studio RPC as one piece: the owner socket, a connection per client, and
// the router behind them. Main constructs it with the conversations it serves
// and who may connect; nothing here knows it is inside Electron.
//
// Two ways in share the one router. The listener accepts clients on the owner
// socket; `attach` takes a connection that came another way (a window's
// WebSocket from the window listener, the shell's port), with that connection's
// own authenticator. The receipts and
// uploads the router keeps are the same for both, so a window that reconnects
// finds what it left.

/**
 * What each per-chat capability needs of the backend's `followed` reads: a
 * Studio whose host cannot serve one does not advertise it.
 */
const FOLLOWED_NEEDS: Readonly<Record<string, ReadonlyArray<keyof StudioFollowedBackend>>> = {
  'conversation-images': ['picture'],
  'conversation-message-images': ['picture', 'stageUploads'],
  'conversation-message-files': ['stageUploads'],
  'conversation-queued-attachments': ['stageUploads', 'watchQueued'],
  'conversation-lifecycle': ['settle', 'visit'],
  'conversation-queued-sends': ['watchQueued'],
  'conversation-scheduled-sends': ['watchScheduled'],
  'conversation-usage-limits': ['watchUsageLimits'],
  'conversation-subagents': ['watchSubagents'],
  'conversation-changes': ['watchChanges', 'changesDiff', 'changedFile'],
  'conversation-side-questions': ['askSideQuestion', 'cancelSideQuestion'],
  'conversation-side-question-records': ['askSideQuestion'],
  'conversation-context-breakdown': ['contextBreakdown'],
  'conversation-file-search': ['searchFiles'],
  'conversation-commands': ['listCommands'],
}

/**
 * The conversation capabilities a socket over this backend advertises: every
 * one the contract defines whose reads the backend's host serves.
 */
export function studioRpcConversationCapabilities(backend: Pick<StudioConversationBackend, 'followed'>): string[] {
  return CONVERSATION_CAPABILITIES.filter((capability) =>
    (FOLLOWED_NEEDS[capability] ?? []).every((member) => backend.followed?.[member] !== undefined),
  )
}

/**
 * What this Studio serves is named once, by the router and the connection that
 * answer for it, and handed to both whole. What a member needs to be advertised
 * is `servedCapabilities`' to say.
 */
export type StudioRpcServerOptions = Omit<StudioRpcRouterOptions, 'info' | 'uploads' | 'artwork' | 'now'> &
  StudioRpcStreamSources & {
    dataDir: string
    version: string
    /** Minted once per data directory; see `StudioEnvironment.id`. */
    environmentId: string
    /** Where this Studio runs, from how its server was started; `local` when not said. */
    hostKind?: StudioEnvironment['hostKind']
    authenticator: StudioAuthenticator
    /** The protocol window this Studio speaks: this build's unless given (a test standing in for an older or newer one). */
    protocol?: StudioProtocolWindow
    socketPath?: string
    maxConnections?: number
    /** The most connections one client may hold at once; 8 unless set. */
    maxConnectionsPerClient?: number
    onConnectionsChanged?: () => void
  }

/** A connection that did not come through the listener, and who may say hello on it. */
export type StudioRpcAttachOptions = Pick<
  StudioRpcConnectionOptions,
  'authenticator' | 'ownViewFor' | 'pairedDevice' | 'shell' | 'audited' | 'browser' | 'windowKey' | 'workBudget'
> & { ownWindow: boolean }

export type StudioRpcServer = StudioRpcListener & {
  /** Serve a connection main holds the other end of. It ends when its stream does, or on `stop`. */
  attach(stream: Duplex, options: StudioRpcAttachOptions): StudioRpcConnection
}

/**
 * Whether this Studio serves each capability that depends on what it was
 * given. One with no entry is served by every Studio, but for the chat
 * surface's own, which are served only where there is one.
 */
function servedCapabilities(
  options: StudioRpcServerOptions,
  chat: StudioChatBackend | null,
): Partial<Record<StudioCapability, boolean>> {
  const { agentSettings, agentSetup, backend, chatLifecycle, environmentAccess, pullRequests } = options
  const files = options.fileSystem !== undefined
  const modules = options.modules !== undefined
  const settings = agentSettings !== undefined
  // `uploads.*` is the chat surface's: what arrives as an upload needs both.
  const uploads = chat !== null
  return {
    [STUDIO_CLIENT_TOOLS_CAPABILITY]: options.tools !== undefined,
    [STUDIO_FILE_SYSTEM_CAPABILITY]: files,
    [STUDIO_FILES_CAPABILITY]: files,
    [STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY]: files,
    [STUDIO_CAPTURE_UPLOADS_CAPABILITY]: files && uploads,
    [STUDIO_GIT_CAPABILITY]: options.git !== undefined,
    [STUDIO_WORKTREES_CAPABILITY]: options.worktrees !== undefined,
    [STUDIO_WORKSPACE_SYNC_CAPABILITY]: options.workspaceSync !== undefined,
    [STUDIO_PULL_REQUESTS_CAPABILITY]: pullRequests !== undefined,
    [STUDIO_PULL_REQUEST_TOOL_CALLS_CAPABILITY]: pullRequests !== undefined,
    [STUDIO_PULL_REQUEST_LINK_CAPABILITY]: pullRequests !== undefined,
    [STUDIO_PULL_REQUEST_WATCH_CAPABILITY]: pullRequests?.unwatch !== undefined,
    [STUDIO_PULL_REQUEST_CREATE_CAPABILITY]: options.pullRequestCreation !== undefined,
    [STUDIO_LOCAL_SERVERS_CAPABILITY]: options.localServers !== undefined,
    [STUDIO_LOCAL_SERVER_SHARE_CAPABILITY]: options.localServers !== undefined && options.tailnet !== undefined,
    [STUDIO_PROCESSES_CAPABILITY]: options.processes !== undefined,
    [STUDIO_BROWSER_TABS_CAPABILITY]: options.browserTabs !== undefined,
    [STUDIO_CONTAINER_CHAT_LIST_CAPABILITY]: options.containerChats !== undefined,
    [STUDIO_WORKSPACES_CAPABILITY]: options.discovery !== undefined,
    [STUDIO_CHAT_ROWS_CAPABILITY]: options.discovery !== undefined,
    [STUDIO_EXTENSION_HOST_CAPABILITY]: modules,
    [STUDIO_EXTENSION_EDITORS_CAPABILITY]: modules,
    [STUDIO_SURFACE_PANELS_CAPABILITY]: modules,
    [STUDIO_SURFACE_SECRETS_CAPABILITY]: modules,
    [STUDIO_EXTENSION_UPLOAD_CAPABILITY]: modules && uploads,
    // Dictation's providers are the extensions'.
    [STUDIO_SPEECH_CAPABILITY]: options.modules?.speech() != null && uploads,
    [STUDIO_ENVIRONMENT_READINESS_CAPABILITY]: options.readiness !== undefined,
    [STUDIO_WINDOW_TICKETS_CAPABILITY]: environmentAccess !== undefined,
    [STUDIO_DEVICE_TICKETS_CAPABILITY]: environmentAccess?.deviceTicket !== undefined,
    [STUDIO_ENVIRONMENT_WORK_CAPABILITY]: options.work !== undefined,
    [STUDIO_ENVIRONMENT_LAUNCH_TOKENS_CAPABILITY]: options.launchTokens !== undefined,
    [STUDIO_ENVIRONMENT_TERMINAL_HOST_CAPABILITY]: options.terminalHost !== undefined,
    [STUDIO_ENVIRONMENT_MACHINE_CAPABILITY]: options.machine !== undefined,
    [STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY]: options.signIns !== undefined,
    [STUDIO_TERMINALS_CAPABILITY]: options.terminals !== undefined,
    [STUDIO_AGENT_RUNTIMES_CAPABILITY]: options.runtimes !== undefined,
    [STUDIO_AGENT_SETTINGS_CAPABILITY]: settings,
    [STUDIO_HELD_SETTINGS_CAPABILITY]: settings,
    [STUDIO_CUSTOM_AGENTS_CAPABILITY]: Boolean(agentSettings?.customAgents),
    [STUDIO_AGENT_REGISTRY_CAPABILITY]: Boolean(agentSettings?.customAgents),
    [STUDIO_MCP_SERVER_FORM_CAPABILITY]: agentSettings?.mcpServerForm !== undefined,
    [STUDIO_AGENT_SETUP_CAPABILITY]: agentSetup !== undefined,
    [STUDIO_KNOWLEDGE_BASE_CAPABILITY]: agentSetup?.knowledgeBases !== undefined,
    [STUDIO_NEW_CHAT_MEMORY_CAPABILITY]: agentSetup?.newChatMemory !== undefined,
    [STUDIO_CHAT_STORES_CAPABILITY]: options.chatStores !== undefined,
    [STUDIO_CONVERSATION_IMPORT_EVERY_AGENT_CAPABILITY]: options.chatStores !== undefined,
    [STUDIO_SHARES_CAPABILITY]: options.phoneReads !== undefined,
    [STUDIO_PULL_REQUEST_READS_CAPABILITY]: options.phoneReads !== undefined,
    [STUDIO_AGENT_SKILLS_CAPABILITY]: options.agentSkills !== undefined,
    [STUDIO_SCHEDULES_CAPABILITY]: options.schedules !== undefined,
    [STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY]: options.schedules !== undefined,
    [STUDIO_CHAT_LIFECYCLE_CAPABILITY]: chatLifecycle !== undefined,
    [STUDIO_CHAT_MOVE_CAPABILITY]: chatLifecycle?.move !== undefined,
    [STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY]: chatLifecycle?.regenerateTitle !== undefined,
    // A row's reading guards both a settle and a snooze, so it is said only where both are served.
    [STUDIO_CHAT_REST_SEEN_CAPABILITY]: chatLifecycle !== undefined && backend.followed?.settle !== undefined,
    [STUDIO_CHAT_TRANSFER_CAPABILITY]: options.chatTransfers !== undefined,
    [STUDIO_FILE_VIEWS_CAPABILITY]: options.fileViews !== undefined,
    [STUDIO_EDITOR_STATE_CAPABILITY]: options.fileViews !== undefined && options.editorStates !== undefined,
    [STUDIO_RESIDENTS_CAPABILITY]: options.residents !== undefined,
    [STUDIO_RESIDENT_COMPUTER_CAPABILITY]: options.residentComputer !== undefined,
    [STUDIO_AGENT_SURFACES_CAPABILITY]: options.agentSurfaces !== undefined,
    [STUDIO_AGENT_SECRETS_CAPABILITY]: options.agentSecrets !== undefined,
    [STUDIO_ARTIFACTS_CAPABILITY]: options.artifacts !== undefined,
    [STUDIO_PROJECTS_CAPABILITY]: options.projects !== undefined,
    [STUDIO_AGENT_SYNC_SETUP_CAPABILITY]: options.agentSetupMode !== undefined,
    [STUDIO_AGENT_SETUP_IMPORT_CAPABILITY]: options.agentSetupImport !== undefined,
    [STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY]: options.containerSetups !== undefined && uploads,
    [STUDIO_SHARED_PLACES_CAPABILITY]: options.sharedPlaces !== undefined,
    [STUDIO_HOME_MACHINE_CAPABILITY]: options.homeMachine !== undefined,
    [STUDIO_EXTENSIONS_CAPABILITY]: options.extensions !== undefined,
    [STUDIO_ACCESS_CAPABILITY]: options.access !== undefined,
    [STUDIO_WEB_DEVICES_CAPABILITY]: Boolean(options.webDevices?.()),
    [STUDIO_WEB_TAB_CAPABILITY]: Boolean(options.webTab?.()),
    [STUDIO_TAILNET_CAPABILITY]: options.tailnet !== undefined,
    [STUDIO_EXECUTION_HOSTS_CAPABILITY]: options.hosts !== undefined,
    // A terminal opens only where the chat surface was given a way to open one.
    [STUDIO_TERMINAL_HANDOFF_CAPABILITY]: chat?.terminalHandoff !== undefined,
    // An export is read only where the chat surface was given a reader.
    [STUDIO_CHAT_EXPORT_CAPABILITY]: chat?.exportSource !== undefined,
    // A file sent up with a session's message is kept only where there is a place for it.
    [STUDIO_SESSION_FILE_UPLOADS_CAPABILITY]: backend.followed?.keepFile !== undefined,
    // A chat's own container is made by the shell around this Studio, where it makes them.
    [STUDIO_CHAT_CONTAINERS_CAPABILITY]: backend.chatContainers === true,
    [STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY]: backend.watchContainerSetup !== undefined,
  }
}

export function createStudioRpcServer(options: StudioRpcServerOptions): StudioRpcServer {
  // A WSL distribution's: read once, the first time a welcome says it.
  let mountRoot: string | null | undefined
  const driveMountRoot = () => (mountRoot === undefined ? (mountRoot = readDriveMountRoot()) : mountRoot)
  const perClient = options.maxConnectionsPerClient ?? 8
  const chat = () => options.chat?.() ?? null
  const conversationCapabilities = studioRpcConversationCapabilities(options.backend)
  // This server's run: its router, and the receipts that router and the
  // services behind it keep in memory, live exactly as long. A client sends
  // a mutation whose receipt is kept only so again after a reconnect only to
  // the boot it sent it to.
  const bootId = randomUUID()
  const capabilities = () => {
    const surface = chat()
    const served = servedCapabilities(options, surface)
    return STUDIO_CAPABILITIES.filter(
      (capability) =>
        served[capability] !== false &&
        (surface !== null || !(STUDIO_CHAT_CAPABILITIES as readonly string[]).includes(capability)),
    )
  }
  const welcome = (): Omit<StudioWelcomeFrame, 't' | 'grant' | 'pairing'> => ({
    // What this machine's managed policy allows, for the clients to show.
    ...(welcomePolicy() ? { policy: welcomePolicy()! } : {}),
    protocolVersion: options.protocol?.protocolVersion ?? STUDIO_PROTOCOL_VERSION,
    minProtocolVersion: options.protocol?.minProtocolVersion ?? STUDIO_PROTOCOL_MIN_SUPPORTED,
    server: { name: STUDIO_PRODUCT_NAME, version: options.version },
    bootId,
    environment: {
      id: options.environmentId,
      hostKind: options.hostKind ?? 'local',
      os: platform(),
      arch: arch(),
      ...(options.hostKind === 'wsl' ? { driveMountRoot: driveMountRoot() } : {}),
    },
    capabilities: capabilities(),
    conversation: {
      protocolVersion: CONVERSATION_PROTOCOL_VERSION,
      minProtocolVersion: CONVERSATION_PROTOCOL_MIN_SUPPORTED,
      capabilities: conversationCapabilities,
    },
  })
  const router = createStudioRpcRouter({ ...options, chat, info: welcome })
  // What every connection is given, whichever way it came in.
  const served = { ...options, router, chat, welcome }
  // A revoked app's offers go at once, with its names: a later app that takes
  // one inherits nothing.
  const forgetRevoked = options.tools
    ? options.authenticator.onRevoked((clientId) => options.tools?.forgetClient(clientId))
    : null
  const attached = new Set<StudioRpcConnection>()
  let attachSequence = 0
  const listener: StudioRpcListener = createStudioRpcListener({
    dataDir: options.dataDir,
    version: options.version,
    ...(options.socketPath ? { socketPath: options.socketPath } : {}),
    ...(options.maxConnections ? { maxConnections: options.maxConnections } : {}),
    log: options.log,
    onConnectionsChanged: options.onConnectionsChanged,
    createConnection: (socket, connectionId, onClosed) =>
      createStudioRpcConnection({
        ...served,
        socket,
        connectionId,
        // Counted among the connections already authenticated as it; this one
        // has no client yet, so it is not among them.
        admitClient: (clientId) =>
          listener.connections().filter((connection) => connection.clientId() === clientId).length < perClient,
        onClosed,
      }),
  })
  return {
    ...listener,
    async stop(retryAfterMs = 1_000) {
      for (const connection of [...attached])
        connection.bye('shutting_down', copy.server.rpc.studioRpcServer.buildDogIsClosing, retryAfterMs)
      attached.clear()
      await listener.stop(retryAfterMs)
      router.close()
      forgetRevoked?.()
    },
    attach(stream, attachOptions) {
      const connection = createStudioRpcConnection({
        ...served,
        ...attachOptions,
        socket: stream,
        connectionId: `w${++attachSequence}`,
        onClosed: (closed) => {
          attached.delete(closed)
        },
      })
      if (!connection.isClosed()) attached.add(connection)
      return connection
    },
  }
}
