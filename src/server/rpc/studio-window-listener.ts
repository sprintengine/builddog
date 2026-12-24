import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'

import type { StudioWindowTicket } from '../../shared/studio-connection'
import { acceptWebSocket, refuseUpgrade, webSocketKeyOf, webSocketStream } from '../web/web-socket'
import { createTicketAuthenticator, mintStudioTicket } from './studio-frame-port'
import type { StudioRpcConnection } from './studio-rpc-connection'
import type { StudioAuthenticator } from './studio-rpc-types'
import type { StudioGrant, StudioScope } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

// Studio's own windows reach their server here: a WebSocket on 127.0.0.1, the
// Studio protocol on `/ws` and nothing else. A loopback port is open to every
// process on the machine and every page a browser on it shows, so the socket
// rests on authentication, not on where it listens:
//
// - Each connection presents a ticket main asked for on behalf of one of its
//   windows: 32 random bytes, kept here only as a hash, good once, for thirty
//   seconds, and only from the origin of the document it was minted for.
//   The ticket rides the upgrade's query, so a socket without one is refused
//   before it opens, and the hello presents it again as its credential.
// - The `Host` must name 127.0.0.1 itself (no DNS rebinding), and the
//   `Origin` the window's (no page on another site, which a browser would
//   label with its own origin).
// - A window's connections end when main says the window has gone: closed,
//   crashed or navigated away. Nothing a window held survives it.
//
// A paired device that the desktop carries here (a chat's own container,
// opened from the desktop's paired phone or another computer's window) comes in
// on `/device`, with a ticket the desktop's shell asked for on its own
// connection. It carries no origin, since only the desktop writes that upgrade,
// and its grant is what the device holds on that desktop: the owner's own only
// where it is the owner's own there. Its connections end with the desktop's
// connection that asked, so the device can reach this server only for as long
// as the desktop can.
//
// The window holds nothing longer-lived than a ticket, so there is no token to
// renew: each reconnect asks main for a fresh one, and main asks the server it
// is talking to now, which is how a restarted server, on a new port, is found.

/** How long a ticket waits for its socket. */
export const WINDOW_TICKET_TTL_MS = 30_000
/** Outstanding tickets kept at once; past this the oldest go. */
const MAX_OUTSTANDING_TICKETS = 256
/** A window has one connection, and a few more while it reconnects or an aux view of it opens its own. */
const MAX_CONNECTIONS_PER_WINDOW = 4
/** The path the protocol is served on. */
const WINDOW_SOCKET_PATH = '/ws'

export type StudioWindowListenerOptions = {
  /**
   * Serve a connection the listener admitted, for the window its ticket was
   * minted for; its hello must present the given authenticator's ticket.
   */
  attach(stream: Duplex, authenticator: StudioAuthenticator, windowKey: string): StudioRpcConnection
  /**
   * Serve a connection admitted on `/device`: a paired device that the
   * desktop holding this Studio carries here, its hello presenting the given
   * authenticator's ticket. Without it, `/device` is not served.
   */
  attachDevice?(stream: Duplex, authenticator: StudioAuthenticator): StudioRpcConnection
  now?: () => number
  log?: (line: string) => void
}

export type StudioWindowTicketRequest = {
  /** The window this connection is for, as main names it; revoked together. */
  windowKey: string
  /** The `Origin` the window's socket will carry. */
  origin: string
}

export type StudioDeviceTicketRequest = {
  /** The device as the desktop that carries it names it. */
  deviceId: string
  name: string
  /** Exactly what it may do here: the protocol's validator held these to the carried ceiling. */
  scopes: readonly StudioScope[]
  /** The device is the owner's own on the desktop that carries it, and so here. */
  asOwner: boolean
  /** The desktop's connection that asked: the device's connections end with it. */
  owner: string
}

export type StudioWindowListener = {
  /** Mint a ticket for one connection of a window, listening first if this is the first. */
  ticket(request: StudioWindowTicketRequest): Promise<StudioWindowTicket>
  /** The window has gone: its outstanding tickets are void and its connections end. */
  revokeWindow(windowKey: string): void
  /**
   * Mint a ticket for one connection of a carried device on `/device`: good
   * once, for thirty seconds, with no `Origin`, served with the device's grant
   * as the desktop named it.
   */
  deviceTicket(request: StudioDeviceTicketRequest): Promise<StudioWindowTicket>
  /** The desktop's connection `owner` has closed: the devices it asked for are let go. */
  revokeOwner(owner: string): void
  /**
   * Serve a byte stream as if it had connected to the listener: a window's
   * socket the desktop that holds this Studio carried here (the front door's
   * `ws`). It is held to everything a socket on the port is: the path, the
   * `Host`, the ticket and its origin.
   */
  accept(stream: Duplex): void
  /** Where the listener is, once it is: `ws://127.0.0.1:<port>`. */
  address(): string | null
  stop(): Promise<void>
}

/** How long a carried device waits before it connects again, once the desktop that carried it has gone. */
const OWNER_GONE_RETRY_MS = 1_000

/** The path a carried device's socket is served on. */
const DEVICE_SOCKET_PATH = '/device'

function hashTicket(ticket: string): string {
  return createHash('sha256').update(ticket).digest('base64url')
}

/** The host name a `Host` header names, without its port. */
function hostName(host: string | undefined): string | null {
  if (!host) return null
  try {
    return new URL(`http://${host}`).hostname
  } catch {
    return null
  }
}

/** Tickets waiting for their socket, each good once and held by its hash alone. */
function createTicketBook<Entry>(now: () => number) {
  const waiting = new Map<string, { entry: Entry; mintedAt: number }>()
  const prune = () => {
    const cutoff = now() - WINDOW_TICKET_TTL_MS
    for (const [hash, { mintedAt }] of waiting) if (mintedAt < cutoff) waiting.delete(hash)
    while (waiting.size > MAX_OUTSTANDING_TICKETS) waiting.delete(waiting.keys().next().value!)
  }
  return {
    mint(entry: Entry): string {
      prune()
      const ticket = mintStudioTicket()
      waiting.set(hashTicket(ticket), { entry, mintedAt: now() })
      return ticket
    },
    /** What the ticket was minted for. It is spent by being presented, whatever happens next. */
    spend(ticket: string): Entry | null {
      prune()
      const hash = hashTicket(ticket)
      const held = waiting.get(hash)
      waiting.delete(hash)
      return held?.entry ?? null
    },
    void(which: (entry: Entry) => boolean): void {
      for (const [hash, { entry }] of waiting) if (which(entry)) waiting.delete(hash)
    },
  }
}

export function createStudioWindowListener(options: StudioWindowListenerOptions): StudioWindowListener {
  const now = options.now ?? Date.now
  const windows = createTicketBook<StudioWindowTicketRequest>(now)
  const devices = createTicketBook<StudioDeviceTicketRequest>(now)
  const connections = new Map<string, StudioRpcConnection[]>()
  // A carried device's connections, by the desktop's connection that asked for them.
  const carried = new Map<string, StudioRpcConnection[]>()
  let server: Server | null = null
  let port: number | null = null
  let listening: Promise<number> | null = null
  let stopped = false

  /** Hold a connection under who it goes with; answers all of theirs that are still open. */
  function admit(held: Map<string, StudioRpcConnection[]>, key: string, connection: StudioRpcConnection) {
    if (connection.isClosed()) return []
    const theirs = [...(held.get(key) ?? []).filter((entry) => !entry.isClosed()), connection]
    held.set(key, theirs)
    return theirs
  }

  /** Refuse an upgrade, and say why in the log: the code, never the ticket. */
  function refuse(socket: Duplex, status: number, code: string): void {
    options.log?.(`window listener refused a socket: ${code}`)
    refuseUpgrade(socket, status, code)
  }

  function handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(request.url ?? '/', 'ws://127.0.0.1')
    const device = url.pathname === DEVICE_SOCKET_PATH && options.attachDevice !== undefined
    if (!device && url.pathname !== WINDOW_SOCKET_PATH) return refuse(socket, 404, 'not_found')
    // Named by its address, never by a name: a page whose own host name a DNS
    // server rebinds to 127.0.0.1 still says that name here.
    if (hostName(request.headers.host) !== '127.0.0.1') return refuse(socket, 403, 'wrong_host')
    const key = webSocketKeyOf(request)
    if (!key.ok) return refuse(socket, 400, key.code)
    const ticket = url.searchParams.get('ticket')
    if (!ticket) return refuse(socket, 401, 'ticket_required')
    if (device) return admitDevice(ticket, key.key, request, socket, head)
    const entry = windows.spend(ticket)
    if (!entry) return refuse(socket, 401, 'ticket_spent_or_expired')
    // The socket comes from the document the ticket was minted for. A page
    // loaded from a file says `file://` (checked with this repository's
    // Electron); `null` is any opaque origin (a sandboxed frame, a `data:`
    // page), so it is refused.
    if (request.headers.origin !== entry.origin) {
      options.log?.(`window listener expected origin ${entry.origin}, heard ${request.headers.origin ?? 'none'}`)
      return refuse(socket, 403, 'origin_refused')
    }
    const stream = webSocketStream(acceptWebSocket(socket, key.key, head))
    const connection = options.attach(stream, createTicketAuthenticator(ticket, { now }), entry.windowKey)
    const held = admit(connections, entry.windowKey, connection)
    while (held.length > MAX_CONNECTIONS_PER_WINDOW)
      held.shift()?.bye('revoked', copy.server.rpc.studioWindowListener.thisWindowOpenedANewer)
  }

  /** A carried device's socket: the ticket the shell asked for it, no origin at all, and the grant the shell named. */
  function admitDevice(ticket: string, key: string, request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const entry = devices.spend(ticket)
    if (!entry) return refuse(socket, 401, 'ticket_spent_or_expired')
    // A browser always says where its page came from; the desktop that carries a device says nothing.
    if (request.headers.origin !== undefined) return refuse(socket, 403, 'origin_refused')
    const grant: StudioGrant = {
      clientId: `carried:${entry.deviceId}`,
      name: entry.name,
      owner: entry.asOwner,
      scopes: [...entry.scopes],
      // As a device paired with the desktop: the person who paired it let it drive that desktop's chats.
      ceiling: 'bypass',
    }
    const stream = webSocketStream(acceptWebSocket(socket, key, head))
    const connection = options.attachDevice!(stream, createTicketAuthenticator(ticket, { now, grant: () => grant }))
    admit(carried, entry.owner, connection)
  }

  function listen(): Promise<number> {
    listening ??= new Promise<number>((resolve, reject) => {
      const next = createServer((_request, response) => {
        response.writeHead(404, { 'Content-Length': '0', Connection: 'close' })
        response.end()
      })
      next.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        try {
          handleUpgrade(request, socket, head)
        } catch (error) {
          options.log?.(`window listener upgrade: ${errorMessage(error)}`)
          refuseUpgrade(socket, 400, 'bad_request')
        }
      })
      next.once('error', (error) => {
        listening = null
        reject(error)
      })
      next.listen(0, '127.0.0.1', () => {
        server = next
        port = (next.address() as AddressInfo).port
        options.log?.(`window listener on 127.0.0.1:${port}`)
        resolve(port)
      })
    })
    return listening
  }

  /** Mint a ticket for one connection on `path`, listening first if this is the first. */
  async function mint<Entry>(path: string, book: { mint(entry: Entry): string }, entry: Entry) {
    // A server on its way out mints nothing: the window asks again, and finds its successor.
    if (stopped) throw new Error(copy.server.rpc.studioWindowListener.buildDogIsClosingSoThis)
    const listeningOn = await listen()
    // Stopped while it started listening: no ticket for a listener that is gone.
    if (stopped) throw new Error(copy.server.rpc.studioWindowListener.buildDogIsClosingSoThis)
    const token = book.mint(entry)
    return { url: `ws://127.0.0.1:${listeningOn}${path}?ticket=${encodeURIComponent(token)}`, token }
  }

  return {
    ticket: ({ windowKey, origin }) => mint(WINDOW_SOCKET_PATH, windows, { windowKey, origin }),
    accept(stream) {
      if (stopped) {
        stream.destroy()
        return
      }
      // An HTTP server takes any duplex as a connection (Node's 'connection' event).
      void listen().then(
        () => {
          if (!server || stopped) stream.destroy()
          else server.emit('connection', stream)
        },
        () => stream.destroy(),
      )
    },
    async deviceTicket(request) {
      if (!options.attachDevice) throw new Error(copy.server.rpc.studioWindowListener.admitsNoDevice)
      return mint(DEVICE_SOCKET_PATH, devices, { ...request, scopes: [...request.scopes] })
    },
    revokeOwner(owner) {
      devices.void((entry) => entry.owner === owner)
      // Not a revoke: the device's client connects again, through the desktop's next connection here.
      for (const connection of carried.get(owner) ?? [])
        connection.bye(
          'shutting_down',
          copy.server.rpc.studioWindowListener.theDesktopCarryingThisDeviceLeft,
          OWNER_GONE_RETRY_MS,
        )
      carried.delete(owner)
    },
    revokeWindow(windowKey) {
      // Main names each document afresh, so a key once revoked is never asked for again.
      windows.void((entry) => entry.windowKey === windowKey)
      for (const connection of connections.get(windowKey) ?? [])
        connection.bye('revoked', copy.server.rpc.studioWindowListener.thisWindowHasClosedIts)
      connections.delete(windowKey)
    },
    address: () => (port === null ? null : `ws://127.0.0.1:${port}`),
    async stop() {
      stopped = true
      const closing = server
      server = null
      port = null
      listening = null
      windows.void(() => true)
      devices.void(() => true)
      connections.clear()
      carried.clear()
      if (!closing) return
      closing.closeAllConnections()
      await new Promise<void>((resolve) => closing.close(() => resolve()))
    },
  }
}
