import type { IpcMain } from 'electron'

import { isResidentsContainer, parseContainerHost, type ContainerHost } from '../../shared/containers'
import { SSH_ENV_CHANNELS } from '../../shared/ssh-environments'
import type { ContainerMachines } from '../environments/container/container-machines'
import { openLearnedSshPlace, type LearnedSshPlace } from '../environments/ssh/learned-ssh'
import type { SshEnvironments } from '../environments/ssh/ssh-environments'
import { isEnvironmentId } from '../../../packages/studio-protocol/src/environment'
import { copy } from '../../shared/copy'

// The renderer's way to the desktop's SSH machines (phase 8) and the
// containers made as machines beside them (docs/design/container-chats.md).
// Every payload is checked here: ids, hosts and destinations come from a
// window, which is trusted with nothing more than asking.

function idOf(payload: unknown): string | null {
  const id = (payload as { id?: unknown } | null)?.id
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(id) ? id : null
}

/** The place as a window sent it: an environment id, a name and a destination, each checked. */
function readLearnedSshPlace(payload: unknown): LearnedSshPlace | null {
  const record = (payload ?? {}) as { id?: unknown; name?: unknown; ssh?: unknown }
  if (!isEnvironmentId(record.id)) return null
  if (typeof record.name !== 'string' || !record.name.trim() || record.name.length > 200) return null
  if (typeof record.ssh !== 'string' || !record.ssh.trim() || record.ssh.length > 300) return null
  return { id: record.id, name: record.name, ssh: record.ssh }
}

const unknown = { ok: false as const, message: copy.main.ipc.sshEnvironmentsIpc.thatSSHMachineIsNot }

export function registerSshEnvironmentsIpc(
  ipcMain: IpcMain,
  machines: SshEnvironments,
  containers: Pick<
    ContainerMachines,
    | 'status'
    | 'startDocker'
    | 'installDocker'
    | 'repoCache'
    | 'clearRepoCache'
    | 'gitHubSignedIn'
    | 'signInGitHub'
    | 'unpushed'
    | 'installAgent'
  >,
): void {
  const handle = (channel: string, run: (payload: unknown) => unknown) =>
    ipcMain.handle(channel, (_event, payload) => run(payload))
  // The long-lived agents' container is not among the machines that a window lists, manages or deletes.
  handle(SSH_ENV_CHANNELS.list, () => machines.list().filter((machine) => !isResidentsContainer(machine)))
  handle(SSH_ENV_CHANNELS.suggestions, () => machines.suggestions())
  handle(SSH_ENV_CHANNELS.resolve, (payload) => {
    const destination = (payload as { destination?: unknown } | null)?.destination
    return typeof destination === 'string'
      ? machines.resolve(destination)
      : { ok: false, message: copy.main.ipc.sshEnvironmentsIpc.typeAHost }
  })
  handle(SSH_ENV_CHANNELS.add, (payload) => {
    const record = (payload ?? {}) as { destination?: unknown; label?: unknown }
    if (typeof record.destination !== 'string')
      return { ok: false, message: copy.main.ipc.sshEnvironmentsIpc.typeAHost }
    return machines.add({
      destination: record.destination,
      ...(typeof record.label === 'string' ? { label: record.label } : {}),
    })
  })
  handle(SSH_ENV_CHANNELS.update, (payload) => {
    const id = idOf(payload)
    const patch = (payload as { patch?: unknown } | null)?.patch
    if (!id || typeof patch !== 'object' || patch === null) return unknown
    const record = patch as Record<string, unknown>
    const clean: Parameters<SshEnvironments['update']>[1] = {}
    if (typeof record.label === 'string') clean.label = record.label
    if (typeof record.keepRunning === 'boolean') clean.keepRunning = record.keepRunning
    if (typeof record.remoteDownload === 'boolean') clean.remoteDownload = record.remoteDownload
    if (record.paneTraffic === 'all' || record.paneTraffic === 'loopback' || record.paneTraffic === 'off')
      clean.paneTraffic = record.paneTraffic
    if (record.installDir === null || typeof record.installDir === 'string')
      clean.installDir =
        typeof record.installDir === 'string' && record.installDir.trim() ? record.installDir.trim() : null
    return machines.update(id, clean)
  })
  const byId = (channel: string, run: (id: string, payload: Record<string, unknown>) => unknown) =>
    handle(channel, (payload) => {
      const id = idOf(payload)
      return id ? run(id, (payload ?? {}) as Record<string, unknown>) : unknown
    })
  byId(SSH_ENV_CHANNELS.connect, (id) => machines.connect(id))
  byId(SSH_ENV_CHANNELS.disconnect, (id) => machines.disconnect(id))
  byId(SSH_ENV_CHANNELS.stopServer, (id) => machines.stopServer(id))
  byId(SSH_ENV_CHANNELS.upgradeServer, (id) => machines.upgradeServer(id))
  byId(SSH_ENV_CHANNELS.diagnostics, (id) => machines.diagnostics(id))
  handle(SSH_ENV_CHANNELS.openLearned, async (payload) => {
    const place = readLearnedSshPlace(payload)
    if (!place) return { ok: false, reason: copy.main.ipc.sshEnvironmentsIpc.typeAHost }
    const opened = await openLearnedSshPlace({ place, machines })
    return opened.ok ? { ok: true } : opened
  })
  byId(SSH_ENV_CHANNELS.signIn, (id, payload) =>
    typeof payload.providerId === 'string'
      ? machines.signIn(id, payload.providerId)
      : { ok: false, message: copy.main.ipc.sshEnvironmentsIpc.whichChatToSignIn },
  )
  byId(SSH_ENV_CHANNELS.forget, (id, payload) =>
    machines.forget(id, {
      stopServer: payload.stopServer === true,
      clearBrowsingData: payload.clearBrowsingData === true,
      containers: payload.containers === 'forget-records' ? 'forget-records' : 'refuse',
      recordOnly: payload.recordOnly === true,
    }),
  )
  const noHost = { ok: false as const, message: copy.main.ipc.sshEnvironmentsIpc.thatIsNotAMachine }
  const noDocker = { state: 'unreachable', words: noHost.message, imageReady: false, canStart: null }
  const byHost = (channel: string, run: (host: ContainerHost) => unknown, refusal: unknown) =>
    handle(channel, (payload) => {
      const host = parseContainerHost((payload as { host?: unknown } | null)?.host)
      return host ? run(host) : refusal
    })
  byHost(SSH_ENV_CHANNELS.dockerStatus, (host) => containers.status(host), noDocker)
  byHost(SSH_ENV_CHANNELS.startDocker, (host) => containers.startDocker(host), noDocker)
  byHost(SSH_ENV_CHANNELS.installDocker, (host) => containers.installDocker(host), noDocker)
  byHost(SSH_ENV_CHANNELS.repoCache, (host) => containers.repoCache(host), null)
  byHost(SSH_ENV_CHANNELS.clearRepoCache, (host) => containers.clearRepoCache(host), noHost)
  byHost(SSH_ENV_CHANNELS.gitHubSignedIn, (host) => containers.gitHubSignedIn(host), null)
  byHost(SSH_ENV_CHANNELS.signInGitHub, (host) => containers.signInGitHub(host), noHost)
  byId(SSH_ENV_CHANNELS.containerUnpushed, (id) => containers.unpushed(id))
  byId(SSH_ENV_CHANNELS.containerStart, (id) => machines.startChatContainer(id))
  byId(SSH_ENV_CHANNELS.containerInUse, (id) => machines.markChatContainerUsed(id))
  byId(SSH_ENV_CHANNELS.containerInstallAgent, (id, payload) =>
    typeof payload.cli === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/u.test(payload.cli)
      ? containers.installAgent(id, payload.cli)
      : unknown,
  )
  ipcMain.on(SSH_ENV_CHANNELS.answer, (_event, payload: unknown) => {
    const { id, answer } = (payload ?? {}) as { id?: unknown; answer?: unknown }
    if (typeof id === 'string') machines.answer(id, typeof answer === 'string' ? answer : null)
  })
}
