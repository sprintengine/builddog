import { loadMachinePolicy, machinePolicy, recordLoadedPolicy } from '../policy/machine-policy'
import { policyFeedSource } from '../../shared/policy/policy-limits'
import { createPanelOpenBudgets } from '../../../packages/extension-sdk/src/panels'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { machineSchedulesOf, withDefinedMachineSchedules } from '../../shared/machine-schedules'
import type { ConversationPromptHookAs } from '../../shared/conversation-runtime'
import { EXTENSION_PROMPT_INPUT_KINDS } from '../../../packages/extension-sdk/src/hooks'
import { backgroundWorkOf, quitStopsOf } from '../core/background-work'

import { SHELL_TOOLSETS, serverAutomationTools } from './shell-toolsets'
import { createAgentChangelistFeed } from '../../main/agent-changelist-feed'
import { listTerminalRoots } from '../../main/terminal-runtime'
import { createConversationPeekService } from '../../main/conversation-peek/service'
import { announceChangelistsChanged } from '../git/changelist-events'
import { getGitRepoWatch } from '../git/checkout-watch'
import { shellExtensionOpenOverControl } from '../extensions/extension-open-bridge'
import { shellHiddenPagesOverControl } from '../extensions/hidden-pages/hidden-page-bridge'
import type { AgentLaunchRequest, AgentLaunchResult } from '../../shared/agent-launch'
import { isRecord } from '../../shared/records'
import { applyGatewayLaunchTokenChanges, type LaunchTokenChange } from '../core/gateway-launch-tokens'
import type { StudioAgentTerminals } from '../core/studio-agent-terminals'
import type { StudioAgents } from '../core/studio-agent-services'
import { createTerminalPullRequests, type TerminalPullRequests } from '../../main/terminal-pull-requests'
import {
  getTerminalSessionById,
  listLiveTerminalSessions,
  notePullRequestRecordChanged,
} from '../../main/terminal-runtime'
import { setSessionPullRequestReader } from '../../main/terminal-session'
import { createTailnetTools, type TailnetToolsFrontDoor } from '../../main/automation/tailnet/tailnet-tools'
import { createConversationAttentionListener } from '../../main/conversation-attention'
import { setDiagnosticsLogName, writeDiagnosticLog } from '../../main/diagnostics-service'
import { GitHubTokenStore } from '../../main/github-token-store'
import { findPersonalTool } from '../../main/forge-cli-install'
import { resolveCliExecutable } from '../../main/cli-runtime-install'
import { agentSignInName } from '../../../packages/client-runtime/src/public'
import { getTerminalEnv } from '../../main/terminal-launch'
import type { SignIns } from '../machine/machine-sign-in'
import { buildLauncherMcpServer, usableLocalLauncherRef } from '../../main/integrations/launcher'
import { discoverAndBroadcastCliModels } from '../../main/model-discovery/discovery-pass'
import { detectCliMachines, readCliVersionAdvisories } from '../../main/cli-version-advisory-service'
import { powerActivity } from '../../main/power-activity'
import { readStudioEnvironmentId } from '../environment/environment-id'
import { learnedPlacesOf } from '../../shared/shared-places'
import { createTailnetNotifier } from '../../main/tailnet-notifications'
import { agentBrowserToolGate, agentBrowserToolsEnabledOnDisk } from '../../main/agent-browser-tools-store'
import { conversationSummaryPhase, conversationTurnInProgress } from '../../shared/conversation/phase'
import { STUDIO_MCP_SERVER_ID, STUDIO_MCP_SERVER_NAME } from '../../shared/product-identity'
import { meshListChanged, type MeshConnection, type MeshMachineReachability } from '../../shared/tailnet-mesh'
import { SERVER_EXIT } from '../bootstrap/envelope'
import type { RunningServer, ServerStart } from '../bootstrap/serve'
import { runShutdownLegs } from '../bootstrap/serve'
import { ControlRpcError, type ControlRpc } from '../bootstrap/control-rpc'
import { readPublicFile, type PublicFileReader } from '../extensions/catalogue/catalogue-fetch'
import { createStudioCore, StudioDataDirBusyError, StudioDataDirUnusableError } from '../core/studio-core'
import { studioBridgeScriptPath } from '../platform/studio-paths'
import { createStudioGateway, type StudioGateway } from '../core/studio-gateway'
import { WORKTREE_QUIT_WAIT_MS } from '../core/studio-worktree-pool'
import { createPluginTools } from '../../main/automation/plugin-tools'
import { createStudioRpc } from '../core/studio-rpc'
import { mirroredStudioUpdates, type StudioUpdateStart } from '../update/studio-updates'
import {
  STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  type StudioBrowserTab,
} from '../../../packages/studio-protocol/src/public'
import type { MessagePortLike } from '../ipc/port-duplex'
import { createStaticAppIdentity } from '../platform/app-identity'
import { installStudioPlatform, type StudioPlatform } from '../platform/platform'
import { createNodeStudioPaths } from '../platform/studio-paths'
import { chatAgentSetup } from '../platform/agent-setup-mode'
import { createRemoteShellBridge } from '../shell-bridge/remote'
import type { SecretCipher } from '../platform/secret-cipher'
import { createShellSecretCipher, meshSealedTokens } from '../shell-bridge/shell-cipher'
import { createServerGatewayBackends, launchSettingsGatewayDeps } from './gateway-backends'
import { provideServerChat } from './server-chat'
import {
  SERVER_EVENTS,
  SERVER_METHODS,
  SHELL_METHODS,
  type PowerHint,
  type ServerInfo,
  type ServerMirrorLaunchSettings,
  type ServerMirrorRegistry,
  type ServerMirrorState,
} from './server-methods'
import { createServerModules } from '../extensions/server-modules'
import { defaultUserModuleRoot } from '../../main/modules/user-module-registry'
import { createDesktopWslServers } from '../wsl/desktop-wsl-servers'
import { relayShellToolsets, sshRelayTarget } from '../wsl/wsl-tool-relay'
import { createWslMachineAccess } from '../wsl/wsl-machine-client'
import { WslSetupError } from '../../main/hosts/wsl-setup-error'
import type {
  StudioCliProbeAsk,
  StudioEnvironmentGitAsk,
  StudioEnvironmentRunAsk,
} from '../../../packages/studio-protocol/src/environment-access'
import { createShellEnvironmentClients } from './shell-environment-clients'
import { createMachineChatAttention } from './machine-chat-attention'
import type { EnvironmentEntry } from '../../shared/environments'
import { createShellComputerPort } from '../residents/shell-computer-port'
import type { AgentPhaseEvent } from '../../shared/agent-runtime'
import { residentsAvailability, residentsWorkWithChats } from '../../shared/residents'
import type { CliPermissionPreset } from '../../shared/cli-permission-preset'
import { residentsDefaultModel } from '../../shared/cli-model-catalog'
import { resolveAgentSpawnPermissionPreset } from '../../shared/launch-settings'
import { capPermissionPreset } from '../../shared/policy/policy-limits'
import type { ResidentReach } from '../residents/chat-tools'
import type { ResidentsComputerPort } from '../residents/computer-port'
import { createResidentsService, type ResidentsService } from '../residents/residents-service'
import { createContainerChatRows } from './container-chat-rows'
import {
  carriedMachineOfRoutes,
  createContainerRelay,
  type CarriedMachine,
  type CarriedServer,
} from './container-relay'
import { isEnvironmentId } from '../../../packages/studio-protocol/src/environment'
import { createChatContainerRequests } from './chat-container-requests'
import type { OwnSharedPlace } from '../places/shared-places-service'
import {
  parseChatContainerEntries,
  type ChatContainerAnswer,
  type ChatContainerEntry,
  type ContainerPlaceView,
} from '../../shared/containers'
import { readStudioEnv } from '../../shared/studio-env'
import { copy } from '../../shared/copy'

// The desktop's own Studio server, in a process of its own (phase 6 spec): the
// core, its gateway and owner socket, its window listener, and the module kernel with every module's server half, composed in a utility
// process the shell forked, and the terminals with their ptys and reporter
// (studio-agent-terminals.ts). What it asks of the shell (the keychain, a
// notification, the shell's part of a terminal agent's launch) goes over the
// control channel; what the shell needs of it (the workspace registry and
// launch settings it mirrors, the terminal list, the GitHub token) is
// answered there too.
//
// It takes the data directory's run lock with the desktop role, as main does
// in process: it is the app's own process tree, and a predecessor's lock is
// its to replace (the supervisor never forks while that predecessor lives).
//
// The gateway lists the core's tools and every automation tool, the terminal
// and agent families included; what acts on a screen is the shell's, offered
// as its toolsets (spec 6.3). Every terminal launch (`agent.launch`, a
// scheduled run, Resume in terminal, a tour's author) goes through the core's
// launch service, here.

export const startDesktopServer: ServerStart = async ({ envelope, rpc, log, requestExit }) => {
  // Its own diagnostics file, so two processes never append to one.
  setDiagnosticsLogName('diagnostics-server')
  // This machine's managed policy, read again here from the same source as
  // main read it, before anything that it governs starts. Main has already
  // stopped the app if it cannot be applied, so this throws only if the
  // policy changed in between, and then the server does not start either.
  await loadMachinePolicy({ packaged: envelope.paths.isPackaged })
  const bridge = createRemoteShellBridge(rpc)
  const cipher = createShellSecretCipher(bridge, {
    available: envelope.secrets.kind === 'shell' ? envelope.secrets.available : false,
  })

  const platform: StudioPlatform = {
    paths: createNodeStudioPaths({
      dataDir: envelope.dataDir,
      logsDir: envelope.logsDir,
      packaged: envelope.paths.isPackaged,
      resourcesDir: envelope.paths.resourcesDir,
      appRoot: envelope.paths.appPath,
    }),
    secrets: cipher,
    // A click on a notice goes where the notice names, which the shell
    // carries out: no closure crosses the channel.
    notifier: {
      notify: (notice) =>
        bridge.notify({
          key: notice.key,
          title: notice.title,
          ...(notice.body ? { body: notice.body } : {}),
          ...(notice.silent !== undefined ? { silent: notice.silent } : {}),
          ...(notice.activate ? { activate: notice.activate } : {}),
        }),
    },
    identity: createStaticAppIdentity({ version: envelope.app.version }),
  }
  installStudioPlatform(platform)

  // Hints from the shell (6.3): what windows show and whether one has focus.
  let anyWindowVisible = true
  let appFocused = false
  // The desktop's workspace windows open now; none until the shell says.
  let workspaceWindowIds: ReadonlySet<string> = new Set()
  rpc.on(SERVER_EVENTS.hintVisibility, (payload) => {
    const hint = payload as {
      anyWindowVisible?: unknown
      workspaceWindowIds?: unknown
    } | null
    anyWindowVisible = hint?.anyWindowVisible !== false
    if (Array.isArray(hint?.workspaceWindowIds))
      workspaceWindowIds = new Set(hint.workspaceWindowIds.filter((id): id is string => typeof id === 'string'))
  })
  rpc.on(SERVER_EVENTS.hintFocus, (payload) => {
    appFocused = (payload as { appFocused?: unknown })?.appFocused === true
    powerActivity.noteFocus(appFocused)
  })

  // The launch tokens the shell issued (its WSL terminal agents').
  rpc.on(SERVER_EVENTS.launchTokens, (payload) => {
    const update = payload as { reset?: boolean; changes?: LaunchTokenChange[] } | null
    // A reset names every live one: the rest the shell told before are revoked.
    applyGatewayLaunchTokenChanges('shell', {
      tokens: Array.isArray(update?.changes) ? update.changes : [],
      replace: update?.reset === true,
    })
  })

  let gateway: StudioGateway | null = null
  // The paired desktops, for the shell's environment registry (the mesh is this process's).
  const meshConnectionsView = (): MeshConnection[] => gateway?.mesh().listConnections() ?? []
  const meshReachabilityView = (): MeshMachineReachability[] => gateway?.mesh().getLiveState().reachability ?? []
  const whenAgentLaunchReady = async (): Promise<void> => {
    await Promise.all([gateway?.whenGatewayReady(), bridge.integrationsReady()])
  }

  // SSH machines (phase 8) and containers: main holds their sessions and
  // hands this process a port per relay stream it needs.
  const sshPorts = new Map<string, MessagePortLike>()
  const shellEnvironments = createShellEnvironmentClients({
    // Main may connect, install and start the machine's server first:
    // as long as a first install takes, not the control channel's default.
    open: (route, purpose, options) =>
      rpc
        .call<{ clientId: string; label: string }>(
          SHELL_METHODS.sshOpen,
          { key: route, purpose, ...(options?.running ? { running: true } : {}) },
          { timeoutMs: SSH_OPEN_TIMEOUT_MS },
        )
        .catch((error: unknown) => {
          if (error instanceof ControlRpcError && error.code === 'timeout')
            throw new Error(copy.server.desktop.desktopServer.theSSHMachineDidNot)
          throw error
        }),
    takePort: (clientId) => {
      const port = sshPorts.get(clientId) ?? null
      sshPorts.delete(clientId)
      return port
    },
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', source: 'workspace', title: 'SSH machine', message })
    },
  })
  rpc.on(SERVER_EVENTS.sshConnected, (payload) => {
    const key = (payload as { key?: unknown } | null)?.key
    if (typeof key === 'string' && /^ssh:[A-Za-z0-9_-]+$/u.test(key)) shellEnvironments.machineConnected(key)
  })
  // The chats of the chat containers this desktop made, for its paired
  // devices: followed on this process's owner connection to each container
  // while it runs, and kept from the last time it ran.
  const containerChatRows = createContainerChatRows({
    owner: (route) => shellEnvironments.owner(route),
    onConnected: (listener) => shellEnvironments.onConnected(listener),
    storePath: join(envelope.dataDir, 'chat-container-rows.json'),
    onChanged: () => gateway?.tellListChanged('conversations'),
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', source: 'workspace', title: 'Chat containers', message })
    },
  })
  // The chats on this desktop's own WSL distributions, SSH machines and
  // containers count as its own: followed on its owner connection to each
  // server while it lasts (machine-chat-attention.ts). Heard from as early as
  // the containers' rows are, so a machine that connects during the start is
  // not missed; the distributions are heard once the core runs them, below.
  const machineChatAttention = createMachineChatAttention({
    emit: (event) => rpc.emit(SERVER_EVENTS.attentionPhase, event),
    // A paired phone lists these chats from each server, and reads them again when told.
    onListMoved: () => gateway?.tellListChanged('conversations'),
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', source: 'workspace', title: 'Chat attention', message })
    },
  })
  shellEnvironments.onConnected((route) => {
    shellEnvironments.owner(route, { running: true }).then(
      ({ client }) => {
        // The long-lived agents say for themselves when they need the person (residents-service.ts).
        if (!client.supports(STUDIO_RESIDENT_COMPUTER_CAPABILITY)) machineChatAttention.follow(route, client)
      },
      (error: unknown) => {
        void writeDiagnosticLog({
          level: 'info',
          source: 'workspace',
          title: 'Chat attention',
          message: `The chats on ${route} were not followed: ${error instanceof Error ? error.message : String(error)}`,
        })
      },
    )
  })
  // Main's chat containers as it last said, for the agents' tools to tell one
  // that rests; and its containers made by hand, which only the relay reads.
  let chatContainerEntries: ChatContainerEntry[] = []
  let handMadeContainers: ChatContainerEntry[] = []
  rpc.on(SERVER_EVENTS.chatContainers, (payload) => {
    const entries = parseChatContainerEntries(payload)
    chatContainerEntries = entries.filter((entry) => entry.chat !== false)
    handMadeContainers = entries.filter((entry) => entry.chat === false)
    containerChatRows.setContainers(chatContainerEntries)
  })
  // The container whose server has this id, chat's own or made by hand. Each
  // id is what a container's own server said, and an agent there can drive
  // that server: an id that two containers share names neither, so a device
  // is never carried to the wrong one.
  const containerOf = (environmentId: string): ChatContainerEntry | null => {
    const named = [...chatContainerEntries, ...handMadeContainers].filter(
      (entry) => entry.environmentId === environmentId,
    )
    return named.length === 1 ? named[0]! : null
  }
  // This desktop's WSL distribution or SSH machine whose server has this id,
  // as main's registry of environments routes it; never a container.
  const carriedMachineOf = async (environmentId: string): Promise<CarriedMachine | null> => {
    const routes = await rpc.call<unknown>(SHELL_METHODS.environmentRoutes, { environmentId })
    const containers = new Set([...chatContainerEntries, ...handMadeContainers].map((entry) => entry.machine))
    return carriedMachineOfRoutes(Array.isArray(routes) ? routes : [], containers)
  }
  // Start a chat's container that rests, because its chat is used; main waits up to two minutes for its server.
  const startChatContainer = (machine: string) =>
    rpc
      .call<{ ok: true } | { ok: false; message: string }>(
        SHELL_METHODS.chatContainerStart,
        { machine },
        { timeoutMs: 150_000 },
      )
      .catch((error: unknown) => ({
        ok: false as const,
        message: copy.server.desktop.containerRelay.couldNotStart(
          error instanceof Error ? error.message : String(error),
        ),
      }))
  // The container that the person's long-lived agents share, which the shell makes, starts and stops.
  const residentsComputer = createShellComputerPort({
    rpc,
    environments: shellEnvironments,
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', source: 'agents', title: 'Long-lived agents', message })
    },
  })
  // A chat's own container is the shell's to make. A window's and the
  // phone's create and the agents' tools all go through this.
  const chatContainerRequests = createChatContainerRequests({
    ask: (request) =>
      rpc.call<ChatContainerAnswer>(SHELL_METHODS.chatContainerCreate, request, {
        timeoutMs: CHAT_CONTAINER_TIMEOUT_MS,
      }),
  })
  // The steps of a container being made, said by the shell, for the client that asked for it.
  rpc.on(SERVER_EVENTS.chatContainerSetup, (payload) => chatContainerRequests.setupSaid(payload))

  // The terminal agents' pull request marks (below), bound once the Studio
  // socket they are read over exists.
  let terminalPullRequests: TerminalPullRequests | null = null
  // Agent changelists: an agent's own list, holding exactly the lines it
  // wrote; every client's `git.changelistsChanged` stream hears each change.
  const agentChangelistFeed = createAgentChangelistFeed({
    userDataDir: envelope.dataDir,
    broadcast: (repoRoot) => announceChangelistsChanged(repoRoot),
  })
  // The GitHub token the skills and the shell's own readers use: sealed by the shell's keychain.
  const githubTokenStore = new GitHubTokenStore()
  let core: ReturnType<typeof createStudioCore>
  try {
    core = createStudioCore(platform, {
      // The public registry of agents is read through the system's proxy, as the catalogues are.
      readPublicFile: catalogueFilesThroughShell(rpc),
      // What the shell adds to the agents' skills and cards: its Trash. The
      // GitHub token is this process's own store's.
      agentSkills: {
        resolveGitHubToken: () => githubTokenStore.resolveToken(),
        trash: async (path) => {
          await rpc.call(SHELL_METHODS.trash, { path })
        },
      },
      // This desktop's Studio holds the marketplace, the CLI catalogue, the
      // extension scaffold and the hosted feeds; Studio's own plugin in a
      // workspace is the shell's, which installs it, and what is installed
      // changing is told to the clients following `extension.changed`.
      extensions: {
        studioPluginStatus: (workspaceRoot) => rpc.call(SHELL_METHODS.studioPluginStatus, { workspaceRoot }),
        changed: () => modules.hub.deliverChanged(),
      },
      // A chat an SSH machine holds is acted on there, on this process's own
      // client of that machine's Studio, over a stream main opens on its door.
      environmentClients: shellEnvironments,
      role: 'desktop',
      // What an extension's `send` may type into besides its own terminals is
      // what one of the desktop's workspace windows shows.
      liveWorkspaceWindowIds: () => workspaceWindowIds,
      // The person's Scheduled agents switch turns the scheduler on and off,
      // through the module kernel (modules/scheduled-agents-switch.ts).
      scheduledAgentsSwitch: 'modules',
      // The terminals run here; the shell prepares each agent's launch (its
      // plugin copy, MCP sync, skills, hook) over the bridge.
      terminalHost: {
        launchPreparation: bridge.launches,
        isAppFocused: () => appFocused,
        observers: {
          // Each agent's own changelist, holding exactly the lines it wrote.
          onAgentLaunched: (session) => agentChangelistFeed.onAgentLaunched(session),
          onAgentFileEdit: (input) => agentChangelistFeed.onAgentFileEdit(input),
          onAgentSessionExit: (session) => agentChangelistFeed.onAgentSessionExit(session),
          // Where each agent works and the tool calls that may have opened a
          // pull request, for its marks: read below, once the socket exists.
          onObservedCheckoutResolved: (session, resolution) =>
            terminalPullRequests?.noteCheckoutResolved(session, resolution),
          onAgentToolCall: (session, toolCall) => terminalPullRequests?.noteToolCall(session, toolCall),
        },
        // The git view re-reads a checkout an agent just worked in now,
        // rather than at the next fallback sweep.
        onCheckoutResolved: (facts) => {
          if (facts.gitRoot) getGitRepoWatch().noteActivity(facts.gitRoot)
        },
        // A pane popped out may take over a running terminal only while its
        // owner still has that terminal out there: the shell knows the pop-outs.
        mayAttach: (windowKey, sessionId) =>
          rpc.call<boolean>(SHELL_METHODS.terminalMayAttach, { windowKey, sessionId }).then(
            (may) => may !== false,
            () => true,
          ),
      },
      // A WSL distribution's chats run on a Studio server inside it (phase
      // 7) when the person turned that on for it, as in process. With the
      // switch off they take the per-process path, which fails in words:
      // the server is not started for anyone who did not ask for it while its migration, model
      // discovery and command catalog are unbuilt (spec section 14).
      wslServers: ({ readHostSettings }) =>
        createDesktopWslServers({
          readHostSettings,
          userDataDir: envelope.dataDir,
          app: { version: envelope.app.version, channel: envelope.app.channel },
          packaged: envelope.paths.isPackaged,
          resourcesDir: envelope.paths.resourcesDir,
          appRoot: envelope.paths.appPath,
          isDefaultProfile: envelope.paths.isPackaged && !readStudioEnv('BUILDDOG_USER_DATA_DIR')?.trim(),
          log: (message) => {
            void writeDiagnosticLog({ level: 'info', source: 'workspace', title: 'WSL server', message })
          },
        }),
      // A Claude chat's child is handed the gateway itself, through the
      // launcher the shell writes (decision R63), or this build's binary run
      // as Node when the launcher could not be written. A chat in a WSL
      // distribution runs on its own Studio there, with that Studio's gateway.
      resolveStudioMcpServer: async () => {
        await whenAgentLaunchReady()
        const launcher = usableLocalLauncherRef(homedir())
        const entry: { command: string; args: string[]; env: Record<string, string> } = launcher
          ? { ...buildLauncherMcpServer(launcher), env: { BUILDDOG_USER_DATA_DIR: envelope.dataDir } }
          : {
              command: envelope.paths.appExecPath,
              args: [studioBridgeScriptPath(platform.paths)],
              env: { ELECTRON_RUN_AS_NODE: '1', BUILDDOG_USER_DATA_DIR: envelope.dataDir },
            }
        return { id: STUDIO_MCP_SERVER_ID, name: STUDIO_MCP_SERVER_NAME, transport: 'stdio', ...entry }
      },
    })
  } catch (error) {
    if (error instanceof StudioDataDirBusyError) throw Object.assign(error, { exitCode: SERVER_EXIT.dataDirBusy })
    if (error instanceof StudioDataDirUnusableError) {
      throw Object.assign(error, { exitCode: SERVER_EXIT.dataDirUnusable })
    }
    throw error
  }
  // The core holds the directory now: say which policy this server runs
  // under, for `policy show`.
  void recordLoadedPolicy(envelope.dataDir)
  // The person's settings, and which of its chats this desktop's windows have
  // in front, go to each SSH machine and chat container that main says has
  // connected, on this process's own owner connection to it, as the core sends
  // them to its WSL distributions (person-settings-push.ts, shown-chats-push.ts).
  const followOwnedServer = core.followOwnedServer
  if (followOwnedServer)
    shellEnvironments.onConnected((route) => {
      shellEnvironments.owner(route, { running: true }).then(
        ({ client }) => followOwnedServer(route, client),
        (error: unknown) => {
          void writeDiagnosticLog({
            level: 'info',
            source: 'agents',
            title: 'Settings on other machines',
            message: `${route}: ${error instanceof Error ? error.message : String(error)}`,
          })
        },
      )
    })
  // The mesh store (the gateway's) opens its tokens as it is built; they are
  // opened ahead, from the database the core has just opened.
  await cipher.prime(meshSealedTokens(core.database))
  const { agentLaunchSettings, workspaceRegistry, workspaceSyncService, conversations } = core
  // The terminals and their agents: null only where no pty can start.
  const terminals = core.agentTerminals
  const launchAgent = (request: AgentLaunchRequest): Promise<AgentLaunchResult> =>
    terminals
      ? terminals.launchService.launch(request)
      : Promise.resolve({ ok: false, code: 'terminals_unavailable', message: TERMINALS_UNAVAILABLE })

  // The person's long-lived agents (server/residents), on the container that the shell holds.
  const residents = await openDesktopResidents(residentsComputer, {
    storePath: join(envelope.dataDir, 'residents.json'),
    settings: agentLaunchSettings,
    onPhase: (event) => rpc.emit(SERVER_EVENTS.attentionPhase, event),
    cipher,
    // Read once the agents ask, by when the gateway below is there.
    reach: {
      tools: () => gateway?.ownTools() ?? [],
      chatNamed: async (args) => (await gateway?.chatNamed(args)) ?? null,
    },
  })

  // OS notifications for pairing and reachability, only while no window has
  // focus; a click opens the Remote popover, which the shell does.
  let tailnetFrontDoor: TailnetToolsFrontDoor | null = null
  const tailnetNotifier = createTailnetNotifier({
    isAnyWindowFocused: () => appFocused,
    isEnabled: () => gateway?.getTailnetStatus().notifications ?? false,
    openRemote: () => void bridge.reveal.tab({ kind: 'remote' }),
    show: (notice) => bridge.notify({ ...notice, activate: { kind: 'remote' } }),
  })

  // A desktop's Studio is given its extensions above, so they are here.
  const extensions = core.extensions
  // not-copy: A desktop's server is always built with this, so only a programming mistake raises it.
  if (!extensions) throw new Error('A desktop’s BuildDog holds its extensions.')
  // `extension.open`'s window half, and an extension's `openPanel`'s: the
  // windows are the shell's, asked over the control channel (extension-open-bridge.ts).
  const extensionOpener = shellExtensionOpenOverControl(rpc)
  // Each extension's budget for its own `openPanel`; `extension.open` keeps budgets of its own.
  const panelOpenBudgets = createPanelOpenBudgets()
  const modules = createServerModules({
    platform,
    core,
    log,
    // The desktop's extensions are in the person's BuildDog folder, where its
    // windows and the extension SDK's tools put them.
    moduleRoot: defaultUserModuleRoot,
    place: () => ({ kind: 'desktop', machine: hostname().trim() }),
    hasWindows: true,
    extensionOpener,
    panelOpenBudgets,
    // The extensions' hidden pages run in the shell, in windows that nobody sees (hidden-page-bridge.ts).
    hiddenPageShell: shellHiddenPagesOverControl(rpc),
    // The catalogues are downloaded by the shell, through the system's proxy.
    readCatalogueFile: catalogueFilesThroughShell(rpc),
  })
  gateway = createStudioGateway(core, {
    chatContainers: {
      create: (input) => chatContainerRequests.create(input),
      // Each place's status script has 30 seconds, and they are asked together.
      entryOf: (machine) => chatContainerEntries.find((entry) => entry.machine === machine) ?? null,
      start: startChatContainer,
      chats: () => containerChatRows.list({ workspaces: true }),
      places: () =>
        rpc.call<ContainerPlaceView[]>(SHELL_METHODS.containerPlaces, {}, { timeoutMs: CONTAINER_PLACES_TIMEOUT_MS }),
    },
    // A chat's address is routed by the shell's environment registry, asked
    // each time: one registry, read where it is kept (environment-registry.ts).
    environmentRoutes: async (environmentId) => {
      const routes = await rpc.call<unknown>(SHELL_METHODS.environmentRoutes, { environmentId })
      return Array.isArray(routes) ? routes.filter((route): route is string => typeof route === 'string') : []
    },
    // The other machines, for `machine.list`: the registry's own list, asked each time.
    environmentList: async () => {
      const listed = await rpc.call<unknown>(SHELL_METHODS.environmentList, {})
      const entries = Array.isArray(listed) ? (listed as EnvironmentEntry[]) : []
      // The long-lived agents' container is no machine of the person's.
      return entries.filter(
        (entry) =>
          (entry.environmentId === null || entry.environmentId !== residents.environmentId()) &&
          !entry.descriptor?.capabilities.includes(STUDIO_RESIDENT_COMPUTER_CAPABILITY),
      )
    },
    // An agent that starts a chat hears back from it, as one that launches a
    // terminal agent does.
    ...(terminals
      ? {
          linkLaunchedAgent: (link) => terminals.launchNotices.link(link),
          dismissLaunchNotice: (sessionId, chat) => terminals.launchNotices.dismiss(sessionId, chat),
        }
      : {}),
    // The shell's notifications; windows follow these on the Studio protocol
    // (`tailnet.changed`, `mesh.changed`).
    onTailnetEvent: (payload) => {
      tailnetNotifier.onTailnetEvent(payload)
    },
    onMeshEvent: (event) => {
      tailnetNotifier.onMeshEvent(event)
      if (meshListChanged(event)) rpc.emit(SERVER_EVENTS.mirrorMeshConnections, meshConnectionsView())
      if (meshListChanged(event) || event.kind === 'machine-reachability')
        rpc.emit(SERVER_EVENTS.mirrorMeshReachability, meshReachabilityView())
    },
    hasWindow: () => anyWindowVisible,
    resolveModuleTools: () => modules.mcpTools(),
    isModuleEnabled: (moduleId) => modules.isEnabled(moduleId),
    // The shell offers what acts on a screen or a terminal (6.3): an agent's
    // first list waits for them, as in process it waits for the browser.
    // Not the browser while the person has it switched off: the shell does not
    // offer it then, and the setting is read from the profile when the first
    // list comes, since the shell's copy is in another process.
    expectShellToolsets: agentBrowserToolGate(() => agentBrowserToolsEnabledOnDisk(envelope.dataDir)).expectedToolsets(
      SHELL_TOOLSETS,
    ),
    appTools: (coreTools) => [
      ...coreTools,
      ...serverAutomationTools(
        createServerGatewayBackends({
          getWorkspaceSyncSnapshot: () => workspaceSyncService.getSnapshot(),
          // The terminals are this process's: `terminal.*` and `agent.*`
          // launch and read them here.
          listTerminalSessions: () => terminals?.runtime.sessions.listTerminals() ?? [],
          ...(terminals
            ? {
                readTerminalOutputTail: (sessionId: string, options: { maxBytes: number; since?: string }) =>
                  terminals.runtime.readTerminalOutputTail(sessionId, options),
                linkLaunchedAgent: (link: Parameters<typeof terminals.launchNotices.link>[0]) =>
                  terminals.launchNotices.link(link),
              }
            : {}),
          launchAgent: (request) => launchAgent(request),
          resolveAgentPermissionPreset: core.resolveAgentPermissionPreset,
          agentStarterOf: core.agentStarterOf,
          getScheduledAgents: () => modules.scheduledAgents(),
          ...withDefinedMachineSchedules(machineSchedulesOf(core)),
          ...launchSettingsGatewayDeps(agentLaunchSettings),
          readMarketplaceRegistry: (input) => extensions.marketplace.read(input),
        }),
      ),
      // `extension.*`: what every server that hosts extensions offers its
      // agents (extension-agent-tools.ts). Here a panel or an editor that
      // `extension.open` names is shown by the shell's window, asked over the
      // control channel. `plugin.*`: the plugin sources that the Extensions
      // door lists, this Studio's own.
      ...modules.agentTools,
      ...createPluginTools({
        listSources: () => core.agents.skills.skills.listSources(),
        getScan: (input) => core.agents.skills.skills.getScan(input),
      }),
      ...createTailnetTools({ resolveTailnet: () => tailnetFrontDoor }),
    ],
  })
  tailnetFrontDoor = gateway
  // A paired device that opens one of these chats, or the owner's own device
  // that opens a container made by hand, a WSL distribution or an SSH machine
  // of this desktop's, is carried to the server there, which admits it on this
  // desktop's word (container-relay.ts). A distribution's server is this
  // process's own, held by the WSL manager; an SSH machine's is reached
  // through main. Neither is started for a device: `current` never starts a
  // distribution's server, and main opens an SSH machine's doors for this only
  // while it is connected.
  const wslManager = core.wslServers?.manager ?? null
  const runningServer = async (machine: CarriedMachine): Promise<CarriedServer | null> => {
    if (machine.kind === 'wsl') {
      // The raw owner connection, whose welcome names the distribution's own server.
      const connection = wslManager?.current(machine.distro) ?? null
      if (!connection || connection.owner.state === 'closed') return null
      return {
        owner: connection.owner,
        open: async () => {
          const now = wslManager?.current(machine.distro) ?? null
          if (!now) throw new Error(copy.server.desktop.containerRelay.notRunning)
          return now.open('ws')
        },
      }
    }
    const route = `ssh:${machine.machine}`
    try {
      const { client } = await shellEnvironments.owner(route, { running: true })
      return { owner: client, open: () => shellEnvironments.openWindowStream(route) }
    } catch (error) {
      void writeDiagnosticLog({
        level: 'info',
        source: 'workspace',
        title: 'SSH machine',
        message: `A paired device was not carried to ${route}: ${error instanceof Error ? error.message : String(error)}`,
      })
      return null
    }
  }
  gateway.linkContainers(
    createContainerRelay({
      containerOf,
      machineOf: carriedMachineOf,
      running: runningServer,
      start: (machine) =>
        handMadeContainers.some((entry) => entry.machine === machine && entry.residents)
          ? residentsComputer.startForDevice()
          : startChatContainer(machine),
      owner: (route) => shellEnvironments.owner(route),
      openWindowStream: (route) => shellEnvironments.openWindowStream(route),
      used: (machine) => rpc.emit(SERVER_EVENTS.chatContainerUsed, { machine }),
    }),
  )
  // A chat agent in WSL reaches its own server's gateway: the shell's six
  // toolsets are offered there too, and run through this registry, and so
  // are this server's own core tools of the families that the WSL server
  // cannot serve (phase 7). The tools of this desktop's extensions are not:
  // the WSL server runs its own.
  const wslServers = core.wslServers
  if (wslServers)
    relayShellToolsets({
      onConnected: (listener) => wslServers.onConnected(listener),
      registry: gateway.clientTools,
      gateway,
      log: (message) => {
        void writeDiagnosticLog({ level: 'info', source: 'workspace', title: 'WSL server', message })
      },
    })
  // An SSH machine's agents get the desktop's browser (phase 8),
  // offered while this process's owner connection to that machine's server
  // lasts, each time main says it connected.
  relayShellToolsets({
    onConnected: (listener) =>
      void shellEnvironments.onConnected((route) => {
        shellEnvironments.owner(route).then(
          ({ client, label }) => {
            // The long-lived agents have a browser of their own, and never the person's.
            if (client.supports(STUDIO_RESIDENT_COMPUTER_CAPABILITY)) return
            listener(
              sshRelayTarget({ route, name: label, owner: client, open: () => shellEnvironments.openStudio(route) }),
            )
          },
          (error: unknown) => {
            void writeDiagnosticLog({
              level: 'info',
              source: 'workspace',
              title: 'SSH machine',
              message: `The desktop's tools could not be offered to ${route}: ${error instanceof Error ? error.message : String(error)}`,
            })
          },
        )
      }),
    registry: gateway.clientTools,
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', source: 'workspace', title: 'SSH machine', message })
    },
  })
  // This desktop updates itself through the app updater, which is the
  // shell's: its state is mirrored here, and an update is begun there.
  const desktopUpdates = mirroredStudioUpdates(async (input) => {
    const started = await rpc.call<StudioUpdateStart>(SHELL_METHODS.updateStart, input).catch((error: unknown) => ({
      ok: false as const,
      message: copy.server.desktop.desktopServer.theUpdateCouldNotBe(
        error instanceof Error ? error.message : String(error),
      ),
    }))
    return started && typeof started === 'object' && 'ok' in started
      ? started
      : { ok: false, message: copy.server.desktop.desktopServer.theUpdateCouldNotBe2 }
  })
  rpc.on(SERVER_EVENTS.updateState, (payload) => desktopUpdates.mirror(payload))
  // The peek card (a hover on a chat row or an agent tab): a terminal agent's
  // captured prompts, or a chat's first message and newest turn, never the
  // whole transcript.
  const conversationPeek = createConversationPeekService({
    readSessionState: async (sessionId) => terminals?.runtime.readConversationPeekSessionState(sessionId) ?? null,
    readConversationEvents: async (sessionId) => {
      const listed = core.conversations.listSessions()
      const summary = listed.ok ? listed.sessions.find((session) => session.sessionId === sessionId) : undefined
      if (!summary) return null
      const workspaceRoot = core.workspaceRegistry.getRecord(summary.workspaceId)?.folderPath
      if (!workspaceRoot) return []
      return core.conversations
        .readPeekTranscript({ workspaceRoot, workspaceId: summary.workspaceId, agentId: summary.agentId })
        .catch(() => [])
    },
  })
  let signInTable: SignIns | null = null
  const studioRpc = createStudioRpc(core, gateway, {
    containerChats: { list: (options) => containerChatRows.list(options) },
    residents,
    // A chat's own container is the shell's to make.
    chatContainers: chatContainerRequests,
    // The peek card and a pull request refresh, where the sessions run: here.
    terminalAgents: {
      peek: (sessionId) => conversationPeek.readConversationPeek(sessionId),
      refreshPullRequests: async (sessionId) => terminalPullRequests?.refreshForSession(sessionId) ?? false,
    },
    updates: desktopUpdates.updates,
    // The built-in browser is the shell's: its tabs are listed and closed there.
    browserTabs: {
      list: () => rpc.call<StudioBrowserTab[]>(SHELL_METHODS.browserTabsList, {}),
      close: async (tabId) => (await rpc.call<boolean>(SHELL_METHODS.browserTabsClose, { tabId })) === true,
    },
    modules: modules.hub,
    // The files on this disk move to the Trash through the shell, which has
    // one (`shell.trash`); a logo is served at its own bytes, as this process
    // has no image codec.
    fileSystemShell: {
      trash: async (path) => {
        await rpc.call(SHELL_METHODS.trash, { path })
      },
    },
    githubTokens: githubTokenStore,
    // A forge tool's browser sign-in for first-run setup, which covers the
    // window, so no terminal is there to run it in. A login starts with the
    // environment that an agent does, so it has the login shell's PATH.
    signIns: () =>
      import('../machine/machine-sign-in').then(
        ({ createSignIns }) =>
          (signInTable ??= createSignIns({
            // An agent's CLI is found where its chats find it, a launcher on
            // Windows included; any other tool is found on the login PATH.
            resolve: async (binary, cli) =>
              (agentSignInName(cli) ? (await resolveCliExecutable(cli).catch(() => null))?.path : null) ??
              findPersonalTool(binary),
            env: getTerminalEnv,
          })),
      ),
    // This desktop's own places, as main's registry of places says them.
    ownPlaces: (listener) =>
      rpc.on(SERVER_EVENTS.ownPlaces, (payload) =>
        listener(Array.isArray(payload) ? (payload as OwnSharedPlace[]) : []),
      ),
    // The containers made by hand, WSL distributions and SSH machines on the
    // owner's other desktops, for main to reach through those desktops.
    learnedPlaces: (shared) =>
      rpc.emit(SERVER_EVENTS.learnedPlaces, learnedPlacesOf(shared, readStudioEnvironmentId(envelope.dataDir))),
    forgottenPlace: (placeId) => rpc.emit(SERVER_EVENTS.forgottenPlace, placeId),
    // The agents' setup chosen again: main holds it too, and moves BuildDog's own entries.
    // A terminal chat that still runs in the global folders keeps them until quit.
    agentSetupChosen: (setup, previous) =>
      rpc.emit(SERVER_EVENTS.agentSetupChosen, {
        setup,
        previous,
        globalChatsRunning: listLiveTerminalSessions().some(
          (session) => session.kind === 'agent' && chatAgentSetup(session) === 'global',
        ),
      }),
    // The agents' setups read or taken again: main sends what changed into the chats' containers.
    agentSetupsChanged: () => rpc.emit(SERVER_EVENTS.agentSetupsChanged, {}),
  })
  const domains = provideServerChat({
    core,
    gateway,
    studioRpc,
    // Resume in terminal: the core's, launched here.
    terminalHandoff: (input) =>
      terminals ? terminals.handoff.handoff(input) : Promise.resolve({ ok: false, message: TERMINALS_UNAVAILABLE }),
  })
  modules.load(gateway)

  // A chat's or a terminal agent's phase, for the shell's dock badge,
  // banners, keep-awake and tours.
  conversations.onEvent(
    createConversationAttentionListener({
      onAgentPhase: (event) => rpc.emit(SERVER_EVENTS.attentionPhase, event),
    }),
  )
  terminals?.runtime.registerAgentPhaseListener((event) => rpc.emit(SERVER_EVENTS.attentionPhase, event))
  // A WSL distribution's chats, on the core's owner connection to its server.
  core.wslServers?.onConnected((connection) =>
    machineChatAttention.follow(`wsl:${connection.distro}`, connection.owner),
  )
  // The shell's own readers of the terminals (tours, keep-awake, the tray, a
  // quit's count) read this list, sent whole on every change.
  const sendTerminalSessions = () =>
    rpc.emit(SERVER_EVENTS.terminalSessions, terminals?.runtime.sessions.listTerminals() ?? [])
  terminals?.runtime.subscribeSessionsChanged(sendTerminalSessions)
  serveShellTerminalRequests(rpc, terminals, launchAgent)
  serveShellAgentRequests(rpc, core.agents)
  // The terminal agents' pull request marks, read from this process's record
  // over a connection of its own, as every client reads them.
  terminalPullRequests = terminals
    ? createTerminalPullRequests({
        transport: studioRpc.shellTransport(),
        version: envelope.app.version,
        sessions: { list: () => listLiveTerminalSessions(), get: (sessionId) => getTerminalSessionById(sessionId) },
        onListsChanged: (affects) => notePullRequestRecordChanged(affects),
        log: (message) => {
          void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Terminal pull requests', message })
        },
      })
    : null
  if (terminalPullRequests) {
    const marks = terminalPullRequests
    setSessionPullRequestReader((session) => marks.listForSession(session))
  }

  // What the shell mirrors (6.3, ServerStateMirror), pushed as it changes.
  const registryView = (): ServerMirrorRegistry => ({
    state: workspaceRegistry.getState(),
    snapshot: workspaceSyncService.getSnapshot(),
  })
  const launchSettingsView = (): ServerMirrorLaunchSettings => ({
    settings: agentLaunchSettings.get(),
    record: agentLaunchSettings.getRecord(),
  })
  workspaceRegistry.subscribe(() => rpc.emit(SERVER_EVENTS.mirrorRegistry, registryView()))
  workspaceSyncService.subscribeEvents((event) => rpc.emit(SERVER_EVENTS.mirrorWorkspaceEvent, event))
  // A paired desktop this Studio stops driving, whoever asked (Settings, the
  // account menu, another client on the protocol): the shell, which knows
  // every route, decides what goes with it and records it here
  // (`SERVER_METHODS.forgetMachineChats`).
  gateway?.mesh().onConnectionRemoved((removed) => rpc.emit(SERVER_EVENTS.meshConnectionRemoved, removed))
  agentLaunchSettings.subscribe(() => rpc.emit(SERVER_EVENTS.mirrorLaunchSettings, launchSettingsView()))
  const handlers = serveShellRequests({
    rpc,
    mirror: (): ServerMirrorState => ({
      ...registryView(),
      launchSettings: launchSettingsView(),
      meshConnections: meshConnectionsView(),
      meshReachability: meshReachabilityView(),
    }),
    core,
    githubTokenStore,
    modules,
    studioRpc,
    gateway,
    envelope,
    cipherKind: envelope.secrets.kind,
  })

  // Power: the idle sweep and the scheduler read this process's activity, so
  // the shell's power and focus events are replayed into it; waking also
  // re-checks every paired machine, as in process.
  rpc.on(SERVER_EVENTS.hintPower, (payload) => {
    const hint = (payload as { event?: PowerHint } | null)?.event
    if (hint === 'suspend') powerActivity.noteSuspend()
    if (hint === 'resume') powerActivity.noteResume()
    if (hint === 'lock' || hint === 'unlock') powerActivity.noteScreenLocked(hint === 'lock')
    if (hint === 'battery' || hint === 'ac') powerActivity.noteBattery(hint === 'battery')
    if (hint === 'resume' || hint === 'unlock') gateway?.mesh().onWake()
  })
  rpc.on(SERVER_EVENTS.conversationIdleThreshold, (payload) => core.conversationOwner.setIdleThresholdMs(payload))

  // The launch tokens the shell issued (its WSL terminal agents'), before the
  // socket their bridges reconnect to is back: a bridge that connects first
  // is proven, not left unattributed until the shell's push after ready.
  const liveTokens = await rpc.call<LaunchTokenChange[]>(SHELL_METHODS.liveLaunchTokens).catch(() => [])
  applyGatewayLaunchTokenChanges('shell', { tokens: Array.isArray(liveTokens) ? liveTokens : [] })

  // Listening: the gateway, the owner socket, the module startup hooks.
  const status = await gateway.initialize()
  void studioRpc
    .start()
    .then(() => terminalPullRequests?.start())
    .catch(() => undefined)
  sendTerminalSessions()
  modules.startup()
  residents.start()
  // The boot pass of model discovery runs where its cache lives, a little
  // after start, so its probes do not compete with the window's first paint.
  const discoveryTimer = setTimeout(() => {
    void discoverAndBroadcastCliModels().catch(() => undefined)
  }, BOOT_MODEL_DISCOVERY_DELAY_MS)
  discoveryTimer.unref()

  const running: RunningServer = {
    environmentId: readStudioEnvironmentId(envelope.dataDir),
    gatewaySocket: status.running ? status.socketPath : null,
    tailnetBound: null,
    attachClient(attach, port) {
      if (!port) return
      if (attach.kind === 'ssh-stream') {
        // Taken by the `shell.ssh.open` answer that names this client id; one
        // nobody takes (its call gave up) is closed, so the machine's stream
        // does not stay open behind it.
        const sshPort = port as MessagePortLike
        sshPorts.set(attach.clientId, sshPort)
        setTimeout(() => {
          if (sshPorts.get(attach.clientId) !== sshPort) return
          sshPorts.delete(attach.clientId)
          sshPort.close()
        }, SSH_PORT_UNCLAIMED_MS).unref?.()
        return
      }
      if (attach.kind === 'shell') {
        // The shell's own protocol connection: answered with its ticket by the
        // `studio.connect-shell` request that follows on the same channel.
        handlers.pendingConnections.set(attach.clientId, port as MessagePortLike)
      }
    },
    async stop({ drain, onLeg }) {
      clearTimeout(discoveryTimer)
      // A sign-in still waiting on a person ends with the server.
      signInTable?.stopAll()
      containerChatRows.close()
      machineChatAttention.close()
      await residents.close()
      // not-copy-block: Shutdown legs are named for the log and matched by name against the urgent set below.
      const legs: Array<readonly [string, () => unknown]> = [
        // First, while every chat still works: the chats and sub-agents that
        // the quit cuts short are written down, to be sent on after the restart.
        ['stopped work', () => core.usageLimitResumes.recordRestart()],
        ['modules (begin)', () => modules.shutdownBegin()],
        // A child's notices are kept for the next run.
        ['launch notices', () => terminals?.launchNotices.freeze()],
        ['terminal pull requests', () => terminalPullRequests?.stop()],
        ['local app socket', () => studioRpc.stop()],
        ['automations', () => gateway?.shutdown()],
        // With the new work: an install the quit cuts short is not recorded,
        // so its worktree installs again at its next lease, and an agent
        // waiting on it is not started on the way out. Each runs as a process
        // group of its own, which nothing else would end.
        ['dependency installs', () => core.worktrees.installer.shutdown({ waitMs: WORKTREE_QUIT_WAIT_MS })],
        ['workspace registry', () => workspaceSyncService.flush()],
        // What a person would miss most: every chat's buffered transcript.
        ['chat transcripts', () => core.conversationOwner.flushTranscripts()],
        // The reporter stops hearing frames, and every pty ends with its
        // painted screen kept for the next run.
        ['agent state', () => terminals?.stopAgentState()],
        ['terminals', () => terminals?.shutdown()],
        ['chats', () => core.conversationOwner.shutdown()],
        // After the chats: a pull request a turn opened on the way out is
        // written down, and the watch's timers stop.
        [
          'pull requests',
          async () => {
            await core.pullRequests.flush()
            core.pullRequests.dispose()
          },
        ],
        // The servers the Studio started (Run again) stop with it: left
        // running, nothing would be left to stop them from.
        [
          'local servers',
          async () => {
            await core.localServers.flush()
            await core.localServers.dispose()
          },
        ],
        // A lease or return in flight finishes its write, and each pool's
        // container lock is given up so another Studio can take it over.
        // Within the shell's drain budget, so the legs after it still run.
        [
          'worktree pool',
          () => {
            core.worktrees.stopSweeps()
            return core.worktrees.pool.shutdown({ waitMs: WORKTREE_QUIT_WAIT_MS })
          },
        ],
        ['command lists', () => domains.conversationCommands.dispose()],
        ['workspace registry (final)', () => workspaceSyncService.flush()],
        ['modules', () => modules.shutdown()],
        // Last of the stores: what they queued is committed, and its close
        // folds the WAL back into the database.
        ['database', () => core.database.close()],
        ['data directory', () => core.dataDirLock?.release()],
      ]
      // A lost parent: nothing can be shown, so only what cannot be lost runs.
      // not-copy: The names of shutdown legs, which code matches against the legs above.
      const urgent = new Set([
        'stopped work',
        'dependency installs',
        'chat transcripts',
        'terminals',
        'pull requests',
        'local servers',
        'workspace registry (final)',
        'database',
        'data directory',
      ])
      await runShutdownLegs(drain ? legs : legs.filter(([name]) => urgent.has(name)), onLeg)
    },
  }
  // The desktop that owns this directory wins it back only by restarting this
  // server; a lock taken by anyone else means leave now (a second writer).
  const lockWatch = setInterval(() => {
    if (core.dataDirLock?.isHeld() !== false) return
    clearInterval(lockWatch)
    // not-copy: A stop reason, which goes only to the server's log.
    requestExit(SERVER_EXIT.dataDirBusy, 'Another BuildDog took this data directory; stopping.')
  }, 1_000)
  lockWatch.unref()
  void writeDiagnosticLog({
    level: 'info',
    source: 'workspace',
    title: 'BuildDog server started',
    message: `BuildDog server ${envelope.app.version} serving ${envelope.dataDir} (pid ${process.pid}).`,
  }).catch(() => undefined)
  return running
}

/** The long-lived agents: on by the switch and the policy as they stand. */
async function openDesktopResidents(
  computer: ResidentsComputerPort,
  input: {
    storePath: string
    settings: ReturnType<typeof createStudioCore>['agentLaunchSettings']
    onPhase: (event: AgentPhaseEvent) => void
    cipher: SecretCipher
    reach: Pick<ResidentReach, 'tools' | 'chatNamed'>
  },
): Promise<ResidentsService> {
  const { settings } = input
  const ceiling = (): CliPermissionPreset => capPermissionPreset(machinePolicy(), 'auto')
  const service = await createResidentsService({
    computer,
    storePath: input.storePath,
    availability: () => residentsAvailability(machinePolicy(), settings.get().residents),
    model: () => settings.get().residents?.model ?? null,
    onPhase: input.onPhase,
    cipher: input.cipher,
    workWithChats: () => residentsWorkWithChats(machinePolicy(), settings.get().residents),
    reach: {
      ...input.reach,
      ceiling,
      defaultCli: () => residentsDefaultModel({}).cli,
      // The person's own choice for that CLI where it is stricter. One that leaves it to the CLI's configuration
      // might be full access there, so it is held to asking.
      startsAt(cli) {
        const chosen = resolveAgentSpawnPermissionPreset(settings.get(), cli)
        return chosen === 'manual' || chosen === 'none' ? 'manual' : ceiling()
      },
    },
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', source: 'agents', title: 'Long-lived agents', message })
    },
  })
  settings.subscribe(() => service.availabilityChanged())
  powerActivity.onResume(() => service.wokeUp())
  return service
}

const BOOT_MODEL_DISCOVERY_DELAY_MS = 10_000

const TERMINALS_UNAVAILABLE = copy.server.desktop.desktopServer.terminalsCannotStartOnThis

/**
 * What the shell asks of the terminals, which are this process's: a terminal
 * agent it starts (a tour's new author), a question typed into one, Compact on
 * an agent tab, and what the peek card reads.
 */
function serveShellTerminalRequests(
  rpc: Parameters<ServerStart>[0]['rpc'],
  terminals: StudioAgentTerminals | null,
  launchAgent: (request: AgentLaunchRequest) => Promise<AgentLaunchResult>,
): void {
  rpc.handle(SERVER_METHODS.agentLaunch, (params) => {
    // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
    if (!isRecord(params) || typeof params.workspaceId !== 'string') throw new Error('A launch names its workspace.')
    return launchAgent(params as AgentLaunchRequest)
  })
  rpc.handle(SERVER_METHODS.terminalWrite, (params) => {
    const input = params as { sessionId?: unknown; data?: unknown } | null
    if (typeof input?.sessionId === 'string' && typeof input.data === 'string')
      terminals?.runtime.sessions.writeTerminal(input.sessionId, input.data)
  })
  rpc.handle(SERVER_METHODS.terminalHookPrompt, (params) => {
    const input = params as { sessionId?: unknown; text?: unknown; hookAs?: unknown } | null
    const hookAs = input?.hookAs as { inputKind?: unknown; from?: unknown } | undefined
    if (
      typeof input?.sessionId !== 'string' ||
      typeof input.text !== 'string' ||
      !(EXTENSION_PROMPT_INPUT_KINDS as readonly unknown[]).includes(hookAs?.inputKind) ||
      !['studio', 'extension', 'agent'].includes(String(hookAs?.from))
    )
      // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
      throw new Error('A prompt to hook names its session, its text and what it is.')
    if (!terminals) return { ok: true, text: input.text }
    return terminals.hookPrompt(input.sessionId, input.text, hookAs as Omit<ConversationPromptHookAs, 'starter'>)
  })
}

/**
 * The agent CLIs are the core's: the shell times the boot's detection and the
 * hourly version comparison, which run here.
 */
function serveShellAgentRequests(rpc: Parameters<ServerStart>[0]['rpc'], agents: StudioAgents): void {
  rpc.handle(SERVER_METHODS.cliDetect, (params) => {
    const which = (params as { which?: unknown } | null)?.which
    return detectCliMachines({ which: which === 'wsl' ? 'wsl' : 'local' })
  })
  rpc.handle(SERVER_METHODS.cliVersionsRefresh, () => readCliVersionAdvisories())
  // The hourly check of the skill sources reads each source's repository on
  // GitHub. A managed policy that switches the skill sources feed off stops
  // it too, so that nothing about the sources is read in the background.
  rpc.handle(SERVER_METHODS.skillSourcesCheck, async () => {
    if (policyFeedSource(machinePolicy(), 'skillSources').kind === 'off') return
    await agents.skills.skills.checkSourceUpdates()
  })
}

/** How long main may take to open an SSH machine's stream: a first connect may install and start its server. */
const SSH_OPEN_TIMEOUT_MS = 20 * 60_000
/** A chat's container: the image built on a place's first one, the clone, and the chat started in it. */
const CHAT_CONTAINER_TIMEOUT_MS = 50 * 60_000
/** How long the shell has to say where containers can be made. */
const CONTAINER_PLACES_TIMEOUT_MS = 90_000
/** An SSH stream's port that no `shell.ssh.open` answer claims within this is closed. */
const SSH_PORT_UNCLAIMED_MS = 10_000

function serveShellRequests(deps: {
  rpc: Parameters<ServerStart>[0]['rpc']
  mirror: () => ServerMirrorState
  core: ReturnType<typeof createStudioCore>
  githubTokenStore: GitHubTokenStore
  modules: ReturnType<typeof createServerModules>
  studioRpc: ReturnType<typeof createStudioRpc>
  gateway: StudioGateway
  envelope: Parameters<ServerStart>[0]['envelope']
  cipherKind: 'shell' | 'key-file'
}): { pendingConnections: Map<string, MessagePortLike> } {
  const { rpc, core } = deps
  // A port that arrived for a connection, until its request takes it: a chat
  // view's, or the shell's, which only `studio.connect-shell` may take.
  const pendingConnections = new Map<string, MessagePortLike>()
  const startedAt = Date.now()
  rpc.handle(SERVER_METHODS.mirrorSnapshot, () => deps.mirror())
  rpc.handle(SERVER_METHODS.updateWorkspaceAgent, (params) => {
    const input = params as { workspaceId: string; agentId: string; patch: unknown; actor?: string; stamp?: number }
    return core.workspaceSyncService.updateWorkspaceAgent(
      input.workspaceId,
      input.agentId,
      input.patch as never,
      (input.actor ?? 'system') as never,
      ...(typeof input.stamp === 'number' ? [input.stamp] : []),
    )
  })
  rpc.handle(SERVER_METHODS.forgetMachineChats, (params) => {
    const input = params as { route?: unknown; environmentIds?: unknown; removalId?: unknown } | null
    const environmentIds = Array.isArray(input?.environmentIds) ? input.environmentIds : []
    return core.workspaceSyncService.forgetChatViews(
      typeof input?.route === 'string' ? input.route : '',
      environmentIds.filter((id): id is string => typeof id === 'string'),
      'system',
      typeof input?.removalId === 'string' ? input.removalId : undefined,
    )
  })
  rpc.handle(SERVER_METHODS.githubToken, (params) => {
    const input = params as { op?: string; token?: unknown; explicit?: unknown } | null
    switch (input?.op) {
      case 'status':
        return deps.githubTokenStore.getStatus()
      case 'resolve':
        return deps.githubTokenStore.resolveToken(typeof input.explicit === 'string' ? input.explicit : null)
      case 'read':
        return deps.githubTokenStore.readToken()
      case 'write':
        return deps.githubTokenStore.writeToken(typeof input.token === 'string' ? input.token : '')
      case 'clear':
        return deps.githubTokenStore.clearToken()
      default:
        // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
        throw new Error('Unknown GitHub token operation.')
    }
  })
  rpc.handle(SERVER_METHODS.liveRoots, () => [
    ...listTerminalRoots(),
    ...core.conversations.listLiveConversationRoots(),
  ])
  rpc.handle(SERVER_METHODS.conversationsWorking, () => {
    const listed = core.conversations.listSessions()
    if (!listed.ok) return []
    return [
      ...new Set(
        listed.sessions
          .filter((session) => conversationSummaryPhase(session) === 'running')
          .map((session) => session.workspaceId),
      ),
    ]
  })
  // The hourly refresh of the hosted feeds, which the shell times.
  rpc.handle(SERVER_METHODS.hostedFeedsRefresh, () => core.extensions?.feeds.refresh())
  rpc.handle(SERVER_METHODS.recordStoppedWork, () => core.usageLimitResumes.recordRestart())
  rpc.handle(SERVER_METHODS.quitStops, async () => {
    const listed = core.conversations.listSessions()
    const wsl = (await core.wslServers?.manager.backgroundWork({ budgetMs: 800 })) ?? []
    return {
      agents: listed.ok ? listed.sessions.filter(conversationTurnInProgress).length : 0,
      ...quitStopsOf(backgroundWorkOf(core), wsl),
    }
  })
  const takePort = (params: unknown): MessagePortLike => {
    const clientId = (params as { clientId?: unknown } | null)?.clientId
    const pending = typeof clientId === 'string' ? pendingConnections.get(clientId) : undefined
    // not-copy: The shell sends the port before it asks, so only a programming mistake raises this.
    if (!pending || typeof clientId !== 'string') throw new Error('No connection port arrived for this request.')
    pendingConnections.delete(clientId)
    return pending
  }
  // A window's ticket for the window listener. Only the shell asks (the
  // control channel is process-private), and it asks only for a window it
  // checked is one of the app's own, from that window's origin.
  rpc.handle(SERVER_METHODS.windowTicket, (params) => {
    const request = params as { windowKey?: unknown; origin?: unknown } | null
    if (typeof request?.windowKey !== 'string' || typeof request.origin !== 'string')
      // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
      throw new Error('A window ticket names its window and origin.')
    return deps.studioRpc.windowTicket({ windowKey: request.windowKey, origin: request.origin })
  })
  rpc.handle(SERVER_METHODS.windowRevoke, (params) => {
    const windowKey = (params as { windowKey?: unknown } | null)?.windowKey
    if (typeof windowKey === 'string') deps.studioRpc.revokeWindow(windowKey)
  })
  // The control channel is process-private, so whatever asks here is the
  // shell: its connection gets the shell role, which may offer the built-in
  // toolsets (phase 5, 7.2).
  rpc.handle(SERVER_METHODS.shellConnect, (params) => deps.studioRpc.connectShell(shellPortFrames(takePort(params))))
  rpc.handle(SERVER_METHODS.meshCheckReachability, async (params) => {
    const { connectionId } = (params ?? {}) as { connectionId?: unknown }
    await deps.gateway.mesh().checkReachability(typeof connectionId === 'string' ? connectionId : undefined)
  })
  rpc.handle(SERVER_METHODS.meshWindowTicket, (params) => {
    const { connectionId, origin, environmentId } = (params ?? {}) as {
      connectionId?: unknown
      origin?: unknown
      environmentId?: unknown
    }
    // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
    if (typeof origin !== 'string') throw new Error('A window ticket names its window’s origin.')
    // A chat container that the paired desktop made, named by the environment id of its server.
    return deps.gateway
      .mesh()
      .windowTicket(connectionId, origin, isEnvironmentId(environmentId) ? environmentId : undefined)
  })
  // A window's ticket to a WSL distribution's own Studio: the servers are
  // this process's, so main asks here (`wsl:` routes).
  rpc.handle(SERVER_METHODS.wslWindowTicket, async (params) => {
    const { distro, windowKey, origin } = (params ?? {}) as { distro?: unknown; windowKey?: unknown; origin?: unknown }
    if (typeof distro !== 'string' || typeof windowKey !== 'string' || typeof origin !== 'string')
      // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
      throw new Error('A WSL window ticket names its distribution, its window and its origin.')
    const access = deps.core.wslServers?.access
    if (!access)
      return { ok: false, code: 'unsupported_route', message: copy.server.desktop.desktopServer.thisComputerRunsNoWSL }
    return access.windowTicket(distro, { windowKey, origin })
  })
  // The shell's own git and home lookups on a WSL distribution (main's host
  // registry holds no WSL servers): the core's owner connections answer.
  const wslMachine = createWslMachineAccess(
    () => deps.core.wslServers?.manager ?? null,
    (distro) =>
      new WslSetupError(copy.server.desktop.desktopServer.buildDogCannotStartAServer(distro), {
        fatal: true,
        code: 'start',
      }),
  )
  rpc.handle(SERVER_METHODS.wslMachine, async (params) => {
    const { distro, method, ask } = (params ?? {}) as { distro?: unknown; method?: unknown; ask?: unknown }
    // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
    if (typeof distro !== 'string' || !distro) throw new Error('A WSL machine ask names its distribution.')
    if (method === 'home') return wslMachine.home(distro)
    if (ask && typeof ask === 'object') {
      if (method === 'git') return wslMachine.git(distro, ask as StudioEnvironmentGitAsk)
      if (method === 'run') return wslMachine.run(distro, ask as StudioEnvironmentRunAsk)
      if (method === 'detectClis') {
        const { requests, force } = ask as { requests?: unknown; force?: unknown }
        if (Array.isArray(requests))
          return wslMachine.detectClis(distro, requests as StudioCliProbeAsk[], force === true)
      }
    }
    // not-copy: Only a shell that breaks the control channel's protocol sends this, so no person reads it.
    throw new Error('A WSL machine ask is git, home, detectClis or run.')
  })
  rpc.handle(SERVER_METHODS.wslRevokeWindow, (params) => {
    const { windowKey } = (params ?? {}) as { windowKey?: unknown }
    if (typeof windowKey === 'string') deps.core.wslServers?.access.revokeWindow(windowKey)
    return null
  })
  rpc.handle(SERVER_METHODS.info, (): ServerInfo => {
    const status = deps.gateway.getStatus()
    return {
      pid: process.pid,
      uptimeMs: Date.now() - startedAt,
      version: deps.envelope.app.version,
      gatewaySocket: status.running ? status.socketPath : null,
      tailnetBound: null,
      cipher:
        deps.cipherKind === 'shell'
          ? copy.server.desktop.desktopServer.desktopKeychainThroughTheShell
          : copy.server.desktop.desktopServer.keyFile,
      rssMb: Math.round(process.memoryUsage.rss() / (1024 * 1024)),
    }
  })
  return { pendingConnections }
}

/** A utility process's `MessagePortMain` as the frames a Studio connection reads and writes. */
function shellPortFrames(port: MessagePortLike) {
  const closeListeners: Array<() => void> = []
  let closed = false
  const end = () => {
    if (closed) return
    closed = true
    for (const listener of closeListeners.splice(0)) listener()
  }
  port.on('close', end)
  return {
    post: (frame: string) => {
      if (!closed) port.postMessage(frame)
    },
    onFrame: (listener: (frame: string) => void) => {
      port.on('message', (event) => {
        if (typeof event.data === 'string') listener(event.data)
      })
      port.start()
    },
    onClose: (listener: () => void) => {
      if (closed) listener()
      else closeListeners.push(listener)
    },
    close: () => {
      port.close()
      end()
    },
  }
}

/**
 * The shell's download takes up to 30 seconds (`readPublicFile`), so the
 * request waits a little longer than that for its answer.
 */
const PUBLIC_FILE_TIMEOUT_MS = 45_000

/**
 * The catalogue's HTTPS files, downloaded by the shell with Electron's network
 * stack (`SHELL_METHODS.readPublicFile`). This process is an Electron utility
 * process, but the server's code may not load Electron, and Node's `fetch`
 * ignores the system's proxy settings. A `file://` folder or a server on this
 * machine, which only a development build or a test points the catalogue at,
 * is read here as before.
 */
export function catalogueFilesThroughShell(rpc: Pick<ControlRpc, 'call'>): PublicFileReader {
  return async (url, maxBytes, tooLarge) => {
    if (new URL(url).protocol !== 'https:') return readPublicFile(url, maxBytes, tooLarge)
    const bytes = await rpc.call<unknown>(
      SHELL_METHODS.readPublicFile,
      { url, maxBytes, tooLarge },
      { timeoutMs: PUBLIC_FILE_TIMEOUT_MS },
    )
    // not-copy: Only a desktop that breaks its own control protocol answers anything else.
    if (!(bytes instanceof Uint8Array))
      throw new Error(`${SHELL_METHODS.readPublicFile} answered something other than bytes.`)
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
}
