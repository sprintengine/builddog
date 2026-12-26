import type { ResidentComputer } from '../../../packages/studio-protocol/src/public'
import type { AgentLaunchSettings, AgentLaunchSettingsRecord } from '../../shared/launch-settings'
import type { WorkspaceSyncSnapshot } from '../../shared/workspace-sync'
import type { MeshConnection, MeshMachineReachability } from '../../shared/tailnet-mesh'

// What the shell and its out-of-process server say to each other on the
// control channel beyond the bootstrap frames and the ShellBridge (phase 6
// spec, 6.3 and 6.4): the state the shell mirrors, the writes and reads it
// makes on server-owned stores, the hints it sends, and the two reads the
// server asks of the shell's own caches. Method names are the contract; both
// ends import them from here.

export const SERVER_METHODS = {
  /** → `ServerMirrorState`: what the shell's mirror starts from. */
  mirrorSnapshot: 'mirror.snapshot',
  /** `{ workspaceId, agentId, patch, actor, stamp? }` → the sync service's result. */
  updateWorkspaceAgent: 'workspace.update-agent',
  /**
   * `EnvironmentRemoval` (`{ removalId, route, environmentIds }`) → the sync
   * service's result: a machine's route was removed, and the shell, which
   * knows every route, says which Studios' last route it was. Its chats'
   * views go, and what every window keeps of those Studios' chats
   * (`chat_view.forget`).
   */
  forgetMachineChats: 'workspace.forget-machine-chats',
  /** `{ op, token? }` → the GitHub token store's answer. */
  githubToken: 'github.token',
  /**
   * → `TerminalRootInfo[]`: every live terminal and chat process root on the
   * server, for Diagnostics' per-workspace memory and the browser's dev servers.
   */
  liveRoots: 'processes.live-roots',
  /** → the workspace ids whose chats have a turn running now: what keeps their browser tabs open. */
  conversationsWorking: 'conversations.working',
  /**
   * → `QuitStopping` without the shell's terminals: how many chats have a
   * turn in progress, and by name the schedules and pull request watches this
   * server and its WSL servers run, all of which a quit would stop.
   */
  quitStops: 'quit.stops',
  /**
   * → nothing once done: the app is about to quit, so the server writes down
   * the chats and sub-agents that are working, to be sent on when it next
   * opens. Asked before the shell's own shutdown legs, while every chat works.
   */
  recordStoppedWork: 'quit.record-stopped-work',
  /** → nothing once tried: the hourly refresh of the hosted feeds, which the shell times and the server runs. */
  hostedFeedsRefresh: 'hosted-feeds.refresh',
  /**
   * `{ windowKey, origin }` → `StudioWindowTicket`: a ticket for one connection
   * of one of the app's windows to the window listener, which starts on the first.
   */
  windowTicket: 'studio.window-ticket',
  /** `{ windowKey }`: that window has gone; its tickets are void and its connections end. */
  windowRevoke: 'studio.window-revoke',
  /**
   * `{ clientId }` → `{ connectionId, ticket }`: the shell's own Studio
   * connection, with the shell role, over which it offers its toolsets (6.3).
   */
  shellConnect: 'studio.connect-shell',
  /** → `ServerInfo`. */
  info: 'server.info',
  /**
   * `AgentLaunchRequest` → `AgentLaunchResult`: a terminal agent the shell
   * starts (a tour's new author), through the server's launch service. The
   * ptys are the server's (studio-agent-terminals.ts).
   */
  agentLaunch: 'agents.launch',
  /** `{ sessionId, data }` → nothing: typed into one of the server's terminals (a tour's question). */
  terminalWrite: 'terminals.write',
  /**
   * `{ sessionId, text, hookAs }` → what to type, or the refusal: a prompt
   * Studio types to a terminal agent (a tour's), through the extensions'
   * prompt hooks where the terminal runs.
   */
  terminalHookPrompt: 'terminals.hook-prompt',
  /** `{ connectionId }` → nothing, once the check is done: ask a paired desktop now whether it answers (the mesh is this process's). */
  meshCheckReachability: 'mesh.check-reachability',
  /**
   * `{ connectionId, origin }` → `EnvironmentTicketResult`: a desktop window's
   * ticket for one connection to a paired desktop's Studio, bought with the
   * device token the mesh keeps (the window never holds it).
   */
  meshWindowTicket: 'mesh.window-ticket',
  /**
   * `{ distro, windowKey, origin }` → `EnvironmentTicketResult`: a desktop
   * window's ticket for one connection to a WSL distribution's own Studio,
   * minted there over the owner connection this process holds, with this
   * process's loopback route to it as the URL.
   */
  wslWindowTicket: 'wsl.window-ticket',
  /** `{ windowKey }` → nothing: that window's document has gone; each distribution it reached ends its connections. */
  wslRevokeWindow: 'wsl.revoke-window',
  /**
   * `{ distro, method: 'git' | 'run', ask }` → the run's outcome, `{ distro,
   * method: 'home' }` → the home, `{ distro, method: 'detectClis', ask: {
   * requests, force } }` → the answers: the shell's uses of a WSL
   * distribution, asked of its own Studio over the owner connection this
   * process holds (`WslMachineAccess`). Nothing else is forwarded.
   */
  wslMachine: 'wsl.machine',
  /**
   * `{ which: 'local' | 'wsl' }` → how many machines were asked: the boot's
   * detection of the agent CLIs, which the shell times and the server runs
   * (the CLIs and their version check are the core's).
   */
  cliDetect: 'cli.detect',
  /** → the advisories: the hourly comparison of the installed CLI versions against the registry. */
  cliVersionsRefresh: 'cli-versions.refresh',
  /** → the check's result: the hourly check of the skill sources, which the shell times and the server runs. */
  skillSourcesCheck: 'skill-sources.check',
} as const

/** Server → shell requests: what only the shell holds. */
export const SHELL_METHODS = {
  /** `{ workspaceRoot }` → `StudioPluginStatus`: Studio's own plugin in a workspace, which the shell installs. */
  studioPluginStatus: 'shell.studio-plugin.status',
  /**
   * `{ url, maxBytes, tooLarge }` → the file's bytes: one HTTPS file of an
   * extension catalogue, downloaded with Electron's network stack. That stack
   * follows the system's proxy settings and trusts the system's certificates,
   * so a catalogue can be read on a company network that only lets traffic
   * out through its proxy. `tooLarge` is the error that the shell raises when
   * the file is larger than `maxBytes`.
   */
  readPublicFile: 'shell.public-file.read',
  /**
   * → every live launch token the shell issued (its WSL terminal agents'), by digest
   * (`LaunchTokenChange[]`, decision R87). Asked before the gateway listens,
   * so a bridge that reconnects the moment the socket is back is proven.
   */
  liveLaunchTokens: 'shell.launch-tokens.live',
  /**
   * `{ key, purpose }` → `{ clientId, label }`: a stream on an SSH machine's
   * relay (phase 8), which main holds; its port follows on the control
   * channel as an `ssh-stream` attach with that client id. `purpose` is
   * `studio`, or `ws` (the window listener) for a chat's own container only.
   */
  sshOpen: 'shell.ssh.open',
  /**
   * `ChatContainerRequest` → `ChatContainerAnswer`: a chat that asked for a
   * fresh container (`conversation.create`'s `container`), from whichever
   * client. Main makes the container in the place asked for, clones the
   * project into it through the place's repository cache, connects to the
   * server inside it and starts the chat there; the container's record names
   * the chat. Minutes on a place whose image is not built yet.
   */
  chatContainerCreate: 'shell.chat-container.create',
  /**
   * `{ machine }` → `{ ok: true } | { ok: false, message }`: start a chat's own
   * container that is stopped, because a paired device opened its chat.
   * Answered once its server answers. Main refuses any machine that is not a
   * chat container.
   */
  chatContainerStart: 'shell.chat-container.start',
  /**
   * `{}` → `ResidentsWakeAnswer`: make, update or start the container that the
   * long-lived agents share, whichever it needs, and answer once the server in
   * it does. Asks made at once share one. Many minutes the first time, while
   * its image is built.
   */
  residentsEnsure: 'shell.residents.ensure',
  /** `{}` → `{ ok: true } | { ok: false, message }`: close the agents' browser and stop their container. */
  residentsStop: 'shell.residents.stop',
  /** `{}` → `{ ok: true } | { ok: false, message }`: delete it with its home and its logins. */
  residentsRemove: 'shell.residents.remove',
  /** `{}` → `ResidentComputerCheck`: whether Docker here could run it now. Nothing is made or started. */
  residentsCheck: 'shell.residents.check',
  /** `{}` → `ResidentsComputerTold`: how it stands now. */
  residentsState: 'shell.residents.state',
  /**
   * `{}` → `ContainerPlaceView[]`: the places where a chat's fresh container
   * can be made, as Settings lists them, each asked quietly how Docker stands
   * there, for the agents' `container.places`. Main starts, installs and
   * signs in to nothing for it.
   */
  containerPlaces: 'shell.container.places',
  /**
   * `{ environmentId }` → `string[]`: the routes this desktop reaches that
   * environment by, best first (`formatEnvironmentRoute`), from the
   * environment registry the shell keeps; none for one it does not know. The
   * agents' chat tools route a chat's address by it.
   */
  environmentRoutes: 'shell.environments.routes',
  /**
   * `{}` → `EnvironmentEntry[]`: every environment this desktop knows, this
   * machine first, as its windows read them (`ENVIRONMENT_CHANNELS.list`),
   * from the same registry. The agents' `machine.list` names the other
   * machines by it.
   */
  environmentList: 'shell.environments.list',
  /**
   * `{ targetVersion? }` → `StudioUpdateStart`: a client asked this desktop to
   * update itself (`update.start`); the app updater is the shell's.
   */
  updateStart: 'shell.update.start',
  /** `{ path }` → nothing once moved: a removed skill's folder to this computer's Trash. */
  trash: 'shell.trash',
  /**
   * `ExtensionOpenRequest` → `ExtensionOpenOutcome`: an extension's panel or
   * custom editor shown in a window of this machine (`extension.open`); the
   * windows are the shell's.
   */
  extensionOpen: 'shell.extension-open',
  /**
   * `HiddenPageShellCall` → `HiddenPageShellAnswer`: one call of an extension's
   * worker to one of its hidden pages, which the shell runs in a window that
   * nobody sees (main/hidden-pages/). Answered `document_missing` when the
   * shell does not hold the page's document, and the server sends it again
   * with the document.
   */
  hiddenPageCall: 'shell.hidden-page.call',
  /** → `StudioBrowserTab[]`: the built-in browser's tabs, which only the shell has (`browserTabs.list`). */
  browserTabsList: 'shell.browser-tabs.list',
  /** `{ tabId }` → whether it closed: a tab closed as its pane's close button does (`browserTabs.close`). */
  browserTabsClose: 'shell.browser-tabs.close',
  /**
   * `{ windowKey, sessionId }` → whether that window may take over a running
   * terminal's output: a pane popped out may only while its owner still has
   * that terminal out there (pane-popout-broker.ts), which only the shell knows.
   */
  terminalMayAttach: 'shell.terminal.may-attach',
} as const

/** One-way, either direction. */
export const SERVER_EVENTS = {
  /** Server → shell: the registry changed. `ServerMirrorRegistry`. */
  mirrorRegistry: 'mirror.registry',
  /** Server → shell: an accepted workspace event, for the shell's subscribers. */
  mirrorWorkspaceEvent: 'mirror.workspace-event',
  /** Server → shell: the launch settings changed. `{ settings, record }`. */
  mirrorLaunchSettings: 'mirror.launch-settings',
  /**
   * Server → shell: the desktops this one is paired with changed (paired,
   * forgotten, or one answered and said its environment id). `MeshConnection[]`,
   * whole, without credentials: the shell's environment registry lists them.
   */
  mirrorMeshConnections: 'mirror.mesh-connections',
  /**
   * Server → shell: whether each paired desktop answers changed.
   * `MeshMachineReachability[]`, whole: the shell's environment registry
   * reads each one's connection from it.
   */
  mirrorMeshReachability: 'mirror.mesh-reachability',
  /**
   * Server → shell: `{ connectionId, environmentId }`, a paired desktop this
   * Studio stopped driving on purpose, with the Studio its record named. The
   * shell decides what goes with it (environment-removals.ts).
   */
  meshConnectionRemoved: 'mesh.connection-removed',
  /** Server → shell: a chat's or a terminal agent's phase moved; the dock badge, banners, keep-awake and tours follow it. */
  attentionPhase: 'attention.agent-phase',
  /** Shell → server: the idle threshold shared with terminals. */
  conversationIdleThreshold: 'conversations.idle-threshold',
  /**
   * Server → shell: the server's terminal sessions (`TerminalSessionSnapshot[]`),
   * whole, on every change and once the shell is linked: what the shell's
   * own readers see (tours, keep-awake, the tray, the quit's count).
   */
  terminalSessions: 'terminals.sessions',
  /**
   * Shell → server: the gateway launch tokens the shell issued, by digest
   * (decision R87). `{ reset, changes }`: `reset` says
   * the list is every live one, sent to a server that has just started.
   */
  launchTokens: 'gateway.launch-tokens',
  /**
   * Shell → server: where the app's own update stands (`StudioUpdateSide`),
   * whole, on every change and to a server that has just started; what
   * `update.status` answers.
   */
  updateState: 'update.state',
  /** Shell → server: an SSH machine connected or reconnected `{ key }`; the server follows its chats (phase 8). */
  sshConnected: 'ssh.connected',
  /**
   * Shell → server: the chat containers that this desktop made
   * (`ChatContainerEntry[]`), whole, on every change and to a server that has
   * just started. The server lists their chats for its paired devices
   * (`containerChats.list`) and carries a device's socket only to one of them.
   */
  chatContainers: 'chat-containers.list',
  /**
   * Shell → server: this desktop's own places (`OwnSharedPlace[]`), whole,
   * on every change and to a server that has just started: the SSH machines,
   * WSL distributions, containers and paired machines that its registry of
   * places knows by their environment id. The server shares them with the
   * owner's other devices (`places.list`).
   */
  ownPlaces: 'places.own',
  /**
   * Server → shell: the containers made by hand, WSL distributions and SSH
   * machines that the shared list names on the owner's other desktops
   * (`LearnedPlace[]`), whole, on every change and once the server has read
   * its cache. The shell reaches each through the paired desktop that holds
   * it, as a `relay:` route.
   */
  learnedPlaces: 'places.learned',
  /**
   * Server → shell: the environment id of a place that the owner forgot, once,
   * when the record is written here or first heard. The shell forgets the SSH
   * machine that it keeps for that place.
   */
  forgottenPlace: 'places.forgotten',
  /**
   * Server → shell: `{ setup, previous, globalChatsRunning }`, the person
   * chose which setup the agents here read (`AgentSetupMode`). The shell
   * holds it for what it writes into the agents' folders, and moves
   * BuildDog's own hooks, skills and plugin entries out of the global folders
   * when the choice is BuildDog's own setup again. While a terminal chat
   * still runs in the global folders (`globalChatsRunning`), it leaves them
   * to the clean-up at quit and at the next start.
   */
  agentSetupChosen: 'agents.setup-chosen',
  /**
   * Server → shell: `{}`, sync read the agents' setups or took one, or the
   * setup was chosen again. The shell reads the setups and sends each one
   * that changed into the chats' containers that it started
   * (container-agent-setups.ts).
   */
  agentSetupsChanged: 'agents.setups-changed',
  /**
   * Server → shell: `{ machine }`, a paired device has the chat of this chat
   * container open, through a socket that this desktop carries: it counts as
   * used, as a window that has the chat open does, so it is not stopped under
   * the device.
   */
  chatContainerUsed: 'chat-containers.used',
  /**
   * Shell → server: `{ commandId, steps }`, while a chat's container is made
   * for `chatContainerCreate`: the steps taken so far, in words, under the
   * create's `commandId`. The server tells the client that asked
   * (`conversation.containerSetup`).
   */
  chatContainerSetup: 'chat-containers.setup',
  /**
   * Shell → server: how the container of the long-lived agents stands
   * (`ResidentsComputerTold`), on every change and to a server that has just
   * started.
   */
  residentsComputer: 'residents.computer',
  /** Server → shell: `{ extensionId }`, an extension's worker stopped, and its hidden pages stop with it. */
  hiddenPageStop: 'hidden-pages.stop',
  /** Shell → server: a `HiddenPageLogLine`, an error or warning that a hidden page printed, for its extension's log. */
  hiddenPageLog: 'hidden-pages.log',
  /** Shell → server hints (6.3). */
  hintPower: 'hint.power',
  /**
   * `{ anyWindowVisible, workspaceWindowIds }`: whether any app window shows,
   * and the workspace windows open.
   */
  hintVisibility: 'hint.visibility',
  hintFocus: 'hint.focus',
} as const

/** How the long-lived agents' container stands, and the saved machine that it is; null before it is made. */
export type ResidentsComputerTold = { computer: ResidentComputer; machine: string | null }

/** What waking it answered: the machine to reach it at, and its server's environment id. */
export type ResidentsWakeAnswer = { ok: true; machine: string; environmentId: string } | { ok: false; message: string }

/** What `shellConnect` answers: the shell's connection, and the ticket its hello presents. */
export type ShellConnectResult = { connectionId: string; ticket: string }

/** Every record, sent on every change of any: it carries only what the mirror reads. */
export type ServerMirrorRegistry = {
  snapshot: WorkspaceSyncSnapshot
}

export type ServerMirrorLaunchSettings = { settings: AgentLaunchSettings; record: AgentLaunchSettingsRecord | null }

export type ServerMirrorState = ServerMirrorRegistry & {
  launchSettings: ServerMirrorLaunchSettings
  /** The paired desktops (`mirrorMeshConnections`); absent from a server with no mesh. */
  meshConnections?: MeshConnection[]
  /** Whether each answers (`mirrorMeshReachability`); absent from a server with no mesh. */
  meshReachability?: MeshMachineReachability[]
}

export type PowerHint = 'suspend' | 'resume' | 'lock' | 'unlock' | 'battery' | 'ac'

export type ServerInfo = {
  pid: number
  uptimeMs: number
  version: string
  gatewaySocket: string | null
  tailnetBound: string | null
  /** Which cipher seals the server's secrets, in words that Settings shows. */
  cipher: string
  rssMb: number
}
