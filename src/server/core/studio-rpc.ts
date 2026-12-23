import type { StudioTerminalAgents } from '../terminals/terminal-agents'
import type { DistributionTerminalHost } from '../wsl/distribution-terminal-host'
import type { DistributionMachine } from '../wsl/distribution-machine'
import { hostname } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { StudioBrowserTabs } from '../processes/browser-tabs'
import type { StudioResidents } from '../rpc/studio-residents'
import type { StudioContainerChats } from '../rpc/studio-rpc-types'

import { writeDiagnosticLog } from '../../main/diagnostics-service'
import {
  conversationStartedBy,
  createStudioConversationBackend,
  type StudioConversationBackendDeps,
} from '../../main/studio-rpc/studio-conversation-backend'
import {
  createStudioRpcService,
  type StudioRpcService,
  type StudioRpcServiceOptions,
} from '../../main/studio-rpc/studio-rpc-service'
import { createStudioFileSystem, type StudioFileSystemShell } from '../files/studio-file-system'
import { knownFolders, projectFolders, workspaceFolders } from '../files/known-folders'
import { createStudioGit } from '../git/studio-git'
import { createStudioWorktrees } from '../worktrees/studio-worktrees'
import { createStudioWorkspaceSync } from '../workspaces/studio-workspace-sync'
import type { GitHubTokenStore } from '../../main/github-token-store'
import { createStudioDiscovery } from './studio-discovery'
import { backgroundWorkOf } from './background-work'
import { applyGatewayLaunchTokenChanges } from './gateway-launch-tokens'
import { chatsAreWorking } from './chats-working'
import type { StudioUpdates } from '../update/studio-updates'
import type { SignIns } from '../machine/machine-sign-in'
import type { StudioCore } from './studio-core'
import { createConversationPullRequests } from '../../main/automation/conversation-pull-request-tools'
import { studioPullRequestCreationDeps } from '../pull-requests/pull-request-creation'
import type { StudioGateway } from './studio-gateway'
import type { StudioModules } from '../rpc/studio-modules'
import { createStudioAgentSettings } from '../agent-settings/agent-settings-domain'
import { createStudioChatStores } from '../chat-stores/chat-stores-domain'
import { createStudioSchedulesDomain } from '../schedules/schedules-domain'
import { createStudioChatLifecycleDomain } from '../chat-lifecycle/chat-lifecycle-domain'
import { confineToRoots } from '../../main/studio-rpc/studio-file-confinement'
import { searchChatsHere } from '../../main/automation/conversation-search'
import { isSettledWorkspace, workspaceLastUserMessageAt } from '../../shared/workspace-lifecycle'
import { effectiveAgentLaunchSettings } from '../../shared/launch-settings'
import { createStudioPhoneReads } from '../phone/phone-reads'
import type { StudioTailnetDomain } from '../rpc/studio-tailnet'
import {
  createTailnetShareService,
  readTailnetWebTargets,
  type TailnetShareService,
} from '../../main/automation/tailnet/tailnet-share-service'
import { createTailnetFileUploads, TAILNET_UPLOADS_DIRNAME } from '../../main/automation/tailnet/tailnet-file-uploads'
import { tailnetDeviceGrant } from '../../main/automation/tailnet/tailnet-studio-endpoint'
import { editorSaveDecision } from '../extensions/hooks/extension-hooks'
import { invokerOfGrant } from '../extensions/hooks/hook-invokers'
import { createAgentSyncService } from '../agent-sync/agent-sync-service'
import { createContainerSetupReceiver } from '../agent-sync/container-setups'
import { createAgentSetupModeService } from '../machine/agent-setup-mode-service'
import { withAgentSetup } from './person-settings-receiver'
import { createHomeMachineService } from '../home-machine/home-machine-service'
import { shortHostName } from '../../shared/machine-identity'
import { createMachineMarkSync } from '../machine/machine-mark-sync'
import { createLayoutTemplateSync } from '../settings-sync/layout-template-sync'
import { readSelfDnsName } from '../../main/automation/tailnet/tailscale-serve'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { createIntroductions } from '../places/introductions'
import { createIntroductionDriver } from '../places/introduction-driver'
import { createRemovedPlaces, type RemovedPlaces } from '../places/removed-places'
import { createSharedPlacesService, type OwnSharedPlace } from '../places/shared-places-service'
import { readStudioEnvironmentId } from '../environment/environment-id'
import { isEnvironmentId, type EnvironmentId } from '../../../packages/studio-protocol/src/environment'
import type { SharedPlaces } from '../../../packages/studio-protocol/src/places'

// The Studio RPC over a core: the owner socket in `<dataDir>/run` that local
// applications follow, drive and start chats through. It serves the same
// conversation host the tailnet lane does, starts chats through the same
// launch service, and audits into the gateway's one log, which is why it is
// composed from both. The desktop and the standalone server build it here, so
// it is wired once; each starts it beside its gateway and stops it first. Its
// paths and version are the core's platform's.

export function createStudioRpc(
  core: StudioCore,
  gateway: StudioGateway,
  options: {
    hostKind?: StudioRpcServiceOptions['hostKind']
    updates?: StudioUpdates
    /** What the modules of the kernel beside it say; a Studio without one leaves `module.*` unserved. */
    modules?: StudioModules
    /** What the shell around this Studio adds to its files: the Trash and an image codec, on a desktop. */
    fileSystemShell?: StudioFileSystemShell
    /** The GitHub token this Studio keeps, where its process holds one; without it `github.*` says so. */
    githubTokens?: GitHubTokenStore
    /** A CLI's login on this machine with no terminal; a Studio without it leaves `providers.signIn*` unserved. */
    signIns?: () => Promise<SignIns>
    /** A WSL distribution's: what it does for the desktop's WSL terminals. */
    terminalHost?: DistributionTerminalHost
    /** A WSL distribution's: what it does on its machine for the desktop (git, the home). */
    machine?: DistributionMachine
    /** The built-in browser's tabs, where the shell around this Studio has the browser pane (a desktop). */
    browserTabs?: StudioBrowserTabs
    /** The chats of the chat containers this desktop made, for its paired devices (`container-chat-list`). */
    containerChats?: StudioContainerChats
    /** The person's long-lived agents, on the desktop that keeps them. */
    residents?: StudioResidents
    /** The peek card and a pull request refresh for its sessions, where it runs terminals. */
    terminalAgents?: StudioTerminalAgents
    /** A chat's own container, where the shell around this Studio makes them (a desktop with containers on). */
    chatContainers?: StudioConversationBackendDeps['chatContainers']
    /**
     * This machine's own places, as the shell that holds the registry of
     * places says them (a desktop's main process). Without it, the shared
     * list holds only what this machine learned from its paired machines.
     */
    ownPlaces?: (listener: (places: OwnSharedPlace[]) => void) => () => void
    /** Told the shared list whole, once its cache is read and on every change: for the shell that reaches its places. */
    learnedPlaces?: (shared: SharedPlaces) => void
    /** Told each place that the owner forgot, once: for the shell, which drops its own saved route to it. */
    forgottenPlace?: (placeId: EnvironmentId) => void
    /**
     * Told each time the person chooses the agents' setup on this machine
     * again: for the shell, which moves BuildDog's own hooks, skills and
     * plugin entries into the setup chosen (a desktop's main process).
     */
    agentSetupChosen?: (setup: AgentSetupMode, previous: AgentSetupMode) => void
    /**
     * Told each time that sync reads the agents' setups or takes one, and
     * when the setup is chosen again: for the shell, which sends the setups
     * that changed into the chats' containers that it started.
     */
    agentSetupsChanged?: () => void
  } = {},
): StudioRpcService {
  // The dev servers this machine publishes on the tailnet: Settings and the
  // browser pane share them (`tailnet.share*`), the phone opens them.
  const shares = createTailnetShareService()
  // Each agent runtime's instructions file, kept the same as on the paired
  // machines: a desktop's, since only a desktop drives other machines. A WSL
  // distribution's or an SSH machine's BuildDog leaves it out.
  //
  // Beside it, which setup the agents here read: BuildDog's own, which can
  // sync, or the person's global one, which does not. A machine in global
  // mode asks no paired machine, and offers and takes nothing: the sync
  // service's `available()` says so. A server that a desktop owns (a WSL
  // distribution's, an SSH machine's or a chat container's) keeps one too,
  // which its desktop sets to the desktop's own with the person's other
  // settings (`personSettings.apply`). None of them syncs.
  const agentSetupMode = createAgentSetupModeService({
    dataDir: () => core.platform.paths.dataDir(),
    onChosen: (setup, previous) => {
      options.agentSetupChosen?.(setup, previous)
      options.agentSetupsChanged?.()
      // Back in BuildDog's own setup, this machine is brought in line
      // with what its paired machines have now.
      if (setup === 'builddog') void agentSync?.checkPeers()
    },
  })
  const agentSync =
    options.hostKind !== 'wsl' && options.hostKind !== 'ssh'
      ? createAgentSyncService({
          dataDir: () => core.platform.paths.dataDir(),
          setup: agentSetupMode.get,
          peers: () => {
            const mesh = gateway.mesh()
            return {
              list: () =>
                mesh.listConnections().map((connection) => ({
                  id: connection.id,
                  machineName: connection.machineName,
                  scopes: connection.scopes,
                })),
              ask: (connectionId, work) => mesh.askStudio(connectionId, work),
              onReached: (listener) => mesh.onMachineReached(listener),
            }
          },
          log: (message) =>
            void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Agent sync', message }),
        })
      : undefined
  if (agentSync) {
    core.onAgentLaunch(() => agentSync.beforeAgentLaunch())
    const changed = options.agentSetupsChanged
    if (changed) agentSync.onChanged(() => changed())
    agentSync.start()
  }
  // The home machine of the person's settings (home-machine-service.ts): a
  // desktop's, since only a desktop pairs with other desktops. A server that a
  // desktop owns is sent the person's settings by that desktop.
  const homeMachine =
    options.hostKind !== 'wsl' && options.hostKind !== 'ssh'
      ? createHomeMachineService({
          dataDir: () => core.platform.paths.dataDir(),
          self: async () => ({
            environmentId: readStudioEnvironmentId(core.platform.paths.dataDir()),
            name: shortHostName((await readSelfDnsName().catch(() => null)) ?? hostname()),
          }),
          peers: () => {
            const mesh = gateway.mesh()
            return {
              list: () => mesh.listConnections(),
              ask: (connectionId, work, timeoutMs) => mesh.askStudio(connectionId, work, timeoutMs),
              onReached: (listener) => mesh.onMachineReached(listener),
            }
          },
          log: (message) =>
            void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Home machine', message }),
        })
      : undefined
  homeMachine?.start()
  // The names, kinds and colours that the owner gave their machines, kept the
  // same on the owner's desktops (machine-mark-sync.ts): a desktop's, since
  // only a desktop pairs with other desktops.
  const machineMarkSync =
    options.hostKind !== 'wsl' && options.hostKind !== 'ssh'
      ? createMachineMarkSync({
          dataDir: () => core.platform.paths.dataDir(),
          settings: core.agentLaunchSettings,
          // The name that the other desktops paired with this one under.
          selfName: () => readSelfDnsName(),
          peers: () => {
            const mesh = gateway.mesh()
            return {
              list: () =>
                mesh.listConnections().map((connection) => ({ id: connection.id, scopes: connection.scopes })),
              ask: (connectionId, work) => mesh.askStudio(connectionId, work),
              onReached: (listener) => mesh.onMachineReached(listener),
            }
          },
          log: (message) =>
            void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Machine names', message }),
        })
      : undefined
  machineMarkSync?.start()
  // The chat layouts that the owner saved as templates, kept the same on the
  // owner's desktops in the same way (layout-template-sync.ts).
  const layoutTemplateSync =
    options.hostKind !== 'wsl' && options.hostKind !== 'ssh'
      ? createLayoutTemplateSync({
          dataDir: () => core.platform.paths.dataDir(),
          settings: core.agentLaunchSettings,
          peers: () => {
            const mesh = gateway.mesh()
            return {
              list: () =>
                mesh.listConnections().map((connection) => ({ id: connection.id, scopes: connection.scopes })),
              ask: (connectionId, work) => mesh.askStudio(connectionId, work),
              onReached: (listener) => mesh.onMachineReached(listener),
            }
          },
          log: (message) =>
            void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Layout templates', message }),
        })
      : undefined
  layoutTemplateSync?.start()
  // In a chat's container that BuildDog made, the setups of the desktop that
  // started it are written into the folders that its agents read
  // (container-setups.ts). Anywhere else there is none.
  const containerSetups = createContainerSetupReceiver({
    log: (message) => void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Agent setup', message }),
  })
  // The places that the owner's machines share (shared-places-service.ts): a
  // desktop's, since only a desktop pairs with other machines and holds a
  // registry of places. A WSL distribution's or an SSH machine's BuildDog is
  // one of those places, and leaves it out.
  const placesKept =
    options.hostKind === 'wsl' || options.hostKind === 'ssh'
      ? undefined
      : createSharedPlacesService({
          dataDir: () => core.platform.paths.dataDir(),
          environmentId: () => readStudioEnvironmentId(core.platform.paths.dataDir()),
          peers: () => {
            const mesh = gateway.mesh()
            return {
              list: () =>
                mesh.listConnections().map((connection) => ({
                  id: connection.id,
                  machineName: connection.machineName,
                  scopes: connection.scopes,
                })),
              ask: (connectionId, work) => mesh.askStudio(connectionId, work),
              onReached: (listener) => mesh.onMachineReached(listener),
            }
          },
          // Introductions (introductions.ts): this machine introduces the
          // devices that it lets in to the machines that it is paired with,
          // and admits the devices that those machines introduce.
          introductions: createIntroductions({
            devices: () => ({
              introductionOf: (deviceId) => gateway.tailnetIntroductionOf(deviceId),
              admit: (input) => gateway.admitIntroducedTailnetDevice(input),
            }),
            mesh: () => gateway.mesh(),
          }),
          // What a record does here. A revoke revokes the devices bound to the
          // node that were paired before it, and nothing else. A forget drops
          // this machine's pairing with the place, made before it, and the
          // shell's own saved route to it.
          act: (record) => {
            if (record.kind === 'revoke') {
              gateway.revokeTailnetNode(record.id, record.at)
              return
            }
            if (!isEnvironmentId(record.id)) return
            const mesh = gateway.mesh()
            for (const connection of mesh.listConnections())
              if (connection.environmentId === record.id && Date.parse(connection.pairedAt) < record.at)
                mesh.forget(connection.id)
            options.forgottenPlace?.(record.id)
          },
          log: (message) =>
            void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Shared places', message }),
        })
  // The background half: asks to be introduced to each machine on the tailnet
  // that the list names and that this one has no pairing with, except a
  // machine that the person removed here.
  const removedPlaces = placesKept
    ? createRemovedPlaces({
        dataDir: () => core.platform.paths.dataDir(),
        log: (message) =>
          void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Introductions', message }),
      })
    : undefined
  const introductionDriver = placesKept
    ? createIntroductionDriver({
        environmentId: () => readStudioEnvironmentId(core.platform.paths.dataDir()),
        places: placesKept,
        mesh: () => gateway.mesh(),
        ...(removedPlaces ? { removed: () => removedPlaces.list() } : {}),
        log: (message) =>
          void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Introductions', message }),
      })
    : undefined
  // Stopped with the list, so nothing is asked after the server stops.
  const sharedPlaces =
    placesKept && introductionDriver
      ? {
          ...placesKept,
          stop: () => {
            introductionDriver.stop()
            placesKept.stop()
          },
        }
      : undefined
  if (sharedPlaces) {
    options.ownPlaces?.((places) => void sharedPlaces.setOwn(places))
    const learnedPlaces = options.learnedPlaces
    if (learnedPlaces) {
      sharedPlaces.onChanged(learnedPlaces)
      void sharedPlaces.whenLoaded().then(() => learnedPlaces(sharedPlaces.list()))
    }
    sharedPlaces.start()
    introductionDriver?.start()
  }
  // A machine that this device is paired with again, by hand, is no longer a removed one.
  if (removedPlaces)
    gateway.onMeshChanged(() => {
      const held = gateway
        .mesh()
        .listConnections()
        .flatMap((connection) => connection.environmentId ?? [])
      void removedPlaces.release(held)
    })
  const service = createStudioRpcService({
    ...(agentSync ? { agentSync } : {}),
    ...(homeMachine ? { homeMachine } : {}),
    ...(machineMarkSync ? { machineMarkSync } : {}),
    ...(layoutTemplateSync ? { layoutTemplateSync } : {}),
    agentSetupMode,
    agentSetupImport: core.agentSetupImport,
    ...(containerSetups ? { containerSetups } : {}),
    ...(sharedPlaces ? { sharedPlaces } : {}),
    ...(options.hostKind ? { hostKind: options.hostKind } : {}),
    ...(options.browserTabs ? { browserTabs: options.browserTabs } : {}),
    ...(options.containerChats ? { containerChats: options.containerChats } : {}),
    ...(options.terminalAgents ? { terminalAgents: options.terminalAgents } : {}),
    // A save the person made in an editor, on whichever client, meets this
    // Studio's extensions' hooks, as the connection that saved.
    editorSaveHooks: ({ path, text, grant, workspaceId, languageId }) =>
      editorSaveDecision(
        core.extensionHooks,
        {
          path,
          workspaceId,
          // Where the file is in the workspace's folder, when it is in it.
          relativePath: pathInFolder(
            workspaceId ? core.workspaceRegistry.getRecord(workspaceId)?.folderPath : null,
            path,
          ),
          languageId,
          text,
        },
        invokerOfGrant(grant),
      ),
    // How this Studio is updated: the host says (a desktop itself, a WSL or
    // SSH server by the desktop that manages it, a hand-started one by hand).
    ...(options.updates ? { updates: options.updates } : {}),
    ...(options.modules ? { modules: options.modules } : {}),
    // A surface's `studio.on`, held to its extension's approval and its client's grant.
    extensionEvents: core.extensionEvents,
    ...(options.signIns ? { signIns: options.signIns } : {}),
    // A WSL distribution's gateway knows the desktop's terminal agents that run
    // inside it by their launch tokens, which the desktop says by digest.
    ...(options.hostKind === 'wsl'
      ? { launchTokens: (change) => applyGatewayLaunchTokenChanges('environment-owner', change) }
      : {}),
    ...(options.hostKind === 'wsl' && options.terminalHost ? { terminalHost: options.terminalHost } : {}),
    ...(options.hostKind === 'wsl' && options.machine ? { machine: options.machine } : {}),
    // And says what stopping it would end, which that desktop asks before it
    // stops a WSL server for being idle and for its quit question.
    ...(options.hostKind === 'wsl' || options.hostKind === 'ssh'
      ? {
          work: () => ({
            // A screen that somebody watches or controls is work too: the container stops when there is none.
            working: chatsAreWorking(core.conversations) || core.residentsComputer?.busy() === true,
            ...backgroundWorkOf(core),
          }),
        }
      : {}),
    paths: core.platform.paths,
    identity: core.platform.identity,
    // Who may reach the agents from this machine (`access`): the gateway's
    // status and its HTTP endpoint's tokens, beside the apps this RPC pairs.
    gatewayAccess: {
      gatewayStatus: () => gateway.getStatus(),
      mcpHttpStatus: () => gateway.getMcpHttpStatus(),
      createMcpHttp: (name) => gateway.createMcpHttpClient(name),
      revokeMcpHttp: (id) => gateway.revokeMcpHttpClient(id),
    },
    // Who reaches this machine over the tailnet, and the machines it drives
    // (`tailnet`): the gateway's listener and mesh, the same service the
    // agents' local-socket `tailnet.*` tools call.
    tailnet: createStudioTailnetDomain(
      gateway,
      shares,
      (deviceId) => {
        // A revoke made here is written into the shared list by the tailnet node
        // that the device is bound to, which every machine can match to its own
        // pairing for the device, and told to every machine that is on.
        const found = gateway.tailnetIntroductionOf(deviceId)
        const node = found?.node?.stableNodeId
        if (!node || !sharedPlaces) return
        void sharedPlaces.record('revoke', node, { spread: true, name: found.device.name })
      },
      removedPlaces,
    ),
    backend: () =>
      createStudioConversationBackend({
        // Listed as `conversation-lifecycle` promises, which this socket
        // advertises: settled chats left out, in the sidebar's order.
        host: core.createConversationHost({ lifecycleList: true }),
        launch: (request) => core.conversationLaunchService.launch(request),
        listSessions: (input) => core.conversations.listSessions(input),
        stopSession: (input) => core.conversations.stopSession(input),
        // The live workspace state the module conversation service reads too.
        getWorkspaceAgents: () => core.workspaceSyncService.getSnapshot().state.workspaces,
        lifecycle: core.conversationLifecycle,
        // A paired device's files sent with a message, kept where the tailnet's
        // upload route keeps them, so one store prunes both.
        fileUploads: createTailnetFileUploads({ root: join(core.platform.paths.dataDir(), TAILNET_UPLOADS_DIRNAME) }),
        ...(options.chatContainers ? { chatContainers: options.chatContainers } : {}),
      }),
    audit: () => gateway.gatewayAudit(),
    tools: gateway.clientTools,
    forgetToolApprovals: (toolsets) => core.approvalRules.forgetGatewayToolsets(toolsets),
    // The files on this machine by path, for every client: a non-owner's
    // paths held to the folders Studio knows, its writes to the workspaces'.
    fileSystem: createStudioFileSystem({
      ...options.fileSystemShell,
      readableRoots: () => knownFolders(core.workspaceRegistry, core.platform.paths.dataDir()),
      writableRoots: () => workspaceFolders(core.workspaceRegistry),
    }),
    // Git on this machine, for every client: its repositories held to the
    // folders Studio knows for any client but an owner, as its files are.
    git: createStudioGit({
      dataDir: () => core.platform.paths.dataDir(),
      ...(options.githubTokens ? { githubTokens: options.githubTokens } : {}),
    }),
    // The worktrees its agents run in, from the pool this core keeps, and
    // deleting settled chats, whose worktrees go back to it.
    worktrees: createStudioWorktrees(core.worktrees),
    // The registry its desktop's windows mirror and change, with their
    // backup and the folders of chats without a project.
    workspaceSync: createStudioWorkspaceSync(core),
    // What a desktop's Studio is extended with: its marketplace, the CLI
    // catalogue, the extension scaffold and the hosted feeds.
    ...(core.extensions ? { extensions: core.extensions } : {}),
    // What the conversations' branches have on GitHub, which every client
    // displays and none decides.
    pullRequests: core.pullRequests,
    // A chat's "Create PR", in its checkout here, for an owner's client.
    pullRequestCreation: createConversationPullRequests(studioPullRequestCreationDeps(core)),
    // The servers the conversations' agents started, checked here and drawn
    // by every client.
    localServers: core.localServers,
    // The programs its agents started on this machine, read here and
    // stopped from any owner's client.
    processes: core.processes,
    // The machines this computer offers (itself, its WSL distributions), for
    // the owner's New chat and Settings ▸ Machines. A machine's own Studio
    // is one of those machines, and lists none.
    ...(options.hostKind === 'wsl' || options.hostKind === 'ssh' ? {} : { hosts: core.hosts }),
    // The terminals on this machine, where the core holds the runtime.
    ...(core.agentTerminals ? { terminals: core.agentTerminals.studioTerminals } : {}),
    // The agent CLIs on this machine and what they are set up with: the
    // core's, in every mode.
    runtimes: core.agents.runtimes,
    agentSetup: core.agents.setup,
    agentSkills: core.agents.skills,
    // What every launch here reads, and what the CLIs write for it, served
    // where the launch settings and the model catalog cache are.
    agentSettings: createStudioAgentSettings({
      launchSettings: core.agentLaunchSettings,
      textGenerationSettings: core.textGenerationSettings,
      personSettings: core.personSettings && withAgentSetup(core.personSettings, agentSetupMode),
    }),
    // What a client reads before it starts a chat: this Studio's own list of
    // its chats, the CLIs it runs and its projects' checkouts and extensions,
    // the same ones the gateway's tools answer from, so the protocol and MCP
    // read one thing.
    discovery: createStudioDiscovery(core),
    // What this machine lacks for its schedules and watches, which every
    // client shows and none can fix from afar.
    readiness: () => core.readiness.read(),
    // What the core keeps beside its chats, for every chat at once: the usage
    // limits and the resumes after them, the usage dashboard's report and the import of a CLI's saved sessions.
    chatStores: createStudioChatStores({
      resumes: core.usageLimitResumes,
      imports: core.conversationImport,
      dataDir: () => core.platform.paths.dataDir(),
      getWorkspaces: () => core.workspaceSyncService.getSnapshot().state.workspaces,
      mesh: () => gateway.mesh(),
      hostName: () => hostname(),
      machineMarks: () => core.agentLaunchSettings.get().machineMarks,
    }),
    // The scheduled agents this server runs, every server its own: made and
    // changed by the rules the gateway's `schedule.*` tools follow.
    schedules: createStudioSchedulesDomain({
      service: core.scheduledAgents.service,
      findWorkspace: (workspaceId) =>
        core.workspaceSyncService.getSnapshot().state.workspaces.find((workspace) => workspace.id === workspaceId) ??
        null,
      defaultCli: () => effectiveAgentLaunchSettings(core.agentLaunchSettings.get()).lastSelectedCli ?? null,
    }),
    // What the phone reads beside its chats: the pages this machine shares
    // on the tailnet, and a pull request read in full. No local path leaves.
    phoneReads: createStudioPhoneReads({ readShares: () => readTailnetWebTargets(shares) }),
    // A chat's record beyond its rest, for the phone and another desktop:
    // its marks and name written by the same lifecycle the sidebar's are, its
    // delete made as a window's Delete makes it, and a search of what was
    // said in the chats this sidebar lists, most recently spoken in first.
    // The files a chat's agent showed the person, saved from the chat.
    fileViews: core.fileViews,
    // What each chat's editor shows (`editor.open`), drawn by each client that has the chat open.
    editorStates: core.editorStates,
    // Dog's chat, which every window of the owner's opens.
    dog: core.dog,
    // The long-lived agents themselves, on the desktop's server.
    ...(options.residents ? { residents: options.residents } : {}),
    // The long-lived agents' chats and browser, on the server in their container.
    ...(core.residentsComputer ? { residentComputer: core.residentsComputer } : {}),
    // The surfaces that chats' agents drew, followed and pressed from every client.
    agentSurfaces: core.agentSurfaces,
    chatLifecycle: createStudioChatLifecycleDomain({
      lifecycle: core.conversationLifecycle,
      deletion: (actor) => core.worktrees.settledChatDeletion(actor),
      hasChat: (workspaceId) =>
        core.workspaceSyncService.getSnapshot().state.workspaces.some((workspace) => workspace.id === workspaceId),
      searchChats: (query) =>
        searchChatsHere(query, {
          chats: () =>
            core.workspaceRegistry
              .getRecords()
              .filter((record) => record.folderPath && !isSettledWorkspace(record))
              .sort((a, b) => workspaceLastUserMessageAt(b) - workspaceLastUserMessageAt(a))
              .map((record) => ({ workspaceId: record.id, workspaceRoot: record.folderPath!, chatTitle: record.name })),
          search: (input) => core.conversations.searchThreads(input),
        }),
      // The row menu's Move to project: the move a chat's agent asks for with
      // `conversation.change_project`, and a paired device kept to this
      // machine's own projects, as that tool keeps it.
      move: {
        move: (workspaceId, folder, actor) => core.conversationMove.move(workspaceId, folder, actor),
        deviceMayName: async (folder) => (await confineToRoots(folder, projectFolders(core.workspaceRegistry))).ok,
      },
    }),
    log: (message) => {
      void writeDiagnosticLog({ level: 'warning', source: 'workspace', title: 'Local app socket', message })
    },
  })
  // A chat a paired device or app started runs its extensions' hooks as that
  // client, read as it stands at each hook (hook-invokers.ts).
  core.hookInvokers.bindClients((clientId) => {
    const device = /^tailnet:(.+)$/.exec(clientId)?.[1]
    if (device === undefined) return service.appGrantFor(clientId)
    const found = gateway.getTailnetStatus().devices.find((candidate) => candidate.id === device)
    return found ? tailnetDeviceGrant(found) : null
  })
  // An app's tools reach the chats it started, and as far as its pairing says.
  gateway.linkClientTools({
    reachOf: (clientId) => service.toolReachOf(clientId),
    startedBy: (conversation) =>
      conversationStartedBy(core.workspaceSyncService.getSnapshot().state.workspaces, conversation),
  })
  // A paired device's Studio socket on the tailnet listener is served here,
  // by the same server the windows use: one contract, one set of receipts.
  gateway.linkStudio({
    attach: (stream, authenticator, budget) => void service.connectDevice(stream, authenticator, budget),
  })
  // A Studio server this desktop displaced has gone before the core was
  // built (`take-data-dir.ts`), so its listener no longer answers.
  return service
}

/** The tailnet family's domain over the gateway's listener and mesh, and this machine's shared dev servers. */
export function createStudioTailnetDomain(
  gateway: StudioGateway,
  shares: TailnetShareService,
  /** Told before a device is revoked here, while it is still listed. */
  beforeRevoke?: (deviceId: string) => void,
  /** Where a machine that the person removes here is remembered, so that no introduction brings it back. */
  removedPlaces?: Pick<RemovedPlaces, 'remember'>,
): StudioTailnetDomain {
  // The person removes a machine here (these two methods are theirs alone, and
  // the driver and a forget record call the mesh directly). Its id is read
  // before the connection goes and remembered after, so a change that the
  // forget announces does not release it at once.
  const removing = <R>(connectionId: unknown, forget: () => R): R => {
    const environmentId =
      typeof connectionId === 'string'
        ? gateway
            .mesh()
            .listConnections()
            .find((connection) => connection.id === connectionId)?.environmentId
        : undefined
    const result = forget()
    if (environmentId) void removedPlaces?.remember(environmentId)
    return result
  }
  return {
    status: () => gateway.getTailnetStatus(),
    liveState: () => gateway.getTailnetLiveState(),
    setEnabled: (enabled) => gateway.setTailnetEnabled(enabled),
    setHttps: (enabled) => gateway.setTailnetHttps(enabled),
    offerPairing: (scopes) => gateway.offerTailnetPairing(scopes ? { scopes } : {}),
    cancelPairing: () => gateway.cancelTailnetPairing(),
    // Only a window reaches this (the table's `window`): the one door that
    // may approve an MCP client's sign-in, and that the service audits.
    approvePairRequest: (input) => gateway.approveTailnetPairRequest({ ...input, via: 'window' }),
    denyPairRequest: (id, via) => gateway.denyTailnetPairRequest(id, via),
    revokeDevice: (id) => {
      beforeRevoke?.(id)
      return gateway.revokeTailnetDevice(id)
    },
    updateDeviceScopes: (id, scopes) => gateway.updateTailnetDeviceScopes(id, scopes),
    // Forgetting a machine revokes the device that it holds here, as Revoke does.
    forgetMachine: (input) => {
      if (typeof input.deviceId === 'string') beforeRevoke?.(input.deviceId)
      return removing(input.connectionId, () => gateway.forgetTailnetMachine(input))
    },
    resetMcpRegistrations: () => gateway.resetTailnetMcpRegistrations(),
    peers: () => gateway.listTailnetPeers(),
    shares: () => shares.readStatus(),
    share: (localPort) => shares.share(localPort),
    unshare: (servePort) => shares.unshare(servePort),
    onChanged: (listener) => gateway.onTailnetChanged(listener),
    mesh: {
      connections: () => gateway.mesh().listConnections(),
      liveState: () => gateway.mesh().getLiveState(),
      pair: (pairingUrl) => gateway.mesh().pair({ pairingUrl }),
      requestPairing: (input) => gateway.mesh().requestPairing(input),
      cancelPairing: (requestId) => gateway.mesh().cancelPairing(requestId),
      forget: (connectionId) => removing(connectionId, () => gateway.mesh().forget(connectionId)),
      onChanged: (listener) => gateway.onMeshChanged(listener),
    },
  }
}

/** `path` relative to `folder`, with forward slashes, when it is inside it; else null. */
export function pathInFolder(folder: string | null | undefined, path: string): string | null {
  if (!folder) return null
  const inside = relative(folder, path)
  if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
  return inside.split(sep).join('/')
}
