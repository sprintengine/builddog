import { removeTestFolder, testDatabaseAt } from '../../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { connect as connectTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { duplexPair } from 'node:stream'
import { afterEach, test } from 'vitest'

import {
  connect,
  webSocketTransport,
  type StudioClient,
  type StudioWebSocketConstructor,
} from '../../../../packages/client-runtime/src/public'
import { STUDIO_SCOPES } from '../../../../packages/studio-protocol/src/public'
import { createContainerRelay, type CarriedMachine } from '../../../server/desktop/container-relay'
import { createFakeAuthenticator, createFakeBackend } from '../../../server/rpc/studio-rpc.test-helper'
import { createStudioRpcServer } from '../../../server/rpc/studio-rpc-server'
import { createStudioWindowListener } from '../../../server/rpc/studio-window-listener'
import type { ChatContainerEntry } from '../../../shared/containers'
import type { TailnetScope } from '../../../shared/tailnet'
import { createTailnetDeviceStore } from './tailnet-devices'
import { createTailnetGatewayServer } from './tailnet-gateway-server'
import { peerStudioTicket } from './tailnet-peer-studio'
import { TAILNET_STUDIO_PATH, TAILNET_WS_TICKET_PATH, tailnetEnvironmentStudioPath } from './tailnet-routes'

// A paired device carried by this desktop to the server in one of its chat
// containers, or to one of its WSL distributions or SSH machines: the real
// tailnet listener on loopback, the relay that the desktop's server links to
// it, and a real Studio server with its window listener standing in for the
// container or the machine. The device names only the server's environment
// id. Everything else (which machine, the route to it, the path and headers of
// the socket there) is this desktop's.

const CONTAINER_ENV = '7d1e2f30-4a5b-4c6d-8e9f-0a1b2c3d4e5f'
const REMADE_ENV = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d'
const SSH_MACHINE_ENV = '99999999-8888-4777-8666-555555555555'
const MACHINE = 'chat0123456789ab'

const cleanups: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => {
  hooks.duringMint = null
  hooks.duringPeerCheck = null
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function until(check: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 300; tries++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail(`timed out waiting for ${what}`)
}

type RigOptions = {
  stopped?: boolean
  serverId?: string
  deviceTickets?: boolean
  handMade?: boolean
  /** The container is the one that the long-lived agents share. */
  residents?: boolean
  /** The server is a WSL distribution's or an SSH machine's of this desktop's, not a container's. */
  machine?: CarriedMachine
  /** Whether that machine's server runs now. */
  running?: boolean
}
// What a test does while the container mints, or while the listener places the socket's peer.
const hooks: { duringMint: (() => void) | null; duringPeerCheck: (() => void) | null } = {
  duringMint: null,
  duringPeerCheck: null,
}

async function rig(options: RigOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-relay-'))
  const devices = createTailnetDeviceStore({ database: testDatabaseAt(dir) })
  // The container's own server and window listener.
  const container = createStudioRpcServer({
    dataDir: '/nonexistent/container',
    version: '0.0.0-test',
    environmentId: options.serverId ?? CONTAINER_ENV,
    backend: createFakeBackend(),
    authenticator: createFakeAuthenticator(),
  })
  const listener = createStudioWindowListener({
    attach: (stream, authenticator) => container.attach(stream, { authenticator, ownWindow: true }),
    // As the server in a container serves a carried device (`studio-rpc-service.ts`).
    attachDevice: (stream, authenticator) =>
      container.attach(stream, {
        authenticator,
        ownWindow: false,
        ownViewFor: (grant) => grant.owner,
        pairedDevice: true,
        audited: true,
      }),
  })
  // What the desktop's relay was asked, and what reached the container.
  const seen = {
    ownerRoutes: [] as string[],
    windowRoutes: [] as string[],
    started: [] as string[],
    used: [] as string[],
    asked: [] as Array<Record<string, unknown>>,
    requestHeads: [] as string[],
    containerIds: [] as string[],
    machinesAsked: [] as CarriedMachine[],
    machineStreams: [] as CarriedMachine[],
  }
  // This desktop's own record of its chat containers (main's, as told to the server).
  const entries: ChatContainerEntry[] = options.machine
    ? []
    : [
        {
          machine: MACHINE,
          environmentId: CONTAINER_ENV,
          workspaceId: options.handMade || options.residents ? null : 'chat-1',
          stopped: options.stopped ?? false,
          place: 'build-box',
          ...(options.handMade ? { chat: false as const } : {}),
          ...(options.residents ? { chat: false as const, residents: true as const } : {}),
        },
      ]
  // The owner connection to the container's server, as the desktop holds it.
  // Its `environment.deviceTicket` is the router's: refused for any other id.
  const ownerClient = {
    welcome: { environment: { id: options.serverId ?? CONTAINER_ENV } },
    supports: (capability: string) => capability !== 'device-tickets' || options.deviceTickets !== false,
    request: async (method: string, params: Record<string, unknown>) => {
      assert.equal(method, 'environment.deviceTicket')
      seen.asked.push(params)
      hooks.duringMint?.()
      if (params.environmentId !== (options.serverId ?? CONTAINER_ENV)) throw new Error('not_found')
      const minted = await listener.deviceTicket({
        deviceId: params.deviceId as string,
        name: params.name as string,
        scopes: params.scopes as never,
        asOwner: params.owner === true,
        owner: 'shell-1',
      })
      const url = new URL(minted.url)
      return { token: minted.token, path: `${url.pathname}${url.search}` }
    },
  } as unknown as StudioClient
  // A fresh stream to the server's window listener, as the front door's `ws` gives one.
  const listenerStream = () => {
    const [gatewaySide, serverSide] = duplexPair()
    listener.accept(serverSide)
    let head = ''
    serverSide.on('data', (chunk: Buffer) => {
      if (!head.includes('\r\n\r\n')) {
        head += chunk.toString('latin1')
        if (head.includes('\r\n\r\n')) seen.requestHeads.push(head.split('\r\n\r\n')[0]!)
      }
    })
    return gatewaySide
  }
  const relay = createContainerRelay({
    containerOf: (environmentId) => {
      seen.containerIds.push(environmentId)
      return entries.find((entry) => entry.environmentId === environmentId) ?? null
    },
    // This desktop's distribution or SSH machine is found by the id that main's registry holds for it.
    machineOf: async (environmentId) => (options.machine && environmentId === CONTAINER_ENV ? options.machine : null),
    running: async (machine) => {
      seen.machinesAsked.push(machine)
      if (options.running === false) return null
      return {
        owner: ownerClient,
        open: async () => {
          seen.machineStreams.push(machine)
          return listenerStream()
        },
      }
    },
    start: async (machine) => {
      seen.started.push(machine)
      entries[0] = { ...entries[0]!, stopped: false }
      return { ok: true }
    },
    owner: async (route) => {
      seen.ownerRoutes.push(route)
      return { client: ownerClient }
    },
    openWindowStream: async (route) => {
      seen.windowRoutes.push(route)
      return listenerStream()
    },
    used: (machine) => seen.used.push(machine),
  })
  const gateway = createTailnetGatewayServer({
    bindAddress: '127.0.0.1',
    port: 0,
    serverName: 'builddog',
    serverVersion: '9.9.9',
    resolveTools: () => [],
    isMutation: () => false,
    devices,
    peers: {
      identify: async () => {
        hooks.duringPeerCheck?.()
        return null
      },
      resolve: async () => null,
    },
    containers: () => relay,
  })
  await gateway.start()
  cleanups.push(async () => {
    await gateway.stop()
    await container.stop(1)
    await listener.stop()
    await removeTestFolder(dir)
  })
  const port = () => gateway.address()!.port
  return {
    devices,
    listener,
    seen,
    port,
    pair(scopes: TailnetScope[]) {
      const minted = devices.mintDevice({ name: 'android-phone', scopes, origin: { kind: 'code', by: null } })
      return { id: minted.device.id, token: minted.deviceToken }
    },
  }
}

type Rig = Awaited<ReturnType<typeof rig>>

async function ticketFor(port: number, token: string, body: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${port}${TAILNET_WS_TICKET_PATH}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return {
    status: response.status,
    body: (await response.json()) as {
      ticket?: string
      studioPath?: string
      error?: { code: string; message: string }
    },
  }
}

async function carriedClient(r: Rig, token: string, environmentId = CONTAINER_ENV): Promise<StudioClient> {
  const NodeWebSocket = (globalThis as unknown as { WebSocket: StudioWebSocketConstructor }).WebSocket
  const client = await connect({
    client: { name: 'Phone' },
    transport: webSocketTransport({
      WebSocket: NodeWebSocket,
      ticket: async () => {
        const minted = await ticketFor(r.port(), token, { environmentId })
        if (!minted.body.ticket) throw new Error(`ticket refused: ${minted.status}`)
        return {
          url: `ws://127.0.0.1:${r.port()}${minted.body.studioPath}?ticket=${encodeURIComponent(minted.body.ticket)}`,
          token: minted.body.ticket,
        }
      },
    }),
    reconnect: false,
  })
  cleanups.push(() => client.close())
  return client
}

/** An upgrade by hand: the status line it is answered with. */
function rawUpgrade(port: number, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connectTcp(port, '127.0.0.1', () => {
      socket.write(
        [
          `GET ${path} HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Version: 13',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          '',
          '',
        ].join('\r\n'),
      )
    })
    let heard = ''
    socket.on('data', (chunk) => {
      heard += chunk.toString('utf8')
      if (heard.includes('\r\n')) {
        resolve(heard.split('\r\n')[0]!)
        socket.destroy()
      }
    })
    socket.on('error', reject)
  })
}

/** The code a request is refused with, or null for one that is not refused for who asked. */
async function refusal(client: StudioClient, method: 'terminal.list' | 'files.readText'): Promise<string | null> {
  const params = method === 'files.readText' ? { path: '/home/dev/project/README.md' } : {}
  try {
    await (client.request as (name: string, value: unknown) => Promise<unknown>)(method, params)
    return null
  } catch (error) {
    const code = (error as { code?: string }).code ?? null
    return code === 'owner_required' || code === 'scope_required' ? code : null
  }
}

test("a device opens a container's chat on that container's server, as itself, with no more than it holds here and never an owner", async () => {
  const r = await rig()
  const phone = r.pair(['workspace:operate', 'conversation:operate'])
  const client = await carriedClient(r, phone.token)
  assert.equal(client.state, 'open')
  assert.equal(client.welcome?.environment?.id, CONTAINER_ENV)
  assert.equal(client.grant.owner, false)
  assert.equal(client.grant.clientId, `carried:${phone.id}`)
  assert.deepEqual(
    [...client.grant.scopes].sort(),
    [
      'conversation:create',
      'conversation:operate',
      'conversation:read',
      'extensions:operate',
      'extensions:read',
      'workspaces:operate',
      'workspaces:read',
    ].sort(),
  )
  // What it may not do here it may not do there: no owner's method, and no file it may not read here.
  assert.equal(await refusal(client, 'terminal.list'), 'owner_required')
  assert.equal(await refusal(client, 'files.readText'), 'scope_required')
  // A read-only device stays read-only there.
  const reader = r.pair(['conversation:read'])
  const readOnly = await carriedClient(r, reader.token)
  assert.deepEqual([...readOnly.grant.scopes].sort(), ['conversation:read', 'extensions:read'])
  // The route is this desktop's own record of the container, and its open chat counts as use.
  assert.deepEqual(r.seen.ownerRoutes, [`ssh:${MACHINE}`, `ssh:${MACHINE}`])
  assert.deepEqual(r.seen.windowRoutes, [`ssh:${MACHINE}`, `ssh:${MACHINE}`])
  assert.deepEqual(r.seen.used, [MACHINE, MACHINE])
})

test("the owner's own device here is the owner's own there, with every scope that it holds here", async () => {
  const r = await rig()
  // A Standard pairing: the device is used as the owner's own on this desktop.
  const desktop = r.pair(['workspace:operate', 'conversation:operate', 'machine:operate'])
  const client = await carriedClient(r, desktop.token)
  assert.equal(client.grant.owner, true)
  assert.equal(client.grant.clientId, `carried:${desktop.id}`)
  // Every scope but deciding who else reaches the machine, as on this desktop.
  assert.deepEqual([...client.grant.scopes].sort(), STUDIO_SCOPES.filter((scope) => scope !== 'access:manage').sort())
  assert.equal(r.seen.asked[0]!.owner, true)
  // An owner's method is not refused for who asks, nor a file for a scope.
  assert.equal(await refusal(client, 'terminal.list'), null)
  assert.equal(await refusal(client, 'files.readText'), null)

  // The same device paired again as less than the owner's own loses the socket, and is carried as less.
  r.devices.updateDeviceScopes(desktop.id, ['conversation:operate'])
  await until(() => client.state !== 'open', "the carried socket to close when the device stops being the owner's own")
  const again = await carriedClient(r, desktop.token)
  assert.equal(again.grant.owner, false)
  assert.equal(await refusal(again, 'terminal.list'), 'owner_required')
})

test('a device names no machine, address or command: whatever else it sends, it reaches the container that the id names, on the path and headers that this desktop writes', async () => {
  const r = await rig()
  const phone = r.pair(['conversation:operate'])
  const minted = await ticketFor(r.port(), phone.token, {
    environmentId: CONTAINER_ENV,
    machine: 'build-box',
    route: 'ssh:build-box',
    address: '100.64.0.9:22',
    command: 'sh -c id',
    path: '/ws',
    scopes: ['access:manage', 'tools:offer'],
  })
  assert.equal(minted.status, 200)
  assert.equal(minted.body.studioPath, tailnetEnvironmentStudioPath(CONTAINER_ENV))
  // The relay was told the id and the device, nothing it sent besides.
  assert.deepEqual(Object.keys(r.seen.asked[0]!).sort(), ['deviceId', 'environmentId', 'name', 'owner', 'scopes'])
  assert.equal(r.seen.asked[0]!.owner, false)
  assert.deepEqual(r.seen.asked[0]!.scopes, [
    'conversation:read',
    'conversation:operate',
    'conversation:create',
    'extensions:read',
    'extensions:operate',
  ])
  // A query or path of the device's own does not reach the container's request line.
  assert.match(
    await rawUpgrade(
      r.port(),
      `${minted.body.studioPath}?ticket=${encodeURIComponent(minted.body.ticket!)}&path=/ws&host=build-box`,
    ),
    / 101 /u,
  )
  await until(() => r.seen.requestHeads.length === 1, 'the carried request')
  const lines = r.seen.requestHeads[0]!.split('\r\n')
  assert.match(lines[0]!, /^GET \/device\?ticket=[A-Za-z0-9_%.~-]+ HTTP\/1\.1$/u)
  assert.ok(lines.includes('Host: 127.0.0.1'))
  assert.ok(!lines.some((line) => /^origin:/iu.test(line)))
})

test('an id that this desktop does not know is refused, and a ticket opens only the path that it was minted for', async () => {
  const r = await rig()
  const phone = r.pair(['conversation:operate', 'machine:operate'])
  // An id of no container, distribution or SSH machine of this desktop's, even to the owner's own device.
  const unknown = await ticketFor(r.port(), phone.token, { environmentId: SSH_MACHINE_ENV })
  assert.equal(unknown.status, 404)
  assert.equal(unknown.body.ticket, undefined)
  assert.deepEqual(r.seen.ownerRoutes, [])
  assert.deepEqual(r.seen.machinesAsked, [])
  // A machine's own name is looked up as an id like any other, and is not one.
  assert.equal((await ticketFor(r.port(), phone.token, { environmentId: MACHINE })).status, 404)
  assert.deepEqual(r.seen.ownerRoutes, [])
  // A route, a path or an address in its place is no environment id.
  for (const named of [`ssh:${MACHINE}`, '../studio', '127.0.0.1'])
    assert.equal((await ticketFor(r.port(), phone.token, { environmentId: named })).status, 400)
  // A ticket of this desktop's own opens no container's path.
  const plain = await ticketFor(r.port(), phone.token, {})
  assert.match(
    await rawUpgrade(r.port(), `${tailnetEnvironmentStudioPath(CONTAINER_ENV)}?ticket=${plain.body.ticket}`),
    / 401 /u,
  )
  // A container's ticket opens neither this desktop's Studio nor another container's path.
  const carried = await ticketFor(r.port(), phone.token, { environmentId: CONTAINER_ENV })
  assert.match(await rawUpgrade(r.port(), `${TAILNET_STUDIO_PATH}?ticket=${carried.body.ticket}`), / 401 /u)
  const again = await ticketFor(r.port(), phone.token, { environmentId: CONTAINER_ENV })
  assert.match(
    await rawUpgrade(r.port(), `${tailnetEnvironmentStudioPath(SSH_MACHINE_ENV)}?ticket=${again.body.ticket}`),
    / 401 /u,
  )
  assert.equal(r.seen.windowRoutes.length, 0)
  // A device that may not read chats is carried nowhere.
  const none = r.pair(['workspace:read'])
  assert.equal((await ticketFor(r.port(), none.token, { environmentId: CONTAINER_ENV })).status, 403)
})

test('a container made again has a server of another id, and a ticket for the one that was paired is refused', async () => {
  const r = await rig({ serverId: REMADE_ENV })
  const phone = r.pair(['conversation:operate'])
  const refused = await ticketFor(r.port(), phone.token, { environmentId: CONTAINER_ENV })
  assert.equal(refused.status, 404)
  assert.equal(refused.body.ticket, undefined)
  // Asked nothing of the server that answers there now.
  assert.deepEqual(r.seen.asked, [])
})

test('opening a chat whose container is stopped starts it first; a container server that admits no device says so in words', async () => {
  const stopped = await rig({ stopped: true })
  const phone = stopped.pair(['conversation:operate'])
  const client = await carriedClient(stopped, phone.token)
  assert.equal(client.state, 'open')
  assert.deepEqual(stopped.seen.started, [MACHINE])

  const old = await rig({ deviceTickets: false })
  const other = old.pair(['conversation:operate'])
  const refused = await ticketFor(old.port(), other.token, { environmentId: CONTAINER_ENV })
  assert.equal(refused.status, 503)
  assert.equal(refused.body.error?.code, 'outdated')
  assert.ok(refused.body.error?.message)
})

test('a container made by hand carries only the owner’s own device, and one that is stopped is not started from afar', async () => {
  const r = await rig({ handMade: true })
  const guest = r.pair(['conversation:operate'])
  const refused = await ticketFor(r.port(), guest.token, { environmentId: CONTAINER_ENV })
  assert.equal(refused.status, 404)
  assert.deepEqual(r.seen.asked, [])
  const owners = r.pair(['conversation:operate', 'machine:operate'])
  const client = await carriedClient(r, owners.token)
  assert.equal(client.grant.owner, true)
  // It is not stopped for being idle, so its use is not told.
  assert.deepEqual(r.seen.used, [])

  const stopped = await rig({ handMade: true, stopped: true })
  const device = stopped.pair(['conversation:operate', 'machine:operate'])
  const asleep = await ticketFor(stopped.port(), device.token, { environmentId: CONTAINER_ENV })
  assert.equal(asleep.status, 503)
  assert.ok(asleep.body.error?.message)
  assert.deepEqual(stopped.seen.started, [])
})

test("the owner's phone opens a chat of a long-lived agent through this desktop, which wakes their container; a guest does not", async () => {
  const r = await rig({ residents: true, stopped: true })
  const guest = r.pair(['conversation:operate'])
  assert.equal((await ticketFor(r.port(), guest.token, { environmentId: CONTAINER_ENV })).status, 404)
  assert.deepEqual(r.seen.started, [])

  const phone = r.pair(['conversation:operate', 'machine:operate'])
  const client = await carriedClient(r, phone.token)
  assert.deepEqual(r.seen.started, [MACHINE])
  assert.equal(client.grant.owner, true)
  assert.deepEqual(r.seen.windowRoutes, [`ssh:${MACHINE}`])
  // Its socket keeps their computer awake, as one to a chat's container does.
  assert.deepEqual(r.seen.used, [MACHINE])
  const { conversations } = await client.request('conversation.list', {})
  assert.ok(Array.isArray(conversations))
})

test('a device removed, or its grant changed, while its socket is open loses the socket; a ticket minted before the removal opens nothing', async () => {
  const r = await rig()
  const phone = r.pair(['conversation:operate'])
  const client = await carriedClient(r, phone.token)
  const unspent = await ticketFor(r.port(), phone.token, { environmentId: CONTAINER_ENV })
  r.devices.revokeDevice(phone.id)
  await until(() => client.state !== 'open', 'the carried socket to close')
  assert.match(
    await rawUpgrade(r.port(), `${tailnetEnvironmentStudioPath(CONTAINER_ENV)}?ticket=${unspent.body.ticket}`),
    / 401 /u,
  )

  const narrowed = r.pair(['conversation:operate'])
  const held = await carriedClient(r, narrowed.token)
  r.devices.updateDeviceScopes(narrowed.id, ['conversation:read'])
  await until(() => held.state !== 'open', 'the carried socket to close on a narrowed grant')
})

test("a paired desktop's window buys a container's ticket by its id; an older desktop, or a container that is gone, says so in words", async () => {
  const r = await rig()
  const desktop = r.pair(['conversation:operate'])
  const target = (port: number) => ({
    endpoint: { host: '127.0.0.1', port },
    deviceToken: desktop.token,
    machineName: 'mac-mini',
  })
  const bought = await peerStudioTicket(target(r.port()), 'file://', CONTAINER_ENV)
  assert.ok(bought.url.includes(`${tailnetEnvironmentStudioPath(CONTAINER_ENV)}?ticket=`))
  const gone = await peerStudioTicket(target(r.port()), 'file://', SSH_MACHINE_ENV).catch((error: unknown) => error)
  assert.equal((gone as { code?: string }).code, 'not_found')
  assert.match((gone as Error).message, /You can’t reach that machine through this computer anymore\. It may/u)

  // A desktop from before carried sockets answers with a ticket to its own Studio.
  const older = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ ticket: 'mctk_old', studioPath: TAILNET_STUDIO_PATH }))
  })
  await new Promise<void>((resolve) => older.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise((resolve) => older.close(resolve)))
  const port = (older.address() as { port: number }).port
  const refused = await peerStudioTicket(target(port), 'file://', CONTAINER_ENV).catch((error: unknown) => error)
  assert.equal((refused as { code?: string }).code, 'outdated')
  assert.match((refused as Error).message, /mac-mini/u)
})

test('a grant narrowed while the container mints a ticket, or while the socket is checked, opens nothing with the wider scopes', async () => {
  const r = await rig()
  const phone = r.pair(['conversation:operate', 'workspace:operate'])
  hooks.duringMint = () => {
    hooks.duringMint = null
    r.devices.updateDeviceScopes(phone.id, ['conversation:read'])
  }
  const refused = await ticketFor(r.port(), phone.token, { environmentId: CONTAINER_ENV })
  assert.equal(refused.status, 409)
  assert.equal(refused.body.ticket, undefined)

  const desktop = r.pair(['conversation:operate', 'workspace:operate'])
  const minted = await ticketFor(r.port(), desktop.token, { environmentId: CONTAINER_ENV })
  assert.equal(minted.status, 200)
  hooks.duringPeerCheck = () => {
    hooks.duringPeerCheck = null
    r.devices.updateDeviceScopes(desktop.id, ['conversation:read'])
  }
  assert.match(await rawUpgrade(r.port(), `${minted.body.studioPath}?ticket=${minted.body.ticket}`), / 401 /u)
  assert.equal(r.seen.windowRoutes.length, 0)
})

test("the owner's own device is carried to a WSL distribution's server and to an SSH machine's, as the owner's own there, and nothing else is opened", async () => {
  for (const machine of [
    { kind: 'wsl', distro: 'Ubuntu' },
    { kind: 'ssh', machine: 'build-box' },
  ] as CarriedMachine[]) {
    const r = await rig({ machine })
    const desktop = r.pair(['conversation:operate', 'machine:operate'])
    const client = await carriedClient(r, desktop.token)
    assert.equal(client.state, 'open')
    assert.equal(client.welcome?.environment?.id, CONTAINER_ENV)
    assert.equal(client.grant.owner, true)
    assert.equal(client.grant.clientId, `carried:${desktop.id}`)
    assert.equal(await refusal(client, 'terminal.list'), null)
    // The machine's own server is reached, by the route that this desktop holds, and no container is opened or told of use.
    assert.deepEqual(r.seen.machineStreams, [machine])
    assert.deepEqual(r.seen.windowRoutes, [])
    assert.deepEqual(r.seen.ownerRoutes, [])
    assert.deepEqual(r.seen.used, [])
    assert.deepEqual(r.seen.started, [])
    assert.equal(r.seen.asked[0]!.owner, true)
    // The same device paired again as less than the owner's own loses the socket.
    r.devices.updateDeviceScopes(desktop.id, ['conversation:operate'])
    await until(
      () => client.state !== 'open',
      "the carried socket to close when the device stops being the owner's own",
    )
  }
})

test('a guest is not carried to a distribution or an SSH machine, and learns nothing more of it than of an unknown id', async () => {
  for (const machine of [
    { kind: 'wsl', distro: 'Ubuntu' },
    { kind: 'ssh', machine: 'build-box' },
  ] as CarriedMachine[]) {
    const r = await rig({ machine })
    const guest = r.pair(['workspace:operate', 'conversation:operate'])
    const refused = await ticketFor(r.port(), guest.token, { environmentId: CONTAINER_ENV })
    assert.equal(refused.status, 404)
    assert.equal(refused.body.ticket, undefined)
    const unknown = await ticketFor(r.port(), guest.token, { environmentId: SSH_MACHINE_ENV })
    assert.equal(refused.body.error?.message, unknown.body.error?.message)
    // Its server was not even asked whether it runs.
    assert.deepEqual(r.seen.machinesAsked, [])
    assert.deepEqual(r.seen.asked, [])
  }
})

test('a distribution or an SSH machine whose server is not running is not started for a device, and says so in words', async () => {
  for (const machine of [
    { kind: 'wsl', distro: 'Ubuntu' },
    { kind: 'ssh', machine: 'build-box' },
  ] as CarriedMachine[]) {
    const r = await rig({ machine, running: false })
    const desktop = r.pair(['conversation:operate', 'machine:operate'])
    const refused = await ticketFor(r.port(), desktop.token, { environmentId: CONTAINER_ENV })
    assert.equal(refused.status, 503)
    assert.equal(refused.body.error?.code, 'unavailable')
    assert.match(
      refused.body.error?.message ?? '',
      /That machine's BuildDog server isn't running, and you can't start it/u,
    )
    assert.deepEqual(r.seen.machinesAsked, [machine])
    assert.deepEqual(r.seen.started, [])
    assert.deepEqual(r.seen.asked, [])
  }
})

test('a distribution whose server answers with another id is refused, as a container made again is', async () => {
  const r = await rig({ machine: { kind: 'wsl', distro: 'Ubuntu' }, serverId: REMADE_ENV })
  const desktop = r.pair(['conversation:operate', 'machine:operate'])
  const refused = await ticketFor(r.port(), desktop.token, { environmentId: CONTAINER_ENV })
  assert.equal(refused.status, 404)
  assert.deepEqual(r.seen.asked, [])
})
