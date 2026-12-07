import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { connect as connectSocket } from 'node:net'
import { hostname, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, test } from 'vitest'

import {
  connect,
  webSocketTransport,
  type StudioClient,
  type StudioWebSocketConstructor,
} from '../../packages/client-runtime/src/public'
import { extensionManifest, noteTool, writeExtensionFolder, writeNotesExtension } from '../../tests/extension-folder'
import { chatExtensionContributions } from './extensions/agent-contributions/projection'
import { DATA_DIR_RECORD_FILE } from './core/data-dir'
import {
  STUDIO_MODULES_METHODS,
  STUDIO_MODULES_OWNER,
  STUDIO_PROTOCOL_VERSION,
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
// the desktop app keeps its own extensions.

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
 * A declarative extension that hands chats a local MCP server and a model
 * provider, as `local.tools`: its provider is `local.tools/acme`.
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
        providers: [
          {
            id: 'acme',
            name: 'Acme',
            baseUrl: 'https://api.example.com',
            modelsPath: '/v1/models',
            models: [{ id: 'acme-large', name: 'Acme Large' }],
            apiKey: { label: 'Acme API key' },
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

test('a server that shares the desktop app’s data directory runs none of the extensions kept there', async () => {
  const home = join(scratch, 'shared-home')
  const dataDir = join(scratch, 'shared-data')
  const env = isolatedEnv(home)
  // An extension that is approved and switched on in the directory, and has
  // run; and one that hands chats a local MCP server and a model provider,
  // which the directory keeps projected for them.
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
      assert.match(JSON.stringify(await owner.request('providers.list', {})), /local\.tools\/acme/u)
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
      await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
      // Long enough for an extension's worker to have started and handed out its tool.
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      assert.equal((await mcp.toolNames()).includes(NOTE_TOOL.name), false, 'no tool of it is listed')
      assert.equal(readFileSync(starts, 'utf8'), startsBefore, 'its worker never started')
      // A chat here is offered none of the providers that the directory keeps projected.
      assert.doesNotMatch(JSON.stringify(await owner.request('providers.list', {})), /local\.tools\/acme/u)
    } finally {
      mcp.close()
      owner.close()
    }
  } finally {
    await stopServed(shared)
  }
}, 120_000)

test('a browser tab, on this machine or over the tailnet, lists the extensions but never changes which run', async () => {
  const home = join(scratch, 'tab-home')
  const dataDir = join(scratch, 'tab-data')
  const served = serve(dataDir, isolatedEnv(home), { web: { port: 0, publicOrigins: [], staticDir: null } })
  try {
    const { ready } = await served.next()
    assert.ok(ready.web, `the web listener is up; stderr:\n${served.stderr()}`)
    const owner = await ownerOf(served)
    const moduleId = await installApproved(owner, writeNotesExtension(join(scratch, 'source', 'tabbed'), 'tabbed'))
    owner.close()

    // Every method that changes what runs here: the ones held to an owner for that reason.
    const changes = Object.entries(STUDIO_MODULES_METHODS)
      .filter(([, spec]) => (spec as { owner?: string }).owner === STUDIO_MODULES_OWNER)
      .map(([method]) => method)
    for (const method of ['install', 'installFrom', 'approve', 'setEnabled', 'update', 'uninstall', 'devLoad'])
      assert.ok(changes.includes(`extension.${method}`), `extension.${method} is among them`)

    for (const route of ['loopback', 'tailnet'] as const) {
      const tab = await tabOf(served, ready.web, route)
      try {
        assert.equal(tab.grant.owner, true, `a ${route} tab holds an owner's grant`)
        assert.ok(tab.supports('extension-host'), `a ${route} tab may still list the extensions`)
        const listed = await tab.request('extension.installed', {})
        assert.ok(listed.modules.some((module) => module.manifest.id === moduleId))
        for (const method of changes) {
          const refused = await tab
            .request(method as 'extension.uninstall', { moduleId, commandId: `${route} ${method}` })
            .then(
              (answer) => ({ answer }),
              (error: unknown) => ({ error: error as { code?: string; message?: string } }),
            )
          assert.ok('error' in refused, `${method} is refused to a ${route} tab: ${JSON.stringify(refused)}`)
          assert.equal(refused.error.code, 'owner_required', `${method}: ${refused.error.message}`)
          assert.match(refused.error.message ?? '', /never changes which extensions run/u)
        }
      } finally {
        tab.close()
      }
    }

    // Nothing that they asked for happened.
    const again = await ownerOf(served)
    const listed = await again.request('extension.installed', {})
    const view = listed.modules.find((module) => module.manifest.id === moduleId)
    assert.equal(view?.approval.state, 'approved', JSON.stringify(view?.approval))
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
