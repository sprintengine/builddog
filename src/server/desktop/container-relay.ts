import type { Duplex } from 'node:stream'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { STUDIO_DEVICE_TICKETS_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import type { TailnetContainerRelay } from '../../main/automation/tailnet/tailnet-studio-endpoint'
import type { ChatContainerEntry } from '../../shared/containers'
import { copy } from '../../shared/copy'

// How this desktop carries a paired device to a container that it made
// (docs/design/container-chats.md, "Paired devices and the phone"). A device
// names only the environment id of the server in the container. That id is
// looked up among the containers that this desktop made, and nothing else: an
// SSH machine, a WSL distribution, or an id this desktop does not know is
// refused, so a device never reaches a machine by naming it. The route to the
// container is this desktop's own (`ssh:<machine>` from main's records), and
// the device supplies no address, name or command.
//
// A chat's own container carries any paired device that may read chats. A
// container made by hand carries only the owner's own device (one that holds
// `machine:operate` here), which learned it from the shared list of places:
// it holds no chat of this desktop's, so a guest here has nothing there that
// it may do here. A stopped one made by hand is not started from afar.
//
// Opening a chat whose container is stopped starts it. The server in the
// container must still be the one that the device was paired with: one whose
// id differs is a container made again, and is refused. It mints the device's
// ticket on this desktop's owner connection, so the device's connection ends
// with that connection. While a carried socket is open, the container counts
// as used, as a window that has the chat open does.

export type ContainerRelayDeps = {
  /** This desktop's container whose server has this id, chat's own or made by hand; null for any other id. */
  containerOf(environmentId: string): ChatContainerEntry | null
  /** Start a stopped chat container (main's), answered once its server answers. */
  start(machine: string): Promise<{ ok: true } | { ok: false; message: string }>
  /** This desktop's owner client of a machine's server. */
  owner(route: string): Promise<{ client: StudioClient }>
  /** A fresh stream to a chat container's window listener. */
  openWindowStream(route: string): Promise<Duplex>
  /** The container's chat is open on a device now. */
  used(machine: string): void
  /** How often a carried socket counts as use while it is open. */
  usedEveryMs?: number
  /** How long the server in the container has to mint a device's ticket. */
  ticketTimeoutMs?: number
}

/** How long the server in a container has to mint a device's ticket, once it has answered. */
const TICKET_TIMEOUT_MS = 30_000

const routeOf = (machine: string) => `ssh:${machine}`

export function createContainerRelay(deps: ContainerRelayDeps): TailnetContainerRelay {
  const words = copy.server.desktop.containerRelay
  return {
    async ticket(environmentId, device) {
      const entry = deps.containerOf(environmentId)
      if (!entry) return { ok: false, code: 'unknown_route', message: words.notAContainerHere }
      if (entry.chat === false && !device.owner)
        return { ok: false, code: 'unknown_route', message: words.notAContainerHere }
      if (entry.chat === false && entry.stopped)
        return { ok: false, code: 'unavailable', message: words.handMadeStopped }
      if (entry.stopped) {
        const started = await deps.start(entry.machine)
        if (!started.ok) return { ok: false, code: 'unavailable', message: started.message }
      }
      let client: StudioClient
      try {
        client = (await deps.owner(routeOf(entry.machine))).client
      } catch (error) {
        return {
          ok: false,
          code: 'unavailable',
          message: words.didNotAnswer(error instanceof Error ? error.message : String(error)),
        }
      }
      // A container made again has a server of another id: the device was not paired with it.
      if (client.welcome?.environment?.id !== environmentId)
        return { ok: false, code: 'unknown_route', message: words.notAContainerHere }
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
        return {
          ok: false,
          code: 'unavailable',
          message: words.didNotAnswer(error instanceof Error ? error.message : String(error)),
        }
      } finally {
        clearTimeout(timer)
      }
    },
    async open(environmentId) {
      const entry = deps.containerOf(environmentId)
      if (!entry) throw new Error(words.notAContainerHere)
      const stream = await deps.openWindowStream(routeOf(entry.machine))
      // A container made by hand is not stopped for being idle, so its use is not told.
      if (entry.chat === false) return stream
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
