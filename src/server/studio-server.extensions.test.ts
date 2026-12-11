import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { connect as connectSocket } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, test } from 'vitest'

import {
  connect,
  webSocketTransport,
  type StudioClient,
  type StudioWebSocketConstructor,
} from '../../packages/client-runtime/src/public'
import { extensionManifest, noteTool, writeExtensionFolder, writeNotesExtension } from '../../tests/extension-folder'
import { socketTransport } from '../../packages/agent-sdk/src/node'
import type { ComponentNode } from '../../packages/extension-sdk/src/components/tree'
import { scaffoldModuleProject } from '../../packages/extension-sdk/src/scaffold'
import { createPanelWindow, type PanelControls } from '../../packages/extension-sdk/src/testing-window'
import { createSurfaceReader } from '../../packages/surface-reader/src/index'
import { copy } from '../shared/copy'
import { tailnetDeviceStudioScopes, type TailnetScope } from '../shared/tailnet'
import { packExtensionFolder } from '../main/modules/extension-archive'
import { chatExtensionContributions } from './extensions/agent-contributions/projection'
import { DATA_DIR_RECORD_FILE } from './core/data-dir'
import {
  STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE,
  STUDIO_PROTOCOL_VERSION,
  STUDIO_SURFACE_LIMITS,
  type StudioSurfacePanelRef,
  type StudioSurfacePush,
} from '../../packages/studio-protocol/src/public'

// A standalone server hosts extensions of its own, end to end: the server is
// built into its bundle the way `npm run build:server` builds it, with the
// worker entry beside it, and run by the `node` running this suite. An owner's
// connection (a window's ticket, as a desktop window presents it) installs an
// extension from a folder on the server's machine, approves it as it was
// shown, and switches it on. An agent's MCP connection to that server's
// gateway then calls the extension's tool, whose worker writes into its own
// storage, which is in the server's data directory. The question that asks
// the person names the machine, and nothing lands in the home folder, where
// the desktop app keeps its own extensions. An extension's surface panel is
// served from its worker on that server to every client that reaches it, and
// each client draws it through BuildDog's surface reader.

const ROOT = join(__dirname, '..', '..')
const FIXTURE = join(__dirname, '__fixtures__', 'serve-for-owner.cjs')
// The origin a window loaded from the app's files says; the fixture mints its tickets for it.
const WINDOW_ORIGIN = 'file://'

let scratch = ''
let bundle = ''

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'studio-server-extensions-')))
  // Beside the checkout's node_modules, so its dependencies resolve the way
  // they do for out/server/server.cjs, in a folder of its own so that the
  // worker entry built beside it is this run's.
  bundle = join(ROOT, 'node_modules', '.cache', 'sprintengine', `studio-server-extensions-${process.pid}`, 'server.cjs')
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-server.mjs'), '--outfile', bundle], {
    cwd: ROOT,
    stdio: 'pipe',
  })
}, 120_000)

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true })
  if (bundle) rmSync(join(bundle, '..'), { recursive: true, force: true })
})

/** A home of its own, so nothing the server does reaches the real one. */
function isolatedEnv(home: string): NodeJS.ProcessEnv {
  mkdirSync(home, { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home }
  env.XDG_DATA_HOME = join(home, '.local', 'share')
  env.XDG_STATE_HOME = join(home, '.local', 'state')
  for (const key of Object.keys(env)) if (key.startsWith('SPRINTENGINE_')) delete env[key]
  return env
}

/** The fixture's process: its ready line, then a ticket for each one asked. */
function serve(dataDir: string, env: NodeJS.ProcessEnv, options: Record<string, unknown> = {}) {
  const child: ChildProcessWithoutNullStreams = spawn(
    process.execPath,
    [FIXTURE, bundle, dataDir, ROOT, JSON.stringify(options)],
    { env, cwd: tmpdir() },
  )
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)))
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const next = async (): Promise<Record<string, any>> => {
    const line = await lines.next()
    assert.equal(line.done, false, `the server wrote nothing more on stdout; stderr:\n${stderr}`)
    const message = JSON.parse(line.value) as Record<string, any>
    assert.equal(message.fatal, undefined, `${message.fatal}\nstderr:\n${stderr}`)
    return message
  }
  // One question at a time, each answered by the next line.
  let asking = Promise.resolve<unknown>(undefined)
  const ask = (op: string, extra: Record<string, unknown> = {}): Promise<Record<string, any>> => {
    const asked = asking.then(async () => {
      child.stdin.write(`${JSON.stringify({ op, ...extra })}\n`)
      return next()
    })
    asking = asked.catch(() => undefined)
    return asked
  }
  // A ticket is good for one connection.
  const ticket = async (): Promise<{ url: string; token: string }> => {
    const answer = await ask('ticket')
    assert.ok(answer.ticket, JSON.stringify(answer))
    return answer.ticket as { url: string; token: string }
  }
  return { child, next, ask, ticket, exited, stderr: () => stderr }
}

/** Node's WebSocket, saying the origin that a desktop window's says. */
function windowWebSocket(): StudioWebSocketConstructor {
  const NodeWebSocket = (globalThis as unknown as { WebSocket: new (url: string, init: unknown) => unknown }).WebSocket
  return class {
    constructor(url: string) {
      return new NodeWebSocket(url, { headers: { origin: WINDOW_ORIGIN } }) as never
    }
  } as unknown as StudioWebSocketConstructor
}

/** One newline-delimited JSON-RPC exchange per call, on one connection: an agent's MCP bridge. */
async function mcpSession(socketPath: string) {
  const socket = connectSocket(socketPath)
  await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject))
  const replies = createInterface({ input: socket })[Symbol.asyncIterator]()
  let id = 0
  const call = async (method: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> => {
    socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })}\n`)
    for (;;) {
      const next = await replies.next()
      assert.equal(next.done, false, 'the gateway closed the connection')
      const message = JSON.parse(next.value) as Record<string, any>
      if (message.id === id) return message
    }
  }
  return {
    call,
    async toolNames(): Promise<string[]> {
      const listed = await call('tools/list')
      return (listed.result?.tools as Array<{ name: string }>).map((tool) => tool.name)
    },
    close: () => socket.end(),
  }
}

async function eventually(check: () => Promise<boolean>, what: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}.`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const NOTE_TOOL = noteTool('notes')

/**
 * A declarative extension that hands chats a local MCP server, as
 * `local.tools`.
 */
function writeChatToolsExtension(dir: string): string {
  return writeExtensionFolder(dir, {
    manifest: extensionManifest({
      id: 'tools',
      tier: 'declarative',
      permissions: [],
      main: undefined,
      contributes: {
        mcpServers: [
          {
            id: 'search',
            name: 'Search',
            transport: 'stdio',
            command: 'node',
            args: ['${extensionPath}/dist/server.js'],
          },
        ],
      },
    }),
    files: { 'dist/server.js': 'console.log(1)\n' },
  })
}

/** The owner's connection, as a desktop window makes it: a ticket, then the window listener. */
function ownerOf(served: ReturnType<typeof serve>): Promise<StudioClient> {
  return connect({
    transport: webSocketTransport({ ticket: served.ticket, WebSocket: windowWebSocket() }),
    client: { name: 'owner window', kind: 'desktop' },
    reconnect: false,
    heartbeat: false,
    parkWhenOffline: false,
  })
}

/** Install the extension in `source`, approve it as it is shown, and switch it on unless told not to. */
async function installApproved(owner: StudioClient, source: string, enable = true): Promise<string> {
  const installed = await owner.request('extension.install', { path: source, commandId: `install ${source}` })
  assert.equal(installed.ok, true, JSON.stringify(installed))
  const moduleId = installed.ok ? installed.moduleId : ''
  const listed = await owner.request('extension.installed', {})
  const view = listed.modules.find((module) => module.manifest.id === moduleId)
  assert.equal(view?.approval.state, 'pending', JSON.stringify(view?.approval))
  const fingerprint = view?.approval.state === 'pending' ? view.approval.fingerprint : ''
  const approved = await owner.request('extension.approve', { moduleId, fingerprint, commandId: `approve ${moduleId}` })
  assert.equal(approved.ok, true, JSON.stringify(approved))
  if (enable) {
    const enabled = await owner.request('extension.setEnabled', {
      moduleId,
      enabled: true,
      commandId: `on ${moduleId}`,
    })
    assert.equal(enabled.ok, true, JSON.stringify(enabled))
  }
  return moduleId
}

/**
 * A browser tab paired with the server's web listener, as the web client
 * pairs: a code exchanged for a session cookie, which the socket's upgrade
 * carries. The code is minted for `route`, as Settings mints one for a
 * browser on this machine or for one that reaches it over the tailnet.
 */
async function tabOf(served: ReturnType<typeof serve>, web: string, route: 'loopback' | 'tailnet') {
  const { code } = await served.ask('webCode', { route })
  const paired = await fetch(`${web}/pair/exchange`, {
    method: 'POST',
    headers: { Origin: web, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  assert.equal(paired.status, 200, await paired.clone().text())
  const cookie = (paired.headers.getSetCookie()[0] ?? '').split(';')[0]!
  const NodeWebSocket = (globalThis as unknown as { WebSocket: new (url: string, init: unknown) => unknown }).WebSocket
  const TabWebSocket = class {
    constructor(url: string) {
      return new NodeWebSocket(url, { headers: { origin: web, cookie } }) as never
    }
  } as unknown as StudioWebSocketConstructor
  return connect({
    transport: webSocketTransport({
      ticket: async () => ({ url: `${web.replace(/^http/u, 'ws')}/ws`, token: 'web-session-cookie' }),
      WebSocket: TabWebSocket,
    }),
    client: { name: `${route} tab`, kind: 'web' },
    reconnect: false,
    heartbeat: false,
    parkWhenOffline: false,
  })
}

/**
 * Pair an app with the owner's consent, as Settings does, granted to read and
 * operate the extensions, and show that each method which changes what runs
 * is refused to it: it is not the owner.
 */
async function refusedToAnApp(owner: StudioClient, rpcSocket: string, moduleId: string): Promise<void> {
  const offered = await owner.request('localApps.offer', {
    commandId: 'offer helper',
    input: {
      name: 'helper app',
      scopes: ['extensions:read', 'extensions:operate'],
      ceiling: 'manual',
      toolReach: 'own',
    },
  })
  const socket = connectSocket(rpcSocket)
  await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject))
  const frames = createInterface({ input: socket })[Symbol.asyncIterator]()
  const until = async (match: (frame: Record<string, any>) => boolean): Promise<Record<string, any>> => {
    for (;;) {
      const next = await frames.next()
      assert.equal(next.done, false, 'the owner socket closed the connection')
      const frame = JSON.parse(next.value) as Record<string, any>
      if (match(frame)) return frame
    }
  }
  try {
    socket.write(
      `${JSON.stringify({ t: 'hello', protocolVersion: STUDIO_PROTOCOL_VERSION, client: { name: 'helper app' }, auth: { pairingCode: offered.code } })}\n`,
    )
    const welcome = await until((frame) => frame.t === 'welcome' || frame.t === 'error')
    assert.equal(welcome.t, 'welcome', JSON.stringify(welcome))
    assert.equal(welcome.grant.owner, false)
    let id = 0
    for (const method of ['extension.install', 'extension.approve', 'extension.setEnabled', 'extension.uninstall']) {
      const sent = `r${++id}`
      socket.write(
        `${JSON.stringify({ t: 'req', id: sent, method, params: { moduleId, commandId: `app ${method}` } })}\n`,
      )
      const answer = await until((frame) => frame.t === 'res' && frame.id === sent)
      assert.equal(answer.error?.code, 'owner_required', `${method}: ${JSON.stringify(answer)}`)
    }
  } finally {
    socket.end()
  }
}

/** Stop the fixture's server and wait for it to exit cleanly. */
async function stopServed(served: ReturnType<typeof serve>): Promise<void> {
  served.child.stdin.write('{"op":"stop"}\n')
  assert.equal(await served.exited, 0, served.stderr())
}

test('a standalone server installs, approves and runs an extension of its own, whose tool its agents call', async () => {
  const home = join(scratch, 'home')
  const dataDir = join(scratch, 'data')
  const served = serve(dataDir, isolatedEnv(home))
  let owner: StudioClient | null = null
  let mcp: Awaited<ReturnType<typeof mcpSession>> | null = null
  try {
    const { ready } = await served.next()
    assert.ok(ready?.gatewaySocket, `the gateway is up; stderr:\n${served.stderr()}`)
    // The person's Scheduled agents switch is the module kernel's here too, and on by default.
    await eventually(async () => (await served.ask('scheduler')).scheduler === true, 'the scheduler runs')

    // The owner's connection, as a desktop window makes it: a ticket, then the window listener.
    owner = await connect({
      transport: webSocketTransport({ ticket: served.ticket, WebSocket: windowWebSocket() }),
      client: { name: 'owner window', kind: 'desktop' },
      reconnect: false,
      heartbeat: false,
      parkWhenOffline: false,
    })
    assert.equal(owner.welcome.grant.owner, true, JSON.stringify(owner.welcome.grant))
    assert.ok(owner.supports('extension-host'), 'a standalone server offers the extension host')
    const studio = owner

    // An extension in a folder on the server's machine, as its author left it.
    const source = writeNotesExtension(join(scratch, 'source', 'notes'))
    const installed = await studio.request('extension.install', { path: source, commandId: 'install-notes' })
    assert.equal(installed.ok, true, JSON.stringify(installed))
    const moduleId = installed.ok ? installed.moduleId : ''
    assert.equal(moduleId, 'local.notes')
    // Installed into the server's own data directory, not where the desktop keeps its extensions.
    assert.ok(existsSync(join(dataDir, 'installed-extensions', moduleId, 'extension.json')))
    assert.equal(existsSync(join(home, '.sprintengine', 'extensions', moduleId)), false)

    // What a person is asked from: the extension, waiting, and the machine it would run on.
    const listed = await studio.request('extension.installed', {})
    assert.equal(listed.machine, hostname().trim())
    const view = listed.modules.find((module) => module.manifest.id === moduleId)
    assert.equal(view?.approval.state, 'pending', JSON.stringify(view?.approval))
    const fingerprint = view?.approval.state === 'pending' ? view.approval.fingerprint : ''

    // Not approved: nothing of it reaches the agents.
    mcp = await mcpSession(ready.gatewaySocket)
    await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
    assert.equal((await mcp.toolNames()).includes(NOTE_TOOL.name), false, 'an unapproved extension hands out no tool')

    // Approved as it was shown, and switched on, as Settings does.
    const approved = await studio.request('extension.approve', { moduleId, fingerprint, commandId: 'approve-notes' })
    assert.equal(approved.ok, true, JSON.stringify(approved))
    const enabled = await studio.request('extension.setEnabled', { moduleId, enabled: true, commandId: 'on-notes' })
    assert.equal(enabled.ok, true, JSON.stringify(enabled))

    // The agent's list follows, and its call runs the worker on this server.
    const session = mcp
    await eventually(async () => (await session.toolNames()).includes(NOTE_TOOL.name), 'the tool is listed')
    const called = await session.call('tools/call', { name: NOTE_TOOL.name, arguments: { text: 'kept here' } })
    assert.notEqual(called.result?.isError, true, JSON.stringify(called))
    const ran = JSON.parse(called.result.content[0].text) as {
      file: string
      machine: string
      pid: number
      sdk: boolean
    }
    assert.equal(ran.sdk, true, 'the worker loaded the SDK that the server lends it')
    assert.ok(ran.file.startsWith(join(dataDir, '')), `${ran.file} is in the server's data directory`)
    assert.equal(readFileSync(ran.file, 'utf8'), 'kept here')
    assert.equal(ran.machine, hostname())
    assert.notEqual(ran.pid, ready.pid, 'the worker runs in a process of its own')

    // Switched off, its tool leaves the agents' list; switched on, it comes back.
    const off = await studio.request('extension.setEnabled', { moduleId, enabled: false, commandId: 'off-notes' })
    assert.equal(off.ok, true, JSON.stringify(off))
    await eventually(async () => !(await session.toolNames()).includes(NOTE_TOOL.name), 'the tool leaves the list')
    const on = await studio.request('extension.setEnabled', { moduleId, enabled: true, commandId: 'on-notes-again' })
    assert.equal(on.ok, true, JSON.stringify(on))
    await eventually(async () => (await session.toolNames()).includes(NOTE_TOOL.name), 'the tool is listed again')

    // An app that the owner paired, granted the extensions, is not the owner: it changes nothing here.
    await refusedToAnApp(studio, ready.rpcSocket, moduleId)

    // A server with no window of its own keeps no registry that a window reports.
    const reported = await studio.request('extension.reportRegistry', {
      snapshot: { capturedAt: Date.now(), channel: 'production', modules: [] },
      commandId: 'report',
    })
    assert.equal(reported.ok, false)
    assert.match(JSON.stringify(reported), /no window of its own/)

    // Removed by the owner: its folder goes, and so does its tool.
    const removed = await studio.request('extension.uninstall', { moduleId, commandId: 'remove-notes' })
    assert.equal(removed.ok, true, JSON.stringify(removed))
    assert.equal(existsSync(join(dataDir, 'installed-extensions', moduleId)), false)
    await eventually(async () => !(await session.toolNames()).includes(NOTE_TOOL.name), 'the tool is gone')
  } finally {
    mcp?.close()
    owner?.close()
    served.child.stdin.write('{"op":"stop"}\n')
    assert.equal(await served.exited, 0, served.stderr())
  }
}, 120_000)

test('an owner sends an extension’s folder over the connection, and the server installs it exactly as it installs that folder', async () => {
  const home = join(scratch, 'sent-home')
  const dataDir = join(scratch, 'sent-data')
  const served = serve(dataDir, isolatedEnv(home))
  let owner: StudioClient | null = null
  try {
    await served.next()
    owner = await ownerOf(served)
    assert.ok(owner.supports('extension-upload'), 'a standalone server takes an extension sent to it')
    // Larger than one piece of an upload, and not compressible, so that it travels in several.
    const source = writeExtensionFolder(join(scratch, 'source', 'sent'), {
      manifest: extensionManifest({ id: 'sent' }),
      files: {
        'dist/main.cjs': 'exports.activate = () => {}\n',
        'assets/blob.bin': randomBytes(1_200_000).toString('latin1'),
      },
    })
    const byPath = await owner.request('extension.install', { path: source, commandId: 'sent-by-path' })
    assert.equal(byPath.ok, true, JSON.stringify(byPath))
    const removed = await owner.request('extension.uninstall', { moduleId: 'local.sent', commandId: 'sent-removed' })
    assert.equal(removed.ok, true, JSON.stringify(removed))

    const archive = await packExtensionFolder(source)
    const begun = await owner.request('uploads.begin', {
      mediaType: STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE,
      byteLength: archive.length,
      purpose: 'extension',
    })
    for (let offset = 0; offset < archive.length; offset += begun.chunkBytes)
      await owner.request('uploads.append', {
        uploadId: begun.uploadId,
        offset,
        dataBase64: archive.subarray(offset, offset + begun.chunkBytes).toString('base64'),
      })
    const sent = await owner.request('extension.install', { uploadId: begun.uploadId, commandId: 'sent-by-archive' })
    assert.equal(sent.ok, true, JSON.stringify(sent))
    // The same key, and the same fingerprint to approve: the server digested the same files.
    assert.deepEqual(sent, byPath)
    assert.equal(
      readFileSync(join(dataDir, 'installed-extensions', 'local.sent', 'assets', 'blob.bin')).length > 0,
      true,
    )
    // Nothing is left of the folder that it was unpacked into.
    assert.deepEqual(readdirSync(join(dataDir, 'extension-uploads')), [])
  } finally {
    owner?.close()
    await stopServed(served)
  }
}, 120_000)

test('a server that shares the desktop app’s data directory runs none of the extensions kept there', async () => {
  const home = join(scratch, 'shared-home')
  const dataDir = join(scratch, 'shared-data')
  const env = isolatedEnv(home)
  // An extension that is approved and switched on in the directory, and has
  // run; and one that hands chats a local MCP server, which the directory
  // keeps projected for them.
  const first = serve(dataDir, env)
  let starts = ''
  try {
    const { ready } = await first.next()
    const owner = await ownerOf(first)
    const mcp = await mcpSession(ready.gatewaySocket)
    try {
      await installApproved(owner, writeNotesExtension(join(scratch, 'source', 'shared-notes')))
      await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
      await eventually(async () => (await mcp.toolNames()).includes(NOTE_TOOL.name), 'the tool is listed')
      const called = await mcp.call('tools/call', { name: NOTE_TOOL.name, arguments: { text: 'before' } })
      starts = join(dirname((JSON.parse(called.result.content[0].text) as { file: string }).file), 'starts.txt')
      await installApproved(owner, writeChatToolsExtension(join(scratch, 'source', 'shared-tools')))
    } finally {
      mcp.close()
      owner.close()
    }
  } finally {
    await stopServed(first)
  }
  const startsBefore = readFileSync(starts, 'utf8')
  // Saved in the directory: the local MCP server that a chat there would be handed.
  assert.deepEqual(
    chatExtensionContributions(dataDir).mcpServers.map((server) => [server.id, server.transport]),
    [['local_tools_search', 'stdio']],
  )

  // The directory is the desktop app's now, sealed by its keychain, and the server shares it.
  writeFileSync(join(dataDir, DATA_DIR_RECORD_FILE), JSON.stringify({ secrets: 'desktop-keychain' }))
  const shared = serve(dataDir, env, { shareDesktopDataDir: true })
  try {
    const { ready } = await shared.next()
    assert.match(shared.stderr(), /runs no extensions/, 'the server says why')
    const owner = await ownerOf(shared)
    const mcp = await mcpSession(ready.gatewaySocket)
    try {
      assert.equal(owner.supports('extension-host'), false, 'it offers no extension host')
      assert.equal(owner.supports('extension-upload'), false, 'and takes no extension sent to it')
      await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
      // Long enough for an extension's worker to have started and handed out its tool.
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      assert.equal((await mcp.toolNames()).includes(NOTE_TOOL.name), false, 'no tool of it is listed')
      assert.equal(readFileSync(starts, 'utf8'), startsBefore, 'its worker never started')
    } finally {
      mcp.close()
      owner.close()
    }
  } finally {
    await stopServed(shared)
  }
}, 120_000)

test('a browser tab, on this machine or over the tailnet, lists the extensions and changes which run', async () => {
  const home = join(scratch, 'tab-home')
  const dataDir = join(scratch, 'tab-data')
  const served = serve(dataDir, isolatedEnv(home), { web: { port: 0, publicOrigins: [], staticDir: null } })
  try {
    const { ready } = await served.next()
    assert.ok(ready.web, `the web listener is up; stderr:\n${served.stderr()}`)
    const owner = await ownerOf(served)
    const moduleId = await installApproved(owner, writeNotesExtension(join(scratch, 'source', 'tabbed'), 'tabbed'))
    owner.close()
    const stateOf = async (client: StudioClient) =>
      (await client.request('extension.installed', {})).modules.find((module) => module.manifest.id === moduleId)

    // An owner's tab is the owner's, as their window is: it switches an extension off and on again.
    for (const route of ['loopback', 'tailnet'] as const) {
      const tab = await tabOf(served, ready.web, route)
      try {
        assert.equal(tab.grant.owner, true, `a ${route} tab holds an owner's grant`)
        assert.ok(tab.supports('extension-host'), `a ${route} tab lists the extensions`)
        assert.ok(await stateOf(tab))
        for (const enabled of [false, true]) {
          const switched = await tab.request('extension.setEnabled', {
            moduleId,
            enabled,
            commandId: `${route} ${enabled ? 'on' : 'off'}`,
          })
          assert.equal(switched.ok, true, `${route}: ${JSON.stringify(switched)}`)
        }
      } finally {
        tab.close()
      }
    }

    // And it removes one.
    const tab = await tabOf(served, ready.web, 'tailnet')
    try {
      const removed = await tab.request('extension.uninstall', { moduleId, commandId: 'tab remove' })
      assert.equal(removed.ok, true, JSON.stringify(removed))
    } finally {
      tab.close()
    }
    const again = await ownerOf(served)
    assert.equal(await stateOf(again), undefined, 'the extension that the tab removed is gone')
    again.close()
  } finally {
    await stopServed(served)
  }
}, 120_000)

test('after a restart the approved extension runs again, and a waiting, a switched-off and a removed one stay off', async () => {
  const home = join(scratch, 'restart-home')
  const dataDir = join(scratch, 'restart-data')
  const env = isolatedEnv(home)
  const source = (id: string) => writeNotesExtension(join(scratch, 'source', id), id)
  const first = serve(dataDir, env)
  try {
    await first.next()
    const owner = await ownerOf(first)
    try {
      await installApproved(owner, source('kept'))
      const waiting = await owner.request('extension.install', {
        path: source('waiting'),
        commandId: 'install waiting',
      })
      assert.equal(waiting.ok, true, JSON.stringify(waiting))
      const switchedOff = await installApproved(owner, source('switched'))
      const off = await owner.request('extension.setEnabled', {
        moduleId: switchedOff,
        enabled: false,
        commandId: 'off',
      })
      assert.equal(off.ok, true, JSON.stringify(off))
      const removed = await installApproved(owner, source('removed'))
      const gone = await owner.request('extension.uninstall', { moduleId: removed, commandId: 'remove' })
      assert.equal(gone.ok, true, JSON.stringify(gone))
    } finally {
      owner.close()
    }
  } finally {
    await stopServed(first)
  }

  // The same data directory, started again.
  const second = serve(dataDir, env)
  try {
    const { ready } = await second.next()
    const mcp = await mcpSession(ready.gatewaySocket)
    const owner = await ownerOf(second)
    try {
      await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
      await eventually(
        async () => (await mcp.toolNames()).includes(noteTool('kept').name),
        'the approved one runs again',
      )
      const names = await mcp.toolNames()
      for (const id of ['waiting', 'switched', 'removed'])
        assert.equal(names.includes(noteTool(id).name), false, `${id} lists no tool`)
      const listed = await owner.request('extension.installed', {})
      const state = (id: string) =>
        listed.modules.find((module) => module.manifest.id === `local.${id}`)?.approval.state
      assert.equal(state('waiting'), 'pending', 'the one that waited for approval still waits')
      assert.equal(state('removed'), undefined, 'the removed one is gone')
    } finally {
      mcp.close()
      owner.close()
    }
  } finally {
    await stopServed(second)
  }
}, 120_000)

// ── Surface panels ───────────────────────────────────────────────────────────

/**
 * A client's view of a surface panel, drawn as every client draws one: the
 * `surfaces.panel` subscription, BuildDog's surface reader, and the person's
 * hands on what it draws (the SDK's headless window). Each action goes up
 * under the viewer id of the newest envelope, as the renderer's session sends
 * it.
 */
function viewPanel(client: StudioClient, panel: StudioSurfacePanelRef) {
  let viewer: string | null = null
  const viewers: string[] = []
  const unavailable: string[] = []
  const refusals: string[] = []
  const failures: string[] = []
  let ended: string | null = null
  let gesture = false
  // The newest action that this viewer sent, and the newest that the panel answered.
  let sentEdit = 0
  let appliedEdit = 0
  const reader = createSurfaceReader({
    locale: 'en',
    send(up) {
      if (viewer === null) return
      sentEdit = up.edit
      client.request('surfaces.act', { viewer, up, commandId: randomUUID() }).catch((error: unknown) => {
        failures.push(error instanceof Error ? error.message : String(error))
      })
    },
  })
  const redraw = (): void => {
    const view = reader.view()
    window.draw(view.ok ? (view.tree as ComponentNode) : null)
  }
  const answered = (): Promise<void> =>
    eventually(async () => appliedEdit >= sentEdit, 'the panel answered every action', 10_000)
  const window = createPanelWindow({
    dispatch(callback, args, edit) {
      const granted = gesture
      gesture = false
      reader.dispatch(callback, args, { ...(edit === undefined ? {} : { edit }), gesture: granted })
      redraw()
    },
    act: async (run) => {
      run()
      await answered()
      redraw()
    },
    grantGesture: () => {
      gesture = true
    },
    openUrl: () => undefined,
    chatRuntimes: [],
  })
  const stop = client.subscribe('surfaces.panel', panel, {
    onPayload(payload: StudioSurfacePush) {
      if (payload.type === 'unavailable') {
        viewer = null
        unavailable.push(payload.message)
        return
      }
      const received = reader.receive(payload.down)
      assert.equal(received.ok, true, JSON.stringify(received))
      if (payload.viewer !== viewer) {
        viewers.push(payload.viewer)
        sentEdit = 0
      }
      viewer = payload.viewer
      appliedEdit = payload.down.appliedEdit
      if (received.ok && received.refused) refusals.push(received.refused)
      redraw()
    },
    onEnd(error) {
      ended = error?.message ?? 'ended'
    },
  })
  return {
    controls: window.controls as PanelControls,
    viewers,
    unavailable,
    refusals,
    failures,
    ended: () => ended,
    viewer: () => viewer,
    reader,
    /** The titles of the cards in a lane, in order. */
    cards(laneId: string): string[] {
      return window.controls
        .findAll({ type: 'BoardCard' })
        .filter((card) => lanesOf(window.controls.tree(), laneId).includes(card.key))
        .map((card) => String(card.props.title))
    },
    close() {
      stop()
      reader.dispose()
    },
  }
}

/** The keys of the cards drawn in one lane. */
function lanesOf(tree: ReturnType<PanelControls['tree']>, laneId: string): string[] {
  const keys: string[] = []
  const walk = (node: NonNullable<typeof tree>, inLane: boolean): void => {
    const here = inLane || (node.type === 'Lane' && node.props.id === laneId)
    if (here && node.type === 'BoardCard' && node.key) keys.push(node.key)
    for (const child of node.children) if (typeof child === 'object') walk(child, here)
  }
  if (tree) walk(tree, false)
  return keys
}

/** The one extension worker that the server's process runs now. */
function workerPid(serverPid: number): number {
  const workers = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/u))
    .filter(([, ppid, ...command]) => Number(ppid) === serverPid && command.join(' ').includes('extension-worker'))
  assert.equal(workers.length, 1, `one worker runs: ${JSON.stringify(workers)}`)
  return Number(workers[0]![0])
}

/**
 * An extension whose one panel sends a snapshot that is larger than any
 * client takes: the server refuses it at the door, and the viewer is told so.
 * Its server is written by hand, as a worker may, rather than by definePanel,
 * which keeps to the limits itself.
 */
function writeLoudPanelExtension(dir: string): string {
  return writeExtensionFolder(dir, {
    manifest: extensionManifest({
      id: 'loud',
      name: 'Loud',
      permissions: [],
      contributes: { panels: [{ id: 'big', title: 'Big', icon: 'check', ui: 'surface' }] },
    }),
    files: {
      'dist/main.cjs': `exports.activate = (studio) => {
  if (!studio.supports('surface-panels')) return
  studio.registerPanels([{ id: 'big', server: {
    id: 'big',
    subscribe(viewer) {
      viewer.send({ surface: 'big', revision: 1, appliedEdit: 0, messages: [
        { version: 'v0.9', createSurface: { surfaceId: 'big', catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json' } },
        { version: 'v0.9', updateDataModel: { surfaceId: 'big', path: '/', value: { text: 'x'.repeat(${STUDIO_SURFACE_LIMITS.downBytes + 1024}) } } },
      ] })
    },
    reopen() {},
    receive() {},
    unsubscribe() {},
  } }])
}
`,
    },
  })
}

test('a surface panel of a standalone server is drawn and changed by every client that may, and refused to the rest', async () => {
  const home = join(scratch, 'surfaces-home')
  const dataDir = join(scratch, 'surfaces-data')
  const project = join(scratch, 'source', 'tasks-project')
  const made = await scaffoldModuleProject({
    dir: project,
    templateId: 'surface-panel',
    id: 'tasks',
    displayName: 'Tasks',
    sdkVersion: '0.0.0',
    templatesRoot: join(ROOT, 'packages', 'extension-sdk', 'templates'),
  })
  assert.equal(made.ok, true, JSON.stringify(made))
  const served = serve(dataDir, isolatedEnv(home), { web: { port: 0, publicOrigins: [], staticDir: null } })
  const opened: Array<{ close(): void }> = []
  try {
    const { ready } = await served.next()
    const owner = await ownerOf(served)
    const second = await ownerOf(served)
    opened.push(owner, second)
    assert.ok(owner.supports('surface-panels'), 'the server says that it serves surface panels')
    const moduleId = await installApproved(owner, join(project, 'extension'))
    // A panel is opened for one of this server's workspaces, or for none: an id that names no workspace is refused,
    // so that made-up ids cannot grow the panel's models in the worker.
    const nowhere = viewPanel(owner, { extensionId: moduleId, panelId: 'tasks', workspaceId: 'made-up' })
    await eventually(async () => nowhere.ended() !== null, 'a made-up workspace is refused')
    assert.match(nowhere.ended()!, /no workspace "made-up"/u)
    nowhere.close()
    const panel: StudioSurfacePanelRef = { extensionId: moduleId, panelId: 'tasks', workspaceId: null }

    // Two windows of the owner view the panel, and a task added in one is on the board in both.
    const one = viewPanel(owner, panel)
    const two = viewPanel(second, panel)
    opened.push(one, two)
    await eventually(async () => one.controls.find({ type: 'Board' }) !== null, 'the first window draws the board')
    await eventually(async () => two.controls.find({ type: 'Board' }) !== null, 'the second window draws the board')
    await one.controls.type({ label: 'New task' }, 'Ship it')
    await one.controls.press({ role: 'button', text: 'Add' })
    await eventually(async () => two.cards('todo').includes('Ship it'), 'the other window sees the new task')
    assert.deepEqual(one.cards('todo'), ['Ship it'])

    // A card moved in one window is moved in both, and the move is answered in the window that made it.
    await one.controls.move({ type: 'BoardCard', label: 'Ship it' }, { toLaneId: 'done', index: 0 })
    assert.deepEqual(one.cards('done'), ['Ship it'])
    await eventually(async () => two.cards('done').includes('Ship it'), 'the other window sees the move')
    assert.deepEqual(two.cards('todo'), [])

    // An action that the panel refuses comes back with its sentence, to the window that sent it alone.
    await two.controls.press({ role: 'button', text: 'Add' })
    assert.deepEqual(two.refusals, ['A task needs a title.'])
    assert.deepEqual(one.refusals, [])

    // A browser tab of the owner views the same board and changes it, as a window does.
    const tab = await tabOf(served, ready.web, 'loopback')
    opened.push(tab)
    const inTab = viewPanel(tab, panel)
    opened.push(inTab)
    await eventually(async () => inTab.cards('done').includes('Ship it'), 'the browser tab draws the board')
    await inTab.controls.type({ label: 'New task' }, 'From the tab')
    await inTab.controls.press({ role: 'button', text: 'Add' })
    assert.deepEqual(inTab.refusals, [])
    await eventually(async () => one.cards('todo').includes('From the tab'), 'the window sees the tab’s task')
    await inTab.controls.move({ type: 'BoardCard', label: 'From the tab' }, { toLaneId: 'done', index: 0 })
    await eventually(async () => one.cards('done').includes('From the tab'), 'the window sees the tab’s move')

    // A paired device holds what its pairing's scopes carry (tailnetDeviceStudioScopes): one that may drive the
    // chats changes the panel, and one that may only read them sees it and is refused in a sentence. The
    // standalone server has no tailnet listener here, so each is paired as an app that holds the same scopes.
    const device = async (name: string, scopes: readonly TailnetScope[]) => {
      const offered = await owner.request('localApps.offer', {
        commandId: `offer ${name}`,
        input: { name, scopes: tailnetDeviceStudioScopes(scopes), ceiling: 'manual', toolReach: 'own' },
      })
      const client = await connect({
        transport: socketTransport({ socketPath: ready.rpcSocket }),
        client: { name },
        auth: { pairingCode: offered.code },
        reconnect: false,
        heartbeat: false,
        parkWhenOffline: false,
      })
      opened.push(client)
      const view = viewPanel(client, panel)
      opened.push(view)
      return view
    }
    const driving = await device('driving phone', ['conversation:operate'])
    await eventually(async () => driving.cards('done').includes('From the tab'), 'the driving device draws the board')
    await driving.controls.move({ type: 'BoardCard', label: 'From the tab' }, { toLaneId: 'todo', index: 0 })
    assert.deepEqual(driving.refusals, [])
    await eventually(async () => one.cards('todo').includes('From the tab'), 'the window sees the device’s move')
    const reading = await device('reading phone', ['conversation:read'])
    await eventually(async () => reading.cards('todo').includes('From the tab'), 'the reading device draws the board')
    await reading.controls.press({ role: 'button', text: 'Add' })
    assert.deepEqual(reading.refusals, ['reading phone may look at this panel but not change it.'])

    // An action larger than a panel takes is refused at the door, before the worker sees it.
    const viewer = one.viewer()
    assert.ok(viewer)
    await assert.rejects(
      owner.request('surfaces.act', {
        viewer,
        commandId: 'too large',
        up: {
          surface: one.reader.surfaceId ?? 'tasks',
          edit: 999,
          revision: one.reader.revision,
          message: { padding: 'x'.repeat(STUDIO_SURFACE_LIMITS.upBytes) },
        },
      }),
      (error: { code?: string }) => error.code === 'too_large',
    )

    // The worker stops and starts again: the viewers are told, then drawn afresh from a new snapshot.
    const firstViewer = one.viewers.at(-1)
    const off = await owner.request('extension.setEnabled', { moduleId, enabled: false, commandId: 'off' })
    assert.equal(off.ok, true, JSON.stringify(off))
    await eventually(async () => one.unavailable.length > 0, 'the window is told that the worker stopped')
    assert.equal(one.viewer(), null)
    const on = await owner.request('extension.setEnabled', { moduleId, enabled: true, commandId: 'on' })
    assert.equal(on.ok, true, JSON.stringify(on))
    await eventually(async () => one.viewer() !== null, 'the window has a viewer again', 20_000)
    assert.notEqual(one.viewer(), firstViewer, 'the worker that started again sent a fresh snapshot to a new viewer')
    await eventually(async () => one.cards('done').includes('Ship it'), 'the board is drawn as the worker kept it')
    assert.equal(one.ended(), null, 'the subscription itself stayed')

    // The worker dies: the server starts it again, and the viewers are drawn afresh from a new snapshot.
    const beforeCrash = one.viewer()
    const otherBeforeCrash = two.viewer()
    const told = one.unavailable.length
    process.kill(workerPid(served.child.pid!), 'SIGKILL')
    await eventually(async () => one.unavailable.length > told, 'the window is told that the worker stopped', 20_000)
    await eventually(async () => one.viewer() !== null, 'the window has a viewer again after the crash', 30_000)
    assert.notEqual(one.viewer(), beforeCrash)
    await eventually(
      async () => two.viewer() !== null && two.viewer() !== otherBeforeCrash,
      'the other window has a viewer again too',
      30_000,
    )
    assert.ok(two.cards('done').includes('Ship it'), 'the other window is drawn again from the new snapshot')
    assert.equal(two.ended(), null)

    // A panel that sends more than a client takes is refused at the door, and its viewer is told in one sentence.
    await installApproved(owner, writeLoudPanelExtension(join(scratch, 'source', 'loud')))
    const loud = viewPanel(owner, { extensionId: 'local.loud', panelId: 'big', workspaceId: null })
    opened.push(loud)
    await eventually(async () => loud.unavailable.length > 0, 'the viewer of the loud panel is told')
    assert.deepEqual(loud.unavailable, [copy.server.extensions.surfaces.tooLarge])
    assert.equal(loud.viewers.length, 0, 'nothing of the envelope reached the client')

    for (const view of [one, two, inTab, driving, reading]) assert.deepEqual(view.failures, [])
  } finally {
    for (const each of opened.reverse()) each.close()
    await stopServed(served)
  }
}, 180_000)

/** One tool's answer to an agent: what it says, or a failure naming the tool and why. */
async function callTool(
  session: Awaited<ReturnType<typeof mcpSession>>,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError: boolean; data: Record<string, any> }> {
  const called = await session.call('tools/call', { name, arguments: args })
  assert.ok(called.result, `${name} answered no result: ${JSON.stringify(called)}`)
  return {
    isError: called.result.isError === true,
    data: (called.result.structuredContent ?? {}) as Record<string, any>,
  }
}

test('an agent on a standalone server builds, checks and installs an extension there with the app’s own tools', async () => {
  const home = join(scratch, 'agent-home')
  const dataDir = join(scratch, 'agent-data')
  const projects = join(scratch, 'agent-projects')
  mkdirSync(projects, { recursive: true })
  // The catalogue's lists, moved to a folder on this machine, and git allowed to read a repository there, as a
  // development BuildDog reads them (catalogue-fetch.ts): the kill list is read before any install.
  const catalogue = join(scratch, 'agent-catalogue')
  mkdirSync(catalogue, { recursive: true })
  writeFileSync(
    join(catalogue, 'kill-list.json'),
    JSON.stringify({ killListVersion: 1, generatedAt: '2026-12-01T00:00:00Z', extensions: [] }),
  )
  const env = {
    ...isolatedEnv(home),
    SPRINTENGINE_EXTENSION_CATALOGUE_BASE: `file://${catalogue}`,
    SPRINTENGINE_EXTENSION_GIT_FILE_URLS: '1',
  }
  const served = serve(dataDir, env)
  let owner: StudioClient | null = null
  let mcp: Awaited<ReturnType<typeof mcpSession>> | null = null
  try {
    const { ready } = await served.next()
    assert.ok(ready?.gatewaySocket, `the gateway is up; stderr:\n${served.stderr()}`)
    mcp = await mcpSession(ready.gatewaySocket)
    const agent = mcp
    await agent.call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })

    // The server's own agents are offered the app's tools for extensions, over this server's machine. A panel is
    // opened on a screen only where the server has a window of its own, which this one has not.
    const names = await agent.toolNames()
    for (const name of [
      'extension.list',
      'extension.status',
      'extension.create',
      'extension.guide',
      'extension.dev.load',
      'extension.dev.list',
      'extension.dev.events',
      'extension.dev.panel',
      'extension.install',
      'extension.update',
    ])
      assert.ok(names.includes(name), `${name} is offered; listed: ${names.join(', ')}`)
    assert.equal(names.includes('extension.open'), false, 'a server with no window does not offer to open a panel')
    assert.equal(names.includes('visual.extension_shot'), false, 'nor a picture drawn in a window')

    // A new project from the surface-panel template, in a folder on the server's machine, with the guide's start.
    const created = await callTool(agent, 'extension.create', {
      name: 'tasks',
      template: 'surface-panel',
      parentDir: projects,
      brief: 'A board of tasks for this machine.',
    })
    assert.equal(created.isError, false, JSON.stringify(created.data))
    const project = join(projects, 'tasks')
    assert.equal(created.data.folder, project)
    assert.ok(existsSync(join(project, 'extension', 'extension.json')), 'the project is on the server’s disk')
    assert.ok(String(created.data.guide).length > 0, 'the answer carries the guide’s start, read on this server')
    const guide = await callTool(agent, 'extension.guide', { topic: 'dev-loop' })
    assert.equal(guide.isError, false, JSON.stringify(guide.data))

    // Loaded from its folder while it is written: nothing of it runs until the person approves it.
    const loaded = await callTool(agent, 'extension.dev.load', { path: join(project, 'extension') })
    assert.equal(loaded.isError, false, JSON.stringify(loaded.data))
    const moduleId = String(loaded.data.moduleId)
    assert.equal(moduleId, 'local.tasks')
    assert.equal(loaded.data.approval.state, 'pending')
    const refusedApproval = await callTool(agent, 'extension.dev.load', {
      path: join(project, 'extension'),
      approve: true,
    })
    assert.equal(refusedApproval.isError, true, 'nothing over an agent’s connection approves an extension')
    const unapproved = await callTool(agent, 'extension.dev.panel', { moduleId })
    assert.equal(unapproved.isError, true)
    assert.equal(unapproved.data.error.code, 'approval_required', JSON.stringify(unapproved.data))

    // The person approves it as it was shown, in a window of this server, and switches it on.
    owner = await ownerOf(served)
    const studio = owner
    const listed = await studio.request('extension.installed', {})
    const view = listed.modules.find((module) => module.manifest.id === moduleId)
    assert.equal(view?.approval.state, 'pending', JSON.stringify(view?.approval))
    const fingerprint = view?.approval.state === 'pending' ? view.approval.fingerprint : ''
    const approved = await studio.request('extension.approve', { moduleId, fingerprint, commandId: 'approve-dev' })
    assert.equal(approved.ok, true, JSON.stringify(approved))
    const enabled = await studio.request('extension.setEnabled', { moduleId, enabled: true, commandId: 'on-dev' })
    assert.equal(enabled.ok, true, JSON.stringify(enabled))

    // The panel answers: drawn on the server by the surface reader, with no window, then changed as a person would.
    let first: Awaited<ReturnType<typeof callTool>> | null = null
    await eventually(
      async () => {
        first = await callTool(agent, 'extension.dev.panel', { moduleId })
        return !first.isError
      },
      'the panel draws',
      40_000,
    )
    const drawn = first!.data
    assert.equal(drawn.panel, 'tasks')
    assert.ok(
      (drawn.outline as string[]).some((line) => line.trim().startsWith('Board')),
      drawn.outline.join('\n'),
    )
    assert.deepEqual(drawn.errors, [])
    const changed = await callTool(agent, 'extension.dev.panel', {
      moduleId,
      steps: [
        { action: 'type', target: { label: 'New task' }, text: 'Ship it' },
        { action: 'press', target: { role: 'button', text: 'Add' } },
        { action: 'press', target: { role: 'button', text: 'Add' } },
      ],
    })
    assert.equal(changed.isError, false, JSON.stringify(changed.data))
    assert.equal(changed.data.stepsDone, 3, JSON.stringify(changed.data))
    assert.ok(
      (changed.data.outline as string[]).some((line) => line.includes('BoardCard') && line.includes('Ship it')),
      changed.data.outline.join('\n'),
    )
    assert.deepEqual(changed.data.refusals, ['A task needs a title.'], 'the empty task is refused in a sentence')
    // The panel's model is the worker's: a second viewer sees the task.
    const again = await callTool(agent, 'extension.dev.panel', { moduleId })
    assert.ok((again.data.outline as string[]).some((line) => line.includes('Ship it')))

    // Published to a repository on this machine as an author pushes one, and installed from there by the agent.
    const repository = join(scratch, 'agent-repos', 'acme', 'tasks')
    mkdirSync(dirname(repository), { recursive: true })
    execFileSync('cp', ['-R', join(project, 'extension'), repository])
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, stdio: 'pipe' })
    git('init', '--quiet', '--initial-branch=main')
    git('config', 'user.email', 'dev@example.com')
    git('config', 'user.name', 'Dev')
    git('add', '-A')
    git('commit', '--quiet', '-m', 'Tasks')
    const installed = await callTool(agent, 'extension.install', { source: `file://${repository}` })
    assert.equal(installed.isError, false, JSON.stringify(installed.data))
    assert.equal(installed.data.moduleId, 'acme.tasks')
    assert.equal(installed.data.approval.state, 'pending', 'an install that runs code waits for the person')
    assert.ok(existsSync(join(dataDir, 'installed-extensions', 'acme.tasks', 'extension.json')))
    const status = await callTool(agent, 'extension.list', { source: 'third-party' })
    assert.equal(status.isError, false, JSON.stringify(status.data))
    const rows = status.data.modules as Array<{ id: string; approval?: string }>
    assert.equal(rows.find((row) => row.id === 'acme.tasks')?.approval, 'pending', JSON.stringify(rows))
    assert.ok(
      rows.some((row) => row.id === moduleId),
      JSON.stringify(rows),
    )
    // The person is asked: the installed list marks it for their review, as the desktop's window marks one.
    const waiting = (await studio.request('extension.installed', {})).modules.find(
      (module) => module.manifest.id === 'acme.tasks',
    )
    assert.equal(waiting?.reviewAsked, true, JSON.stringify(waiting))
  } finally {
    mcp?.close()
    owner?.close()
    await stopServed(served)
  }
}, 180_000)
