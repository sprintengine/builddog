import { timingSafeEqual } from 'node:crypto'
import type { Duplex } from 'node:stream'

import {
  STUDIO_CARRIED_DEVICE_SCOPES,
  type StudioCarriedDeviceScope,
  type StudioGrant,
} from '../../../../packages/studio-protocol/src/public'
import type { StudioAuthenticator, StudioWorkBudget } from '../../../server/rpc/studio-rpc-types'
import { tailnetDeviceIsOwners, tailnetDeviceStudioScopes, type TailnetDevice } from '../../../shared/tailnet'
import type { TailnetDeviceStore } from './tailnet-devices'
import { copy } from '../../../shared/copy'

// A paired device on the Studio protocol (`/tailnet/v1/studio`): the phone and
// another desktop's window speak the one contract every client speaks, to the
// same Studio server this machine's own windows use.
//
// - The socket is opened with a ticket from `ws-ticket`, minted behind the
//   device token and the peer's tailnet node, good once for thirty seconds.
//   Its hello presents the same ticket, so the connection is the device's and
//   no other's.
// - The grant is the device's as it stands now: read from the device store at
//   every request the connection makes (the router asks `grantFor` each time),
//   so a narrowed pairing applies to the next frame and a removed one closes
//   the connection.
// - What its scopes carry is `tailnetDeviceStudioScopes` (src/shared/tailnet.ts),
//   and nothing else. A device paired with `machine:operate` holds an owner's
//   grant without `access:manage`: it does what the desktop's own window does
//   here. A device with a shell is trusted as the owner; the pairing controls
//   are simply not offered to it.

/** The Studio server the endpoint hands an admitted socket to. */
export type TailnetStudioHost = {
  /**
   * Serve one device's socket under the authenticator given; it ends when the
   * stream does. Its requests count against `budget`, the device's one budget
   * over all its sockets and tool streams.
   */
  attach(stream: Duplex, authenticator: StudioAuthenticator, budget: StudioWorkBudget): void
}

/**
 * The servers that this desktop holds, for a paired device to reach through
 * this desktop (`/tailnet/v1/environments/<id>/studio`): the containers that
 * it made, and its WSL distributions and SSH machines. The device names only
 * the environment id of the server there. The desktop finds the server by that
 * id among its own places, and refuses any other id, so every other machine
 * stays unreachable. A chat's own container carries any device that may read
 * chats. A container made by hand, a WSL distribution and an SSH machine carry
 * only the owner's own device (owner rulings 2026-12-13 and 2026-12-18), and
 * none of them is started for a device. The server there admits the device by
 * a ticket that the desktop asks it for, with the grant that the device holds
 * here (`carriedDeviceGrant`).
 */
export type TailnetContainerRelay = {
  /**
   * A device ticket on the server that has this environment id, or why there
   * is none. Starts a stopped chat container, and nothing else.
   */
  ticket(
    environmentId: string,
    device: { deviceId: string; name: string } & CarriedDeviceGrant,
  ): Promise<{ ok: true; token: string; path: string } | { ok: false; code: string; message: string }>
  /** A fresh stream to that server's window listener (the front door's `ws`). */
  open(environmentId: string): Promise<Duplex>
}

/** What a paired device may do on a server that this desktop carries it to. */
export type CarriedDeviceGrant = { owner: boolean; scopes: StudioCarriedDeviceScope[] }

/**
 * What a paired device may do on a server that this desktop carries it to:
 * what it may do here, no less and no more (owner ruling 2026-12-10, widened
 * to containers made by hand, for the owner's own device, on 2026-12-13, and
 * to this desktop's WSL distributions and SSH machines, for the owner's own
 * device, on 2026-12-18). A chat in a chat's own container is one of this
 * desktop's chats that runs elsewhere, so a device does there what it does in
 * any chat here. The owner's own device here (`machine:operate`) is the
 * owner's own there too, which gives it a terminal, git and the rest of an
 * owner's methods there. For a container that is safe because the container
 * is the sandbox: it holds only its clone and the logins that every container
 * on its host shares. For a distribution or an SSH machine it is safe because
 * this desktop's owner already drives that machine from here as its owner,
 * and the device already holds every right of the owner's on this desktop,
 * which reaches the machine itself. A device that is
 * not the owner's own here is not the owner's own there, and holds the same
 * scopes there as here, never one more. Deciding who else reaches a machine
 * (`access:manage`) is no device's here, so it is no device's there.
 */
export function carriedDeviceGrant(device: TailnetDevice): CarriedDeviceGrant {
  const held = new Set<string>(tailnetDeviceStudioScopes(device.scopes))
  return {
    owner: tailnetDeviceIsOwners(device.scopes),
    scopes: STUDIO_CARRIED_DEVICE_SCOPES.filter((scope) => held.has(scope)),
  }
}

/** A device's client id on the Studio protocol: its own, kept apart from apps and browsers. */
export function tailnetStudioClientId(deviceId: string): string {
  return `tailnet:${deviceId}`
}

/** The grant a paired device holds on the Studio protocol, from the device as it stands. */
export function tailnetDeviceGrant(device: TailnetDevice): StudioGrant {
  return {
    clientId: tailnetStudioClientId(device.id),
    name: device.name,
    owner: tailnetDeviceIsOwners(device.scopes),
    scopes: tailnetDeviceStudioScopes(device.scopes),
    // A device has always chosen any preset for a chat it drives or starts
    // (the lane and the gateway's tools put no ceiling on one): the person who
    // paired it chose to let it drive this machine's chats.
    ceiling: 'bypass',
  }
}

/**
 * The origin a desktop window's socket may say, when the ticket it asked for
 * named it: a window loaded from the app's files (`file://`), or from the
 * development server on the machine it runs on. A page served on loopback
 * could say the latter too, so the origin is never the credential: the
 * single-use ticket, minted behind the device token that only the desktop's
 * main process holds, is.
 */
export function isDesktopWindowOrigin(origin: string): boolean {
  if (origin === 'file://') return true
  try {
    const url = new URL(origin)
    return (
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1') &&
      url.port !== '' &&
      url.origin === origin
    )
  } catch {
    return false
  }
}

function sameSecret(presented: string, expected: string): boolean {
  const a = Buffer.from(presented)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Who may say hello on one admitted socket: the device the ticket was minted
 * for, presenting that same ticket, once.
 */
export function createTailnetDeviceAuthenticator(input: {
  devices: Pick<TailnetDeviceStore, 'listDevices' | 'onDeviceRevoked' | 'onDeviceScopesChanged' | 'recordSeen'>
  deviceId: string
  ticket: string
  /** The node the socket came from, recorded as the device's last sighting. */
  peerNode?: string | null
}): StudioAuthenticator {
  const clientId = tailnetStudioClientId(input.deviceId)
  const current = (): TailnetDevice | null =>
    input.devices.listDevices().find((device) => device.id === input.deviceId) ?? null
  let spent = false
  return {
    authenticate(auth) {
      if (spent || !('token' in auth) || !sameSecret(auth.token, input.ticket))
        return { ok: false, message: copy.main.automation.tailnet.tailnetStudioEndpoint.thisConnectionsTicketIsSpent }
      const device = current()
      if (!device)
        return { ok: false, message: copy.main.automation.tailnet.tailnetStudioEndpoint.thisDeviceIsNoLonger }
      spent = true
      return { ok: true, grant: tailnetDeviceGrant(device) }
    },
    grantFor(id) {
      if (!spent || id !== clientId) return null
      const device = current()
      return device ? tailnetDeviceGrant(device) : null
    },
    onRevoked: (listener) =>
      input.devices.onDeviceRevoked((revoked) => {
        if (revoked === input.deviceId) listener(clientId)
      }),
    onGrantChanged: (listener) =>
      input.devices.onDeviceScopesChanged((device) => {
        if (device.id === input.deviceId) listener(clientId)
      }),
    recordSeen: () => input.devices.recordSeen(input.deviceId, input.peerNode ?? null),
  }
}
