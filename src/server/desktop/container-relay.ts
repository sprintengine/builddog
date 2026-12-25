import { randomUUID } from 'node:crypto'
import type { Duplex } from 'node:stream'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { parseEnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import { STUDIO_DEVICE_TICKETS_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import type { TailnetContainerRelay } from '../../main/automation/tailnet/tailnet-studio-endpoint'
import type { ChatContainerEntry } from '../../shared/containers'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import type { WslEnvironmentManager } from '../wsl/wsl-environment-manager'

// How this desktop carries a paired device to a server that it holds: a chat
// container or a container made by hand that it made, or one of its WSL
// distributions or SSH machines (docs/design/container-chats.md, "Paired
// devices and the phone"). A device names only the environment id of that
// server. The id is looked up among this desktop's own places, and an id that
// this desktop does not know is refused, so a device never reaches a machine
// by naming it. The route is this desktop's own (`ssh:<machine>` from main's
// records, or the WSL distribution that its server process runs), and the
// device supplies no address, name or command.
//
// A chat's own container carries any paired device that may read chats. A
// container made by hand, a WSL distribution and an SSH machine carry only the
// owner's own device (one that holds `machine:operate` here), which learned
// them from the shared list of places: they hold no chat of this desktop's,
// so a guest here has nothing there that it may do here (owner rulings
// 2026-12-13 for containers made by hand, and 2026-12-18 for WSL
// distributions and SSH machines). The container that the long-lived agents
// share carries only the owner's own device too, but it holds this desktop's
// own agents, so it is started for that device as a chat's container is. None of those is started from afar: a
// stopped container made by hand is refused, and so is a distribution or an
// SSH machine whose server is not running now.
//
// Opening a chat whose container is stopped starts it. The server reached
// must still be the one that the device was paired with: one whose id differs
// is a container made again, or another server, and is refused. It mints the
// device's ticket on this desktop's owner connection, so the device's
// connection ends with that connection. While a carried socket is open, a
// chat container counts as used, as a window that has the chat open does, and
// a WSL distribution's server is held, so that neither is stopped for being
// idle under the device. An SSH machine's server is never stopped for that.

/** A WSL distribution or an SSH machine of this desktop's, never a container. */
export type CarriedMachine = { kind: 'wsl'; distro: string } | { kind: 'ssh'; machine: string }

/**
 * The distribution or SSH machine that an id's routes name, as this desktop's
 * registry of environments gives them for it, best first; null when none
 * does. A container's `ssh:` route is never one: a container is carried by
 * its own rules, and looked up first. A route to another computer (a paired
 * desktop, or a server that it carries) is not this desktop's to carry a
 * device on.
 */
export function carriedMachineOfRoutes(
  routes: readonly unknown[],
  containerMachines: ReadonlySet<string>,
): CarriedMachine | null {
  for (const value of routes) {
    const route = typeof value === 'string' ? parseEnvironmentRoute(value) : null
    if (route?.kind === 'wsl') return { kind: 'wsl', distro: route.distro }
    if (route?.kind === 'ssh' && !containerMachines.has(route.machine)) return { kind: 'ssh', machine: route.machine }
  }
  return null
}

/**
 * The container whose server has this id. Each id is what a container's own
 * server said, and an agent there can drive that server: an id that two
 * containers share names neither, so a device is never carried to the wrong one.
 */
export function containerNamed(
  containers: readonly ChatContainerEntry[],
  environmentId: string,
): ChatContainerEntry | null {
  const named = containers.filter((entry) => entry.environmentId === environmentId)
  return named.length === 1 ? named[0]! : null
}

/** A machine's server as it runs now: this desktop's owner client of it, and a way to its window listener. */
export type CarriedServer = { owner: StudioClient; open(): Promise<Duplex> }

/**
 * A distribution's server as a device is carried to it, or null while it does
 * not run. It is held while a carried socket is open, because the device talks
 * to that server and this desktop does not see it do so. The hold is taken
 * only while the server runs: taking one starts a stopped server, and nothing
 * is started from afar.
 */
export function carriedDistribution(
  manager: Pick<WslEnvironmentManager, 'current' | 'hold' | 'release'>,
  distro: string,
): CarriedServer | null {
  // The raw owner connection, whose welcome names the distribution's own server.
  const connection = manager.current(distro)
  if (!connection || connection.owner.state === 'closed') return null
  return {
    owner: connection.owner,
    async open() {
      const now = manager.current(distro)
      if (!now) throw new Error(copy.server.desktop.containerRelay.notRunning)
      const key = `device:${randomUUID()}`
      manager.hold(distro, key)
      const release = (): void => manager.release(distro, key)
      try {
        const stream = await now.open('ws')
        // Every end of a stream comes to `close`, and one that has closed already will not say so again.
        if (stream.destroyed) release()
        else stream.once('close', release)
        return stream
      } catch (error) {
        release()
        throw error
      }
    },
  }
}

export type ContainerRelayDeps = {
  /** This desktop's container whose server has this id, chat's own or made by hand; null for any other id. */
  containerOf(environmentId: string): ChatContainerEntry | null
  /**
   * This desktop's WSL distribution or SSH machine whose server has this id;
   * null for any other id. Absent where this desktop carries devices only to
   * its containers.
   */
  machineOf?(environmentId: string): Promise<CarriedMachine | null>
  /** That machine's server if it runs now, else null. It never starts one. */
  running?(machine: CarriedMachine): Promise<CarriedServer | null>
  /** Start a stopped chat container, or the long-lived agents' (main's), answered once its server answers. */
  start(machine: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** This desktop's owner client of a container's server. */
  owner(route: string): Promise<{ client: StudioClient }>
  /** A fresh stream to a container's window listener. */
  openWindowStream(route: string): Promise<Duplex>
  /** The container's chat is open on a device now. */
  used(machine: string): void
  /** How often a carried socket counts as use while it is open. */
  usedEveryMs?: number
  /** How long the server has to mint a device's ticket. */
  ticketTimeoutMs?: number
}

/** How long the server in a container has to mint a device's ticket, once it has answered. */
const TICKET_TIMEOUT_MS = 30_000

const routeOf = (machine: string) => `ssh:${machine}`

/** Where an id leads: one of this desktop's containers, or one of its distributions or SSH machines. */
type Carried = { kind: 'container'; entry: ChatContainerEntry } | { kind: 'machine'; machine: CarriedMachine }

export function createContainerRelay(deps: ContainerRelayDeps): TailnetContainerRelay {
  const words = copy.server.desktop.containerRelay
  // A container is looked for first: its route is an `ssh:` one too, and it
  // is carried by the container's own rules.
  async function carriedOf(environmentId: string): Promise<Carried | null> {
    const entry = deps.containerOf(environmentId)
    if (entry) return { kind: 'container', entry }
    const machine = (await deps.machineOf?.(environmentId).catch(() => null)) ?? null
    return machine ? { kind: 'machine', machine } : null
  }
  // The server of a distribution or an SSH machine as it runs now, or null.
  async function runningOf(machine: CarriedMachine): Promise<CarriedServer | null> {
    return (await deps.running?.(machine).catch(() => null)) ?? null
  }

  return {
    async ticket(environmentId, device) {
      const carried = await carriedOf(environmentId)
      if (!carried) return { ok: false, code: 'unknown_route', message: words.notCarriedHere }
      let client: StudioClient
      if (carried.kind === 'machine') {
        // A guest is told nothing more of it than of an id that this desktop does not know.
        if (!device.owner) return { ok: false, code: 'unknown_route', message: words.notCarriedHere }
        const server = await runningOf(carried.machine)
        if (!server) return { ok: false, code: 'unavailable', message: words.notRunning }
        client = server.owner
      } else {
        const entry = carried.entry
        if (entry.chat === false && !device.owner)
          return { ok: false, code: 'unknown_route', message: words.notCarriedHere }
        if (entry.chat === false && !entry.residents && entry.stopped)
          return { ok: false, code: 'unavailable', message: words.handMadeStopped }
        if (entry.stopped) {
          const started = await deps.start(entry.machine)
          if (!started.ok) return { ok: false, code: 'unavailable', message: started.message }
        }
        try {
          client = (await deps.owner(routeOf(entry.machine))).client
        } catch (error) {
          return { ok: false, code: 'unavailable', message: words.didNotAnswer(errorMessage(error)) }
        }
      }
      // A container made again, or another server on the same route, has another id: the device was not paired with it.
      if (client.welcome?.environment?.id !== environmentId)
        return { ok: false, code: 'unknown_route', message: words.notCarriedHere }
      if (!client.supports(STUDIO_DEVICE_TICKETS_CAPABILITY))
        return { ok: false, code: 'outdated', message: words.tooOld }
      // A server that answers its pings but never this is not waited on for ever.
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const grant = await Promise.race([
          client.request('environment.deviceTicket', {
            deviceId: device.deviceId,
            name: device.name,
            scopes: device.scopes,
            owner: device.owner,
            environmentId,
          }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error(words.didNotMintInTime)),
              deps.ticketTimeoutMs ?? TICKET_TIMEOUT_MS,
            )
          }),
        ])
        return { ok: true, token: grant.token, path: grant.path }
      } catch (error) {
        return { ok: false, code: 'unavailable', message: words.didNotAnswer(errorMessage(error)) }
      } finally {
        clearTimeout(timer)
      }
    },
    async open(environmentId) {
      const carried = await carriedOf(environmentId)
      if (!carried) throw new Error(words.notCarriedHere)
      // A distribution or an SSH machine is opened only while its server runs.
      // A distribution's server is held by its own stream (`carriedDistribution`).
      if (carried.kind === 'machine') {
        const server = await runningOf(carried.machine)
        if (!server) throw new Error(words.notRunning)
        return server.open()
      }
      const entry = carried.entry
      const stream = await deps.openWindowStream(routeOf(entry.machine))
      // A container made by hand is not stopped for being idle, so its use is not told.
      if (entry.chat === false && !entry.residents) return stream
      // Told now, and again each minute until the socket closes.
      let timer: ReturnType<typeof setTimeout> | null = null
      const tell = (): void => {
        deps.used(entry.machine)
        timer = setTimeout(tell, deps.usedEveryMs ?? 60_000)
        timer.unref?.()
      }
      tell()
      stream.once('close', () => {
        if (timer) clearTimeout(timer)
      })
      return stream
    },
  }
}
