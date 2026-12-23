import { rmSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'

import { app, ipcMain, MessageChannelMain, net, powerMonitor, session } from 'electron'

import { writeDiagnosticLog } from '../../diagnostics-service'
import { allowMachinePartitions } from '../../browser/guest-policy'
import { registerSshEnvironmentsIpc } from '../../ipc/ssh-environments-ipc'
import { ContainerMachines } from '../container/container-machines'
import { ChatContainers } from '../container/chat-containers'
import { ContainerExtensions } from '../container/container-extensions'
import { ContainerAgentSetups } from '../container/container-agent-setups'
import { defaultUserModuleRoot } from '../../modules/user-module-registry'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { ResidentsComputer } from '../container/residents-computer'
import { residentsVolumes } from '../container/residents-container'
import { residentsImage } from '../container/residents-image'
import { containerPlacesNow } from '../container/container-places'
import { startChatContainerRest, type ChatContainerRestDeps } from '../container/chat-container-rest'
import { containerImage, PUBLISHED_IMAGE_REPOSITORY, type ContainerImage } from '../container/container-image'
import { listPluginRegistryEntries } from '../../plugin-registry-instance'
import { channelForVersion } from '../../update-channel-store'
import { readStudioEnv } from '../../../shared/studio-env'
import type { ShellServerLink } from '../../server-supervisor/remote-core'
import { splicePort } from '../../../server/ipc/port-duplex'
import {
  SERVER_EVENTS,
  SHELL_METHODS,
  type ResidentsComputerTold,
  type ResidentsWakeAnswer,
} from '../../../server/desktop/server-methods'
import { machinePolicy } from '../../../server/policy/machine-policy'
import { DEFAULT_AGENT_LAUNCH_CLI } from '../../../shared/launch-settings'
import { residentsAvailability, residentsBrowserAllowed } from '../../../shared/residents'
import type { SavedSshEnvironment } from '../../../shared/ssh-environments'
import {
  chatContainerEntriesOf,
  isChatContainer,
  parseChatContainerRequest,
  type ContainerHost,
} from '../../../shared/containers'
import { PanePartitions, sshMachineOfRoute } from './pane-partitions'
import { SshEnvironments } from './ssh-environments'
import { broadcastToAllWindows } from '../../window-broadcast'
import { prefixedId } from '../../../shared/random-id'
import { copy } from '../../../shared/copy'
import { isCustomAgentCli } from '../../../shared/custom-agents'

// The desktop's SSH machines (phase 8), composed in main: the saved machines
// and their sessions, their IPC, the pane's partitions behind their forwards,
// the proxy credential answered through Electron's `login` event, and the
// wake and network hooks that restart a dead session at once. Containers are
// made and reached through the same machinery.

export type DesktopSsh = {
  environments: SshEnvironments
  panes: PanePartitions
  containers: ContainerMachines
  chatContainers: ChatContainers
}

export function createDesktopSsh(deps: {
  version: string
  /** The desktop's server, when it runs as a process of its own: its chats on SSH machines go through ports. */
  server?: ShellServerLink | null
  /** A machine's record went, whoever asked (environment-removals.ts decides what goes with it). */
  onMachineRemoved?(saved: SavedSshEnvironment): void
  /** The shell's own client of the desktop's server, whose extensions a chat's container is given; null until it connects. */
  desktopStudio?(): StudioClient | null
}): DesktopSsh {
  // The first containers kept a sealed agent token and per-request receipts
  // here (one nightly only); neither is read any more, so neither is kept.
  for (const leftover of ['container-claude-token', 'container-commands.json']) {
    try {
      rmSync(join(app.getPath('userData'), leftover), { force: true })
    } catch {
      // Left for the next start.
    }
  }
  const sshEnvironments = new SshEnvironments({
    userDataDir: app.getPath('userData'),
    app: {
      version: deps.version,
      channel: channelForVersion(app.getVersion()) === 'nightly' ? 'nightly' : 'latest',
    },
    packaged: app.isPackaged,
    resourcesDir: app.isPackaged ? process.resourcesPath : null,
    appRoot: app.getAppPath(),
    isDefaultProfile: app.isPackaged && !readStudioEnv('BUILDDOG_USER_DATA_DIR')?.trim(),
    startedBy: copy.main.environments.ssh.desktopSsh.buildDogOn(hostname()),
    fetch: (url, init) => net.fetch(url, init),
    broadcast: (channel, payload) => broadcastToAllWindows(channel, payload),
    onForget: (saved, options) =>
      panePartitions.forget(saved.id, {
        clearBrowsingData: options.clearBrowsingData,
        environmentId: saved.environmentId,
      }),
    // Whoever asked for it, a machine removed takes its chats' views from the
    // windows, and what each window keeps of them when this was its Studio's
    // last route: the shell decides (environment-removals.ts).
    onRemoved: (saved) => deps.onMachineRemoved?.(saved),
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', title: 'SSH machine', message, source: 'workspace' })
    },
  })
  // Containers (docs/design/container-chats.md): each one a saved machine of
  // the list above, reached over `docker exec` on its host.
  // The image a container gets: the base system and this build's server as
  // its last layers. The agent CLIs are not in it (container-agents.ts).
  const agentImage = async (): Promise<ContainerImage> => {
    const tree = sshEnvironments.serverTree()
    return containerImage(tree ? { version: deps.version, digest: tree.digest } : null)
  }
  const hostLabel = (host: ContainerHost): string =>
    host.kind === 'local'
      ? process.platform === 'darwin'
        ? copy.main.environments.ssh.desktopSsh.thisMac
        : process.platform === 'win32'
          ? copy.main.environments.ssh.desktopSsh.thisPC
          : copy.main.environments.ssh.desktopSsh.thisComputer
      : (sshEnvironments.get(host.machine)?.label ?? copy.main.environments.ssh.desktopSsh.thatSSHMachine)
  // A development build may name volumes of its own for its containers, and take the agent cache's
  // helper off the network, so that a test never touches the real caches.
  const testVolumes = app.isPackaged ? undefined : readStudioEnv('BUILDDOG_TEST_CONTAINER_VOLUMES')?.trim()
  const suffix = testVolumes && /^[a-z0-9-]{1,30}$/u.test(testVolumes) ? `-${testVolumes}` : null
  const containers = new ContainerMachines({
    machines: sshEnvironments,
    image: agentImage,
    // A place pulls this build's image from where releases publish it, and builds it when there is none.
    publishedImages: PUBLISHED_IMAGE_REPOSITORY,
    // An agent that the person added is on this computer alone, so no container can be given it.
    agentEntries: () => listPluginRegistryEntries().filter((entry) => !isCustomAgentCli(entry.id)),
    ...(suffix
      ? {
          loginsVolume: `builddog-logins${suffix}`,
          reposVolume: `builddog-repos${suffix}`,
          agentsVolume: `builddog-agents${suffix}`,
        }
      : {}),
    agentInstallNetwork: app.isPackaged ? null : readStudioEnv('BUILDDOG_TEST_AGENT_INSTALL_NETWORK')?.trim() || null,
    hostLabel,
    hasServer: () => sshEnvironments.hasServer(),
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', title: 'Container', message, source: 'workspace' })
    },
  })
  // The desktop's extensions, carried into each chat's container (container-extensions.ts).
  const containerExtensions = new ContainerExtensions({
    desktop: () => deps.desktopStudio?.() ?? null,
    moduleRoot: defaultUserModuleRoot,
    machines: sshEnvironments,
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', title: 'Container', message, source: 'workspace' })
    },
  })
  // The desktop's agents' setups, sent into each chat's container (container-agent-setups.ts).
  const containerAgentSetups = new ContainerAgentSetups({
    machines: sshEnvironments,
    running: () =>
      sshEnvironments
        .list()
        .filter((saved) => isChatContainer(saved) && !saved.container?.provisioning)
        .filter((saved) => sshEnvironments.connection(saved.id) !== null)
        .map((saved) => saved.id),
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', title: 'Container', message, source: 'workspace' })
    },
  })
  // A chat's own container, which the server asks for on a chat's behalf.
  const chatContainers = new ChatContainers({
    containers,
    machines: sshEnvironments,
    hostLabel,
    extensions: containerExtensions,
    agentSetups: containerAgentSetups,
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', title: 'Container', message, source: 'workspace' })
    },
  })
  // Each time a chat's container is connected again, started after a rest or
  // reached after a restart, it is brought to the desktop's extensions and
  // agents' setups as they are now. One still being made is carried into by
  // ChatContainers, before its chat starts.
  sshEnvironments.onConnected((connection) => {
    const saved = sshEnvironments.get(connection.id)
    if (!isChatContainer(saved) || saved?.container?.provisioning) return
    void containerExtensions.carry(connection.id)
    void containerAgentSetups.carry(connection.id)
  })
  // While they run, each setup that changed on the desktop is sent into them again.
  deps.server?.rpc.on(SERVER_EVENTS.agentSetupsChanged, () => void containerAgentSetups.carryChanged())
  registerSshEnvironmentsIpc(ipcMain, sshEnvironments, containers)
  // A chat's container is stopped while its chat rests, and started again when the chat is used.
  const rest = startChatContainerRest({
    list: () => sshEnvironments.list(),
    connection: (id) => sshEnvironments.connection(id) as ReturnType<ChatContainerRestDeps['connection']>,
    onConnected: (listener) => sshEnvironments.onConnected(listener),
    onUsed: (listener) => sshEnvironments.onChatContainerUsed(listener),
    stop: (id) => sshEnvironments.stopChatContainer(id),
    disown: (id) => sshEnvironments.updateContainer(id, { chat: { workspaceId: null } }),
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', title: 'Container', message, source: 'workspace' })
    },
  })
  app.on('before-quit', () => rest.stop())
  // The pane's tabs for a workspace on an SSH machine: that machine's own
  // partition, behind an authenticated proxy on loopback that sends their
  // traffic through the machine (phase 8 spec, 6.8; decisions R75, R76).
  const panePartitions: PanePartitions = new PanePartitions({
    // A tab beside an SSH machine's chat is asked for by the route of the
    // chat's address (`ssh:<saved id>`).
    machineOf: (route) => sshMachineOfRoute(route, (id) => sshEnvironments.get(id) ?? undefined),
    environmentIdOf: (id) => sshEnvironments.get(id)?.environmentId ?? null,
    traffic: (id) => sshEnvironments.get(id)?.settings.paneTraffic ?? 'off',
    current: (id) => sshEnvironments.connection(id),
    connect: (id, ms) => sshEnvironments.connectQuietly(id, ms),
    sessionFor: (partition) => session.fromPartition(partition),
    log: (message) => {
      void writeDiagnosticLog({ level: 'info', title: 'SSH machine', message, source: 'workspace' })
    },
  })
  allowMachinePartitions((partition) => panePartitions.isPrepared(partition))
  // Chromium asks the forward's credential through the `login` event; it is
  // given only to the machine's own partition, for its own port.
  app.on('login', (event, webContents, _details, authInfo, callback) => {
    if (!authInfo.isProxy || !webContents) return
    const own = webContents.session
    const partition =
      panePartitions.preparedPartitions().find((candidate) => session.fromPartition(candidate) === own) ?? null
    const credential = panePartitions.answerLogin(partition, authInfo)
    if (!credential) return
    event.preventDefault()
    callback(credential.username, credential.password)
  })
  app.on('before-quit', () => void panePartitions.shutdown())
  app.on('before-quit', () => sshEnvironments.shutdown())
  void app.whenReady().then(() => {
    // Asleep or on another network, a session's socket may be dead: ask it
    // now rather than wait out the keepalive (phase 8 spec, 7).
    const wake = () => sshEnvironments.wake()
    powerMonitor.on('resume', wake)
    powerMonitor.on('unlock-screen', wake)
    let online = net.isOnline()
    const poll = setInterval(() => {
      const now = net.isOnline()
      if (now && !online) wake()
      online = now
    }, 5_000)
    poll.unref?.()
  })

  if (deps.server) {
    serveSshToServer(deps.server, sshEnvironments, chatContainers)
    // The one container that the person's long-lived agents share (docs/design/long-lived-agents.md).
    const settings = deps.server.mirror.launchSettings
    const residents = new ResidentsComputer({
      machines: sshEnvironments,
      containers,
      image: () => {
        const tree = sshEnvironments.serverTree()
        return residentsImage(tree ? { version: deps.version, digest: tree.digest } : null)
      },
      volumes: residentsVolumes(suffix ?? ''),
      availability: () => residentsAvailability(machinePolicy(), settings.get().residents),
      browserAllowed: () => residentsBrowserAllowed(machinePolicy()),
      agent: () => settings.get().residents?.model?.cli ?? DEFAULT_AGENT_LAUNCH_CLI,
      hostLabel: hostLabel({ kind: 'local' }),
      log: (message) => {
        void writeDiagnosticLog({ level: 'info', title: 'Container', message, source: 'workspace' })
      },
    })
    serveResidentsToServer(deps.server, residents)
    app.on('before-quit', () => residents.end())
    // The places where a chat's container can be made, for the agents' `container.places`.
    deps.server.rpc.handle(SHELL_METHODS.containerPlaces, () =>
      containerPlacesNow({
        machines: sshEnvironments.list(),
        hostLabel,
        status: (host) => containers.status(host, null, { quiet: true }),
      }),
    )
  }
  return { environments: sshEnvironments, panes: panePartitions, containers, chatContainers }
}

/**
 * The desktop's server out of process asks main for relay streams: each is
 * opened on the machine's session here and handed over as a message port.
 * Main tells it when a machine connects, so it follows that machine's chats,
 * and again for each one connected when a restarted server comes up.
 */
function serveSshToServer(
  server: ShellServerLink,
  environments: SshEnvironments,
  chatContainers: ChatContainers,
): void {
  server.rpc.handle(SHELL_METHODS.chatContainerCreate, async (params) => {
    const parsed = parseChatContainerRequest(params)
    // not-copy: The desktop's own server builds the request, so only a broken caller reaches this.
    if (!parsed.ok) throw new Error(`That is not a request for a chat's container (${parsed.reason}).`)
    // Each step of its making is told to the server as it starts, for the client that asked.
    const { commandId } = parsed.request
    return chatContainers.create(parsed.request, (steps) =>
      server.rpc.emit(SERVER_EVENTS.chatContainerSetup, { commandId, steps }),
    )
  })
  server.rpc.handle(SHELL_METHODS.sshOpen, async (params) => {
    const { key, purpose, running } = (params ?? {}) as { key?: unknown; purpose?: unknown; running?: unknown }
    // not-copy: The desktop's own server always sends a machine key, so only a broken caller reaches this.
    if (typeof key !== 'string' || !/^ssh:[A-Za-z0-9_-]+$/u.test(key)) throw new Error('That is not an SSH machine.')
    // The window listener is opened for the server only to carry a paired
    // device there: to a container that this desktop made, chat's own or made
    // by hand, or to a saved SSH machine for the owner's own device (owner
    // ruling 2026-12-18). An SSH machine is never connected for a device, so
    // its window listener opens only while it is connected, and so does any
    // stream that the server asks for while the machine runs now.
    const saved = environments.get(key.slice(4))
    // not-copy: The desktop's own server asks only for these streams, so only a broken caller reaches this.
    if (purpose !== 'studio' && !(purpose === 'ws' && saved)) throw new Error('That is not a stream the server opens.')
    if ((running === true || (purpose === 'ws' && !saved?.container)) && !environments.connection(key.slice(4)))
      // not-copy: Only the relay asks for a machine that runs now; it logs this and tells the device in its own words.
      throw new Error(`${saved?.label ?? key} is not connected now, and it is not connected for another device.`)
    const { stream, label } = await environments.openStream(key, purpose)
    const { port1, port2 } = new MessageChannelMain()
    const clientId = prefixedId('ssh', 6)
    if (!server.attachSshPort?.(clientId, port2)) {
      stream.destroy()
      port1.close()
      throw new Error(copy.main.environments.ssh.desktopSsh.buildDogServerIsRestarting)
    }
    splicePort(port1, stream)
    return { clientId, label }
  })
  // A paired device opened the chat of a chat container that is stopped.
  server.rpc.handle(SHELL_METHODS.chatContainerStart, async (params) => {
    const machine = (params as { machine?: unknown } | null)?.machine
    if (typeof machine !== 'string' || !isChatContainer(environments.get(machine)))
      return { ok: false, message: copy.main.environments.container.containerMachines.thatContainerIsNoLonger }
    return environments.startChatContainer(machine)
  })
  server.rpc.on(SERVER_EVENTS.chatContainerUsed, (payload) => {
    const machine = (payload as { machine?: unknown } | null)?.machine
    if (typeof machine === 'string') environments.markChatContainerUsed(machine)
  })
  environments.onConnected((connection) => server.rpc.emit(SERVER_EVENTS.sshConnected, { key: connection.key }))
  // The chat containers this desktop made, for the server to list to its
  // paired devices: sent whole when they change, and to a server that has
  // just started. A machine's state moves often; the list only when one of
  // these does.
  let told = ''
  const tellChatContainers = (always: boolean): void => {
    const entries = chatContainerEntriesOf(environments.list(), (machine) => environments.get(machine)?.label ?? null)
    const text = JSON.stringify(entries)
    if (!always && text === told) return
    told = text
    server.rpc.emit(SERVER_EVENTS.chatContainers, entries)
  }
  environments.onChanged(() => tellChatContainers(false))
  server.onServing(() => {
    tellChatContainers(true)
    for (const key of environments.connectedKeys()) server.rpc.emit(SERVER_EVENTS.sshConnected, { key })
  })
}

/** The desktop's server wakes, stops and deletes the long-lived agents' container, and hears how it stands. */
function serveResidentsToServer(server: ShellServerLink, residents: ResidentsComputer): void {
  const told = (): ResidentsComputerTold => ({ computer: residents.state(), machine: residents.saved()?.id ?? null })
  const tell = (): void => server.rpc.emit(SERVER_EVENTS.residentsComputer, told())
  server.rpc.handle(SHELL_METHODS.residentsEnsure, async (): Promise<ResidentsWakeAnswer> => {
    const woken = await residents.ensure()
    const machine = residents.saved()?.id
    if (!woken.ok) return woken
    if (machine) return { ...woken, machine }
    return { ok: false, message: copy.main.environments.container.residentsComputer.didNotSayWhoItIs }
  })
  server.rpc.handle(SHELL_METHODS.residentsStop, () => residents.stop())
  server.rpc.handle(SHELL_METHODS.residentsRemove, () => residents.remove())
  server.rpc.handle(SHELL_METHODS.residentsState, told)
  residents.onChanged(tell)
  // Once the server serves, the settings that say whether agents are on have been read.
  server.onServing(() => {
    tell()
    residents.begin()
  })
}
