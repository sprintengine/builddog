import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { createServer, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, test as anywhere } from 'vitest'

import {
  connect,
  StudioError,
  webSocketTransport,
  type StudioClient,
  type StudioWebSocketConstructor,
} from '../../../packages/client-runtime/src/public'
import { socketTransport } from '../../../packages/agent-sdk/src/node'
import type { EnvironmentId } from '../../../packages/studio-protocol/src/environment'
import type { MeshConnection, PlaceIntroduction } from '../../../packages/studio-protocol/src/public'
import { writeTailnetSettings } from '../../main/automation/tailnet/tailnet-settings'
import { pairingUrl } from '../../main/automation/tailnet/tailnet-service'
import { TEST_TAILSCALE_CLI_ENV } from '../../main/automation/tailnet/tailscale-cli'
import { parseTailnetEndpoint, requestTailnetJson } from '../../main/automation/tailnet/tailnet-remote-client'
import { peerStudioTicket } from '../../main/automation/tailnet/tailnet-peer-studio'
import {
  TAILNET_MCP_PATH,
  TAILNET_OAUTH_AUTHORIZE_PATH,
  TAILNET_OAUTH_REGISTER_PATH,
  TAILNET_OAUTH_TOKEN_PATH,
  TAILNET_PAIR_PATH,
} from '../../main/automation/tailnet/tailnet-routes'
import { ownSharedPlaces } from '../../main/environments/own-places'
import { conversationNewChatSeed } from '../../renderer/src/components/workspace/conversationSpawnOptions'
import { defaultAgent, type AgentState } from '../../shared/agent-state'
import { copy } from '../../shared/copy'
import type { EnvironmentEntry } from '../../shared/environments'
import type { McpToolResult } from '../../shared/modules/mcp-tools'
import { sharedPlacesOf } from '../../shared/shared-places'
import { TAILNET_SCOPES } from '../../shared/tailnet'
import { createStudioCore, type StudioCore } from '../core/studio-core'
import { createStudioGateway, type StudioGateway } from '../core/studio-gateway'
import { createStudioRpc } from '../core/studio-rpc'
import { readStudioEnvironmentId } from '../environment/environment-id'
import { createNodeStudioPlatform, installStudioPlatform, resetStudioPlatform } from '../platform/platform'
import { REMOVED_PLACES_FILE } from './removed-places'
import type { OwnSharedPlace } from './shared-places-service'

// The stand-in tailscale command is a script with a shebang, which Windows cannot start.
const test = anywhere.skipIf(process.platform === 'win32')

// The machine hub end to end: three real BuildDog servers in this process, A
// (`mac-mini`), B (`build-box`) and C (`dev-macbook-air`). Each has its own
// data folder, its own core, gateway and Studio RPC, and its own tailnet
// listener on loopback. They are paired through those listeners as a person
// pairs two machines, and every step after that is the real RPC over real
// sockets: the owner socket of each machine for what the person does there,
// and the tailnet listeners for everything between machines. A phone
// (`android-phone`) is a plain client of the listeners, as the phone's own
// client is.
//
// One seam is faked: who a tailnet peer is. On a real tailnet each machine
// has an address of its own, and `tailscale whois` names the node behind it.
// Here every socket comes from 127.0.0.1. So the test gives each machine and
// the phone a tailnet address of its own (100.100.0.x), and reports it as the
// remote address of each socket that a tailnet listener accepts from it. The
// address is found from the source port of the socket and the machine that
// opened it, which an AsyncLocalStorage carries through each machine's own
// work. `tailscale whois` is then answered from the same table by the
// repository's stand-in CLI (tests/docker/bin/tailscale), through the switch
// that a build which is not packaged reads (`BUILDDOG_TEST_TAILSCALE_CLI`).
// Everything above that runs as it does in the app: the binding of each device
// to its node, the check of that binding on every call, the shared list, the
// introductions, the records and the mesh.
//
// Three other things stand in for the desktop around a server, and each is
// said where it is done: the desktop's main process, which says a machine's
// own places to its server; the agent, whose tool calls are made on the
// gateway's tool table in this process rather than over the MCP socket; and a
// browser tab, which is an owner's connection that says it is a web client.

// ── The fake tailnet ────────────────────────────────────────────────────────

type NodeName = 'mac-mini' | 'build-box' | 'dev-macbook-air' | 'android-phone'

const TAILNET: Record<NodeName, string> = {
  'mac-mini': '100.100.0.11',
  'build-box': '100.100.0.12',
  'dev-macbook-air': '100.100.0.13',
  'android-phone': '100.100.0.14',
}

/** The stable node id that the stand-in CLI's whois answers for a node. */
const nodeId = (node: NodeName) => `n${node}CNTRL`

/** The node whose work is running now: a socket comes from the node that opened it. */
const onNode = new AsyncLocalStorage<NodeName>()
/** Every client socket in this process that is still open, with the node that opened it. */
const clientSockets = new Map<Socket, NodeName | undefined>()
/** The tailnet listeners' ports: only a socket that one of them accepts is given a tailnet address. */
const listenerPorts = new Set<number>()

const realRemoteAddress = Object.getOwnPropertyDescriptor(Socket.prototype, 'remoteAddress')!.get!

subscribe('net.client.socket', (message) => {
  const socket = (message as { socket: Socket }).socket
  clientSockets.set(socket, onNode.getStore())
  socket.once('close', () => clientSockets.delete(socket))
})

subscribe('net.server.socket', (message) => {
  const socket = (message as { socket: Socket }).socket
  Object.defineProperty(socket, 'remoteAddress', {
    configurable: true,
    get(this: Socket) {
      const real = realRemoteAddress.call(this) as string | undefined
      if (this.localPort === undefined || !listenerPorts.has(this.localPort)) return real
      for (const [client, node] of clientSockets)
        if (node && client.localPort === this.remotePort && client.remotePort === this.localPort) return TAILNET[node]
      return real
    },
  })
})

// ── Waiting ─────────────────────────────────────────────────────────────────

async function until<T>(read: () => T | Promise<T>, what: string, timeoutMs = 20_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value) return value as NonNullable<T>
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`)
    await new Promise((done) => setTimeout(done, 100))
  }
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

// ── A machine ───────────────────────────────────────────────────────────────

type Machine = {
  node: NodeName
  dataDir: string
  environmentId: EnvironmentId
  port: number
  core: StudioCore
  gateway: StudioGateway
  rpc: ReturnType<typeof createStudioRpc>
  /** The person at this machine: an owner's connection to its Studio, over its owner socket. */
  owner: StudioClient
  /** Run work as this machine, so that the sockets which it opens come from its node. */
  run<T>(work: () => T): T
  stop(): Promise<void>
}

let scratch = ''
let savedHome: string | undefined
const machines: Machine[] = []
const cleanups: Array<() => unknown> = []

/** Start a machine, or start it again on the data folder and port that it had. */
async function startMachine(node: NodeName, again?: { port: number }): Promise<Machine> {
  return onNode.run(node, async () => {
    const dataDir = join(scratch, node)
    await mkdir(dataDir, { recursive: true, mode: 0o700 })
    const port = again?.port ?? (await freePort())
    listenerPorts.add(port)
    // The tailnet listener is off until a person turns it on; this is that.
    writeTailnetSettings(dataDir, { enabled: true, port, notifications: false })
    const platform = createNodeStudioPlatform({
      dataDir,
      logsDir: join(dataDir, 'logs'),
      packaged: false,
      version: '0.0.0-test',
    })
    const core = createStudioCore(platform, { role: 'server' })
    const gateway = createStudioGateway(core, { tailnetBindAddress: '127.0.0.1' })
    const environmentId = readStudioEnvironmentId(dataDir) as EnvironmentId
    // The desktop's main process says its own places to its server, whole,
    // each time that they change (app-services.ts). Here the test is that
    // shell: the places come from the same function, over the machine's own
    // pairings, each with the environment id that its Studio answered.
    const ownListeners = new Set<(places: OwnSharedPlace[]) => void>()
    const tellOwnPlaces = () => {
      const mesh = gateway.mesh().listConnections()
      const environments = mesh.flatMap((connection) =>
        connection.environmentId
          ? [
              {
                environmentId: connection.environmentId,
                displayName: connection.machineName,
                routes: [{ kind: 'tailnet', connection: connection.id }],
              } as unknown as EnvironmentEntry,
            ]
          : [],
      )
      const places = ownSharedPlaces({ localEnvironmentId: environmentId, environments, ssh: [], mesh })
      for (const listener of ownListeners) listener(places)
    }
    const rpc = createStudioRpc(core, gateway, {
      ownPlaces: (listener) => {
        ownListeners.add(listener)
        return () => void ownListeners.delete(listener)
      },
    })
    gateway.onMeshChanged(() => tellOwnPlaces())
    await gateway.initialize()
    await rpc.start()
    tellOwnPlaces()
    const owner = await connect({
      transport: socketTransport({ socketPath: rpc.getStatus().socketPath! }),
      client: { name: `${node} window` },
      auth: { token: rpc.ownerToken() },
      heartbeat: false,
    })
    const machine: Machine = {
      node,
      dataDir,
      environmentId,
      port,
      core,
      gateway,
      rpc,
      owner,
      run: (work) => onNode.run(node, work),
      async stop() {
        machines.splice(machines.indexOf(machine), 1)
        owner.close()
        await rpc.stop().catch(() => undefined)
        await gateway.shutdown().catch(() => undefined)
        await core.shutdown()
      },
    }
    machines.push(machine)
    return machine
  })
}

/** Pair `from` with `to` as a person does: `to` offers a pairing, and `from` redeems its link. */
async function pairByHand(from: Machine, to: Machine): Promise<MeshConnection> {
  const offer = to.gateway.offerTailnetPairing({ scopes: TAILNET_SCOPES })
  const paired = await from.run(() =>
    from.gateway.mesh().pair({ pairingUrl: pairingUrl('127.0.0.1', to.port, offer.token), deviceName: from.node }),
  )
  assert.ok(paired.ok, paired.ok ? '' : paired.message)
  // The mesh checks a machine that was just paired at once, and the machine
  // says which BuildDog it is in that first answer.
  return until(
    () =>
      from.gateway
        .mesh()
        .listConnections()
        .find((connection) => connection.id === paired.connection.id && connection.environmentId === to.environmentId),
    `${from.node} learning which BuildDog ${to.node} is`,
  )
}

/**
 * Reach every machine that this one is paired with, as the five-minute check,
 * a wake or Retry does. That is when a machine asks the others for their
 * lists, and when its introducer tries again for a machine that was away.
 */
const reach = (machine: Machine) => machine.run(() => machine.gateway.mesh().checkReachability())

/** The pairings on `from` with `to`. */
const pairingsWith = (from: Machine, to: Machine) =>
  from.gateway
    .mesh()
    .listConnections()
    .filter((connection) => connection.environmentId === to.environmentId)

/** Ask `to`'s Studio something over `from`'s own pairing with it, as `from` does for its windows. */
function askOver<T>(from: Machine, to: Machine, work: (client: StudioClient) => Promise<T>): Promise<T> {
  const [pairing] = pairingsWith(from, to)
  assert.ok(pairing, `${from.node} is paired with ${to.node}`)
  return from.run(() => from.gateway.mesh().askStudio(pairing.id, work))
}

/** The places that a machine's list shows, as a client draws them (forgotten places left out). */
const placesOn = async (machine: Machine) => sharedPlacesOf(await machine.owner.request('places.list', {}))

/** The devices paired with a machine, as its Settings lists them. */
const devicesOn = async (machine: Machine) => (await machine.owner.request('tailnet.status', {})).devices

/** The tailnet node that a device on a machine is bound to. */
const boundNode = (machine: Machine, deviceId: string) =>
  machine.gateway.tailnetIntroductionOf(deviceId)?.node?.stableNodeId ?? null

// ── The phone ───────────────────────────────────────────────────────────────

type PhonePairing = { endpoint: string; deviceId: string; deviceToken: string }

/** The phone redeems a pairing code at a machine's listener, as its own client does. */
async function pairPhone(machine: Machine): Promise<PhonePairing> {
  const offer = machine.gateway.offerTailnetPairing({ scopes: TAILNET_SCOPES })
  const answer = await onNode.run('android-phone', () =>
    requestTailnetJson({
      endpoint: { host: '127.0.0.1', port: machine.port },
      method: 'POST',
      path: TAILNET_PAIR_PATH,
      body: { pairingToken: offer.token, deviceName: 'android-phone' },
    }),
  )
  assert.equal(answer.status, 200, JSON.stringify(answer.body))
  const body = answer.body as { deviceId: string; deviceToken: string }
  return { endpoint: `127.0.0.1:${machine.port}`, deviceId: body.deviceId, deviceToken: body.deviceToken }
}

/** The phone's connection to a machine's Studio, opened with a ticket that its token buys. */
async function phoneStudio(pairing: PhonePairing): Promise<StudioClient> {
  const endpoint = parseTailnetEndpoint(pairing.endpoint)!
  const client = await onNode.run('android-phone', () =>
    connect({
      client: { name: 'android-phone' },
      transport: webSocketTransport({
        ticket: () => peerStudioTicket({ endpoint, deviceToken: pairing.deviceToken, machineName: 'machine' }),
        WebSocket: (globalThis as unknown as { WebSocket: StudioWebSocketConstructor }).WebSocket,
      }),
      heartbeat: false,
    }),
  )
  cleanups.push(() => client.close())
  return client
}

// ── An MCP client ───────────────────────────────────────────────────────────

/** One request from a program on `node`, on a socket of its own. */
function askFrom(node: NodeName, machine: Machine, method: string, path: string, type?: string, body = '') {
  return onNode.run(
    node,
    () =>
      new Promise<{ location: string; text: string }>((done, fail) => {
        const headers = body ? { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) } : {}
        const request = httpRequest(
          { host: '127.0.0.1', port: machine.port, method, path, agent: false, headers },
          (response) => {
            let text = ''
            response.setEncoding('utf8')
            response.on('data', (chunk: string) => (text += chunk))
            response.on('end', () => done({ location: String(response.headers.location ?? ''), text }))
          },
        )
        request.on('error', fail)
        request.end(body)
      }),
  )
}

/** An MCP client on `node` signs in to a machine with OAuth, and the person there allows it. Answers its device id. */
async function signInClient(node: NodeName, machine: Machine, name: string): Promise<string> {
  const redirect = 'http://127.0.0.1:50123/callback'
  const verifier = `${randomUUID()}${randomUUID()}`
  const registered = await askFrom(
    node,
    machine,
    'POST',
    TAILNET_OAUTH_REGISTER_PATH,
    'application/json',
    JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: 'none' }),
  )
  const clientId = (JSON.parse(registered.text) as { client_id: string }).client_id
  const resource = `http://127.0.0.1:${machine.port}${TAILNET_MCP_PATH}`
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    scope: TAILNET_SCOPES.join(' '),
    resource,
  })
  const { location: wait } = await askFrom(node, machine, 'GET', `${TAILNET_OAUTH_AUTHORIZE_PATH}?${query}`)
  const page = await askFrom(node, machine, 'GET', wait)
  const digits = /class="code"[^>]*>(\d{3}) (\d{3})</u.exec(page.text)
  assert.ok(digits, page.text)
  const allowed = machine.gateway.approveTailnetPairRequest({
    id: new URL(wait, resource).searchParams.get('id')!,
    scopes: TAILNET_SCOPES,
    code: `${digits[1]}${digits[2]}`,
    via: 'window',
  })
  assert.ok(allowed.ok, JSON.stringify(allowed))
  const back = await askFrom(node, machine, 'GET', wait)
  const redeemed = await askFrom(
    node,
    machine,
    'POST',
    TAILNET_OAUTH_TOKEN_PATH,
    'application/x-www-form-urlencoded',
    new URLSearchParams({
      grant_type: 'authorization_code',
      code: new URL(back.location).searchParams.get('code')!,
      client_id: clientId,
      redirect_uri: redirect,
      code_verifier: verifier,
      resource,
    }).toString(),
  )
  assert.ok((JSON.parse(redeemed.text) as { access_token?: string }).access_token, redeemed.text)
  return allowed.device.id
}

// ── The run ─────────────────────────────────────────────────────────────────

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'hub-')))
  savedHome = process.env.HOME
  process.env.HOME = join(scratch, 'home')
  await mkdir(process.env.HOME, { recursive: true })
  // whois is answered by the stand-in CLI from this table, for a build that is not packaged.
  const table = join(scratch, 'tailnet.json')
  writeFileSync(table, JSON.stringify({ self: 'mac-mini', nodes: TAILNET }))
  process.env.STUDIO_TAILNET_FILE = table
  process.env[TEST_TAILSCALE_CLI_ENV] = resolve(__dirname, '../../../tests/docker/bin/tailscale')
  installStudioPlatform(
    createNodeStudioPlatform({ dataDir: join(scratch, 'process'), packaged: false, version: '0.0.0-test' }),
  )
})

afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await Promise.resolve(cleanup()).catch(() => undefined)
  for (const machine of [...machines].reverse()) await machine.stop().catch(() => undefined)
  resetStudioPlatform()
  delete process.env.STUDIO_TAILNET_FILE
  delete process.env[TEST_TAILSCALE_CLI_ENV]
  if (savedHome === undefined) delete process.env.HOME
  else process.env.HOME = savedHome
  if (scratch) await rm(scratch, { recursive: true, force: true })
})

let a: Machine
let b: Machine
let c: Machine

test('a place that is added on A shows in the list on B and on C, with who added it', async () => {
  a = await startMachine('mac-mini')
  b = await startMachine('build-box')
  c = await startMachine('dev-macbook-air')
  // B and C each pair with A by hand, so each may ask A for its list.
  await pairByHand(b, a)
  await pairByHand(c, a)
  // A pairs with B and with C by hand: each becomes one of A's own places.
  const aToB = await pairByHand(a, b)
  await pairByHand(a, c)

  // The fake tailnet holds: B bound A's device to A's node, as whois named it.
  assert.equal(boundNode(b, aToB.deviceId), nodeId('mac-mini'))

  for (const machine of [a, b, c]) {
    await until(async () => {
      await reach(machine)
      const listed = await placesOn(machine)
      const addedByA = (id: string) => listed.find((place) => place.id === id && place.addedBy === a.environmentId)
      const placeB = addedByA(b.environmentId)
      const placeC = addedByA(c.environmentId)
      return placeB?.kind === 'tailnet' && placeB.tailnet === `127.0.0.1:${b.port}` && placeC?.kind === 'tailnet'
    }, `${machine.node} listing B and C as A's places`)
  }
})

test('a device that is paired with A is introduced to B, which A lists, with no approval on B', async () => {
  // C is paired with A by hand and has no pairing with B. Its introducer
  // asks A in the background, and A asks B over A's own pairing.
  const introduced = await until(async () => {
    await reach(c)
    return pairingsWith(c, b).find((connection) => connection.pairedVia === 'introduction')
  }, 'C being introduced to B')
  assert.deepEqual(introduced.scopes, ['machine:operate'])

  // The pairing works: C reads B's list over it.
  const listed = await askOver(c, b, (client) => client.request('places.list', {}))
  assert.ok(Array.isArray(listed.lists))

  // B approved nothing: no request waits there, and the device it holds for C
  // was introduced by A and is bound to C's node, as A bound C's device.
  const status = await b.owner.request('tailnet.status', {})
  assert.deepEqual(status.pairRequests, [])
  const onB = status.devices.find((device) => device.id === introduced.deviceId)
  assert.ok(onB, 'B lists the device that it minted for C')
  assert.equal(onB.origin.kind, 'introduced')
  assert.equal(onB.origin.by, 'mac-mini')
  assert.equal(boundNode(b, introduced.deviceId), nodeId('dev-macbook-air'))

  // A device that was introduced cannot introduce further: C asks B to
  // introduce it to A, which B lists, and B refuses.
  const refused = await askOver(c, b, (client) =>
    client.request('places.introduce', { commandId: randomUUID(), placeId: a.environmentId }).then(
      () => null,
      (error: unknown) => error,
    ),
  )
  assert.ok(refused instanceof StudioError, 'the introduction was refused')
  assert.equal(refused.code, 'owner_required')
  assert.equal(refused.message, copy.server.sharedPlaces.introducedCannotIntroduce)

  // And C does not list B as one of its own places: A lists it already.
  const ownOfC = (await c.owner.request('places.list', {})).lists.find((list) => list.addedBy === c.environmentId)
  assert.equal(ownOfC?.places.some((place) => place.id === b.environmentId) ?? false, false)
})

let chat: { workspaceId: string; agentId: string; workspaceRoot: string }

/** Record a chat on A whose agent is the built-in fake provider, as a window's New chat does. */
async function chatOnA(): Promise<typeof chat> {
  if (chat) return chat
  const project = join(scratch, 'project')
  await mkdir(project, { recursive: true })
  const created = a.core.workspaceSyncService.createWorkspace({ name: 'hub', folderPath: project }, 'system')
  assert.ok(created.ok, created.ok ? '' : created.message)
  const workspaceId = created.result.workspace.id
  const seed = conversationNewChatSeed(
    { provider: { providerId: 'mock-provider', modelId: 'mock-model', modelLabel: 'Mock' } },
    { permissionPreset: 'manual' },
  )
  assert.ok(seed)
  const written = a.core.workspaceSyncService.updateWorkspaceAgent(
    workspaceId,
    'agent-1',
    { ...defaultAgent('agent-1', 'agent-1'), ...(seed.agentPatch as Partial<AgentState>) },
    'system',
  )
  assert.ok(written.ok, written.ok ? undefined : written.message)
  // The window's New chat then starts the chat's session (`session.start`), done here on A's core.
  const started = await a.core.conversations.startSession({
    workspaceRoot: project,
    workspaceId,
    agentId: 'agent-1',
    providerId: 'mock-provider',
    modelId: 'mock-model',
    permissionPreset: 'manual',
  })
  assert.ok(started.ok, started.ok ? '' : started.message)
  chat = { workspaceId, agentId: 'agent-1', workspaceRoot: project }
  return chat
}

/** The chat's agent calls one of A's gateway tools (in this process, not over the MCP socket). */
async function agentCalls(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
  const tool = a.gateway.ownTools().find((each) => each.name === name)
  assert.ok(tool, `A serves ${name}`)
  return (await tool.handler(args, {
    metadata: { kind: 'studio-agent', workspaceId: chat.workspaceId, agentId: chat.agentId },
  })) as McpToolResult
}

test("what an agent's editor shows on A is read and saved from a client on another machine", async () => {
  const { workspaceRoot } = await chatOnA()
  const first = join(workspaceRoot, 'first.ts')
  const second = join(workspaceRoot, 'second.ts')
  await writeFile(first, 'export const first = 1\n')
  await writeFile(second, 'export const second = 2\n')
  const key = chat

  const opened = await agentCalls('editor.open', { files: [{ path: first, range: { startLine: 1 } }] })
  assert.notEqual(opened.isError, true, JSON.stringify(opened.structuredContent))

  // C's client of A, over C's pairing: what a window on C that has the chat open reads.
  const shown = await askOver(c, a, (client) => client.request('editorState.read', { key }))
  assert.ok(shown.shown, 'the chat’s editor shows something')
  assert.deepEqual(
    shown.shown.files.map((file) => file.name),
    ['first.ts'],
  )
  const path = shown.shown.files[0]!.path
  const read = await askOver(c, a, (client) => client.request('fileViews.read', { key, path }))
  assert.equal(read.text, 'export const first = 1\n')

  // A save goes back to A's disk.
  const saved = await askOver(c, a, (client) =>
    client.request('fileViews.write', {
      key,
      path,
      text: 'export const first = 10\n',
      ifMatch: read.hash,
      commandId: randomUUID(),
    }),
  )
  assert.equal(saved.ok, true)
  assert.equal(await readFile(first, 'utf8'), 'export const first = 10\n')

  // The file changes on A's disk, and a save from the old copy is refused as a conflict.
  await writeFile(first, 'export const first = 11\n')
  const stale = await askOver(c, a, (client) =>
    client.request('fileViews.write', {
      key,
      path,
      text: 'export const first = 12\n',
      ifMatch: saved.ok ? saved.hash : '',
      commandId: randomUUID(),
    }),
  )
  assert.equal(stale.ok, false)
  assert.equal(stale.ok ? null : stale.code, 'conflict')
  assert.equal(await readFile(first, 'utf8'), 'export const first = 11\n')

  // The agent opens another file. The first is still open in the client's
  // tab, and it can still be saved.
  const again = await agentCalls('editor.open', { files: [{ path: second }] })
  assert.notEqual(again.isError, true, JSON.stringify(again.structuredContent))
  const now = await askOver(c, a, (client) => client.request('editorState.read', { key }))
  assert.deepEqual(
    now.shown?.files.map((file) => file.name),
    ['second.ts'],
  )
  const reread = await askOver(c, a, (client) => client.request('fileViews.read', { key, path }))
  const late = await askOver(c, a, (client) =>
    client.request('fileViews.write', {
      key,
      path,
      text: 'export const first = 13\n',
      ifMatch: reread.hash,
      commandId: randomUUID(),
    }),
  )
  assert.equal(late.ok, true)
  assert.equal(await readFile(first, 'utf8'), 'export const first = 13\n')
})

test('a screen tool goes to the client that sent the latest message, then to the home client', async () => {
  const key = await chatOnA()
  const offer = (client: StudioClient, answer: string) =>
    client.tools.offer({
      name: 'browser',
      title: 'Browser',
      tools: [
        { name: 'draw', description: 'Draw on the page.', inputSchema: { type: 'object' }, handler: () => answer },
      ],
    })
  // A headless client of the owner's on A: an owner's connection that offers the browser.
  const tab = await connect({
    transport: socketTransport({ socketPath: a.rpc.getStatus().socketPath! }),
    client: { name: 'headless client', kind: 'headless' },
    auth: { token: a.rpc.ownerToken() },
    heartbeat: false,
  })
  cleanups.push(() => tab.close())
  await offer(tab, 'tab')
  // The home client: the desktop on A's own machine, over the shell's port.
  // It offers last, so that the newest offer alone would pick it.
  const home = await a.run(() =>
    connect({ transport: a.rpc.shellTransport(), client: { name: 'BuildDog', kind: 'desktop' }, heartbeat: false }),
  )
  cleanups.push(() => home.close())
  await offer(home, 'home')

  const draw = async () => {
    const outcome = await a.gateway.clientTools.call({
      caller: {
        gatewayConnectionId: 'agent-connection',
        metadata: { kind: 'studio-agent', workspaceId: key.workspaceId, agentId: key.agentId },
        conversation: { workspaceId: key.workspaceId, agentId: key.agentId },
      },
      toolset: 'browser',
      tool: 'draw',
      args: {},
    })
    const text = outcome.result.content?.[0]
    return text && 'text' in text ? text.text : JSON.stringify(outcome.result)
  }

  // The tab sends the chat a message: it is the chat's active client.
  await tab.request('conversation.send', {
    key: { workspaceId: key.workspaceId, agentId: key.agentId },
    commandId: randomUUID(),
    message: 'Draw it here.',
  })
  assert.equal(await draw(), 'tab')

  // The tab goes: the call goes to the home client.
  tab.close()
  await until(async () => (await draw()) === 'home', 'the call going to the home client')
})

test('a revoke written on A removes that device on B and C, and leaves the others', async () => {
  // The phone pairs with A by hand, and A introduces it to B and to C, as the phone's own client asks.
  const onA = await pairPhone(a)
  assert.equal(boundNode(a, onA.deviceId), nodeId('android-phone'))
  const phoneOnA = await phoneStudio(onA)
  const introductions: PlaceIntroduction[] = []
  for (const machine of [b, c]) {
    const introduction = await phoneOnA.request('places.introduce', {
      commandId: randomUUID(),
      placeId: machine.environmentId,
    })
    assert.equal(introduction.endpoint, `127.0.0.1:${machine.port}`)
    introductions.push(introduction)
    const there = await phoneStudio(introduction)
    assert.ok(Array.isArray((await there.request('places.list', {})).lists), `the phone reaches ${machine.node}`)
    there.close()
  }
  const [phoneOnB, phoneOnC] = introductions as [PlaceIntroduction, PlaceIntroduction]
  const cOnB = pairingsWith(c, b).find((connection) => connection.pairedVia === 'introduction')
  assert.ok(cOnB, 'C still holds its introduced pairing with B')

  // Two MCP clients on the phone sign in to A, and one to B.
  const editor = await signInClient('android-phone', a, 'editor')
  const cli = await signInClient('android-phone', a, 'cli')
  const cliOnB = await signInClient('android-phone', b, 'cli')
  const idsOn = async (machine: Machine) => (await devicesOn(machine)).map((device) => device.id)
  assert.equal((await devicesOn(a)).find((device) => device.id === editor)?.boundNode, nodeId('android-phone'))

  // Removing one of them on A takes that one: the phone keeps its access, here and everywhere.
  const without = await a.owner.request('tailnet.revokeDevice', { commandId: randomUUID(), id: editor })
  assert.equal(
    without.devices.some((device) => device.id === editor),
    false,
  )
  await Promise.all([reach(a), reach(b), reach(c)])
  await pause(500)
  for (const id of [onA.deviceId, cli])
    assert.ok((await idsOn(a)).includes(id), 'A keeps the phone and its other client')
  for (const id of [phoneOnB.deviceId, cliOnB]) assert.ok((await idsOn(b)).includes(id), 'and so does B')
  assert.deepEqual((await a.owner.request('places.revokes', {})).revokes, [])

  // The person removes the phone on A, and the answer shows its last client gone with it.
  const removed = await a.owner.request('tailnet.forgetMachine', {
    commandId: randomUUID(),
    deviceIds: [onA.deviceId],
  })
  assert.deepEqual([...removed.revokedDeviceIds].sort(), [cli, onA.deviceId].sort())
  assert.equal(
    removed.status.devices.some((device) => device.boundNode === nodeId('android-phone')),
    false,
  )

  // B and C hear it, and each removes the phone's device there.
  for (const [machine, deviceId] of [
    [b, phoneOnB.deviceId],
    [b, cliOnB],
    [c, phoneOnC.deviceId],
  ] as const)
    await until(
      async () => !(await devicesOn(machine)).some((device) => device.id === deviceId),
      `${machine.node} removing the phone`,
    )
  // The phone's token no longer opens B.
  const refused = await onNode.run('android-phone', () =>
    peerStudioTicket({
      endpoint: parseTailnetEndpoint(phoneOnB.endpoint)!,
      deviceToken: phoneOnB.deviceToken,
      machineName: 'B',
    }).then(
      () => null,
      (error: unknown) => error,
    ),
  )
  assert.ok(refused instanceof StudioError)
  assert.equal(refused.code, 'unauthorized')

  // The device that A introduced for C stays on B, and works.
  assert.ok((await devicesOn(b)).some((device) => device.id === cOnB.deviceId))
  await askOver(c, b, (client) => client.request('places.list', {}))
  // So do the machines' own pairings.
  await askOver(a, b, (client) => client.request('places.list', {}))
  await askOver(a, c, (client) => client.request('places.list', {}))

  // A says which machines hold the revoke: both that it is paired with as the owner.
  const revokes = await until(async () => {
    const { revokes: listed } = await a.owner.request('places.revokes', {})
    const revoke = listed.find((entry) => entry.id === nodeId('android-phone'))
    return revoke && revoke.machines.length === 2 && revoke.machines.every((machine) => machine.held) ? listed : null
  }, 'A hearing that B and C hold the revoke')
  assert.equal(revokes[0]?.name, 'android-phone')
})

test('a machine that is removed on a device is not introduced to it again, and is after pairing by hand', async () => {
  const introduced = pairingsWith(c, b).find((connection) => connection.pairedVia === 'introduction')
  assert.ok(introduced)
  // The person removes B on C.
  await c.owner.request('mesh.forget', { commandId: randomUUID(), connectionId: introduced.id })
  assert.deepEqual(pairingsWith(c, b), [])

  // A still lists B, and C reaches A again and again, but asks for no introduction to B.
  for (let round = 0; round < 5; round++) {
    await reach(c)
    await pause(300)
  }
  assert.deepEqual(pairingsWith(c, b), [])
  const removed = JSON.parse(await readFile(join(c.dataDir, REMOVED_PLACES_FILE), 'utf8')) as { ids: string[] }
  assert.deepEqual(removed.ids, [b.environmentId])

  // The person pairs C with B by hand: B is no longer a removed machine.
  const byHand = await pairByHand(c, b)
  await until(async () => {
    const kept = JSON.parse(await readFile(join(c.dataDir, REMOVED_PLACES_FILE), 'utf8')) as { ids: string[] }
    return !kept.ids.includes(b.environmentId)
  }, 'C forgetting that B was removed')

  // When that pairing goes without the person removing it (as when a forget
  // record or a machine that answers as another drops it), C is introduced to B again.
  c.run(() => c.gateway.mesh().forget(byHand.id))
  await until(async () => {
    await reach(c)
    return pairingsWith(c, b).some((connection) => connection.pairedVia === 'introduction')
  }, 'C being introduced to B again')
})

test('a forget written on one machine removes the place on all three, and nothing brings it back', async () => {
  // A is off when the forget is written, so the list that C learned from A
  // still names B, and only the record keeps the introducer away from it.
  const aPort = a.port
  await a.stop()
  // The person forgets B on C.
  await c.owner.request('places.record', { commandId: randomUUID(), kind: 'forget', id: b.environmentId })

  // C drops its pairing with B before it tells the machines that it is paired
  // with, so B hears the forget from C's list when B next reaches C.
  for (const machine of [b, c])
    await until(async () => {
      await reach(machine)
      return !(await placesOn(machine)).some((place) => place.id === b.environmentId)
    }, `${machine.node} dropping B from its list`)
  await until(() => pairingsWith(c, b).length === 0, 'C dropping its pairing with B')
  const kept = await c.owner.request('places.list', {})
  assert.ok(
    kept.lists.some(
      (list) => list.addedBy === a.environmentId && list.places.some((place) => place.id === b.environmentId),
    ),
    'C still holds the list that A sent before it went off, which names B',
  )

  // A comes back. C reaches it, hears its list, and tells it the forget.
  a = await startMachine('mac-mini', { port: aPort })
  await until(async () => {
    await reach(c)
    await reach(b)
    return pairingsWith(a, b).length === 0 && !(await placesOn(a)).some((place) => place.id === b.environmentId)
  }, 'A hearing the forget when it is reached again')

  // The introducers do not bring B back, however often the machines are reached.
  for (let round = 0; round < 5; round++) {
    for (const machine of [a, b, c]) await reach(machine)
    await pause(300)
  }
  assert.deepEqual(pairingsWith(a, b), [])
  assert.deepEqual(pairingsWith(c, b), [])
  for (const machine of [a, b, c])
    assert.equal(
      (await placesOn(machine)).some((place) => place.id === b.environmentId),
      false,
    )
})
