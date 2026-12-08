// An SSH machine hosts its own extensions, for real: the server tree is
// installed and started in a container's sshd as the desktop does it, and a
// window's owner connection, carried over the SSH session, installs an
// extension from a folder on that machine, approves it and switches it on.
// An agent on that machine then calls the extension's tool through the
// server's MCP gateway, as an agent's bridge there would. The worker runs
// there, its storage is in that server's data directory, and the approval
// names that machine. A surface panel of an extension there is drawn through
// the same connection, as the desktop's window draws it, and a press on it
// reaches the worker on that machine and comes back.
//
// Runs with STUDIO_TEST_DOCKER=1 and a Docker that answers. The Node archive
// is cached in STUDIO_TEST_CACHE (or the system temp directory).

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { DEFAULT_SSH_ENVIRONMENT_SETTINGS } from '../../../shared/ssh-environments'
import { createAskpassBroker } from './askpass'
import {
  DOCKER_TESTS,
  prepareSshdImage,
  SSHD_IMAGE_BUILD_MS,
  startSshd,
  type SshdFixture,
} from './__fixtures__/docker-sshd'
import { parseDestination, spawnSshSession } from './ssh-command'
import { SshEnvironment } from './ssh-environment'
import { ensureNodeBinary, serverTreeDigest } from './ssh-install'
import type { SessionProcess } from './ssh-session'
import { createLoopbackRoute } from '../environment-route'
import {
  connect,
  webSocketTransport,
  type StudioClient,
  type StudioWebSocketConstructor,
} from '../../../../packages/client-runtime/src/public'
import type { ComponentNode } from '../../../../packages/extension-sdk/src/components/tree'
import { scaffoldModuleProject } from '../../../../packages/extension-sdk/src/scaffold'
import { createPanelWindow } from '../../../../packages/extension-sdk/src/testing-window'
import type { StudioSurfacePush } from '../../../../packages/studio-protocol/src/public'
import { createSurfaceReader } from '../../../../packages/surface-reader/src/index'
import { noteTool, writeNotesExtension } from '../../../../tests/extension-folder'

const ROOT = join(__dirname, '..', '..', '..', '..')
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version
const CACHE = process.env.STUDIO_TEST_CACHE || join(tmpdir(), 'se-ssh-node-cache')
const DATA = '/home/dev/.local/share/sprintengine-studio/data'
const NOTE_TOOL = noteTool('notes')

let scratch = ''
let tree = ''
let digest = ''
let sshd: SshdFixture | null = null

beforeAll(async () => {
  if (!DOCKER_TESTS) return
  await prepareSshdImage()
  scratch = mkdtempSync(join(tmpdir(), 'se-sshd-extensions-'))
  tree = join(scratch, 'tree')
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-server.mjs'), '--wsl', '--out-dir', tree], {
    cwd: ROOT,
    stdio: 'pipe',
  })
  digest = serverTreeDigest(tree)
  sshd = startSshd({ hostname: 'build-box' })
}, SSHD_IMAGE_BUILD_MS)
afterAll(() => {
  sshd?.stop()
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

/** Node's WebSocket, saying the origin that a desktop window's says. */
function socketFrom(origin: string): StudioWebSocketConstructor {
  const NodeWebSocket = (globalThis as unknown as { WebSocket: new (url: string, init: unknown) => unknown }).WebSocket
  return class {
    constructor(url: string) {
      return new NodeWebSocket(url, { headers: { origin } }) as never
    }
  } as unknown as StudioWebSocketConstructor
}

// An agent's MCP connection on the machine, run there by the server's own
// Node: it finds the gateway through the discovery file, as the bridge does,
// waits until the tool is listed, calls it and prints the answer.
const AGENT_SCRIPT = `
const { readFileSync } = require('node:fs')
const { connect } = require('node:net')
const { createInterface } = require('node:readline')
const [infoFile, tool, text] = process.argv.slice(2)
const { socketPath } = JSON.parse(readFileSync(infoFile, 'utf8'))
const socket = connect(socketPath)
const replies = createInterface({ input: socket })[Symbol.asyncIterator]()
let id = 0
async function call(method, params = {}) {
  socket.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\\n')
  for (;;) {
    const next = await replies.next()
    if (next.done) throw new Error('the gateway closed the connection')
    const message = JSON.parse(next.value)
    if (message.id === id) return message
  }
}
;(async () => {
  await call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
  const deadline = Date.now() + 20000
  for (;;) {
    const listed = await call('tools/list')
    if (listed.result.tools.some((entry) => entry.name === tool)) break
    if (Date.now() > deadline) throw new Error(tool + ' was never listed')
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  const called = await call('tools/call', { name: tool, arguments: { text } })
  process.stdout.write(JSON.stringify(called))
  socket.end()
})().catch((error) => {
  process.stderr.write(String(error && error.stack || error))
  process.exit(1)
})
`

/**
 * The owner's connection to build-box, as a desktop window makes it over the
 * SSH session: the desktop's SSH environment installs and starts the server
 * tree there, and the window's ticket is minted over main's owner connection.
 */
async function withBuildBoxOwner(work: (owner: StudioClient, fixture: SshdFixture) => Promise<void>): Promise<void> {
  const fixture = sshd!
  const broker = await createAskpassBroker({ runAsNode: false, ask: async () => 'yes' })
  const destination = parseDestination('build-box')
  assert.ok(destination.ok)
  const env = new SshEnvironment({
    id: 'extensions',
    label: () => 'build-box',
    settings: () => ({ ...DEFAULT_SSH_ENVIRONMENT_SETTINGS, keepRunning: true }),
    spawn: ({ interactive }) =>
      spawnSshSession({
        ssh: 'ssh',
        destination: destination.destination,
        label: 'build-box',
        interactive,
        askpass: broker,
        configFile: fixture.configFile,
        env: { PATH: process.env.PATH, HOME: process.env.HOME },
      }) as unknown as SessionProcess,
    app: { version: VERSION, channel: 'latest' },
    dataName: 'data',
    startedBy: 'Studio on mac-mini',
    serverTree: () => ({ dir: tree, digest }),
    nodeBinary: (target) => ensureNodeBinary(target, { cacheDir: CACHE, subject: 'build-box' }),
    onChange: () => undefined,
  })
  const connection = await env.connect({ interactive: true })
  const route = createLoopbackRoute({ open: () => connection.open('ws') })
  try {
    // The owner's connection, as a desktop window makes it over the session.
    const routePort = await route.port()
    const ticket = async () => {
      const minted = await connection.owner.request('environment.windowTicket', {
        windowKey: 'window-1-1',
        origin: 'file://',
      })
      return { url: `ws://127.0.0.1:${routePort}${minted.path}`, token: minted.token }
    }
    const owner = await connect({
      transport: webSocketTransport({ ticket, WebSocket: socketFrom('file://') }),
      client: { name: 'owner window', kind: 'desktop' },
      reconnect: false,
    })
    try {
      await work(owner, fixture)
    } finally {
      owner.close()
    }
  } finally {
    await route.close()
    env.disconnect()
    broker.close()
  }
}

test.skipIf(!DOCKER_TESTS)(
  'build-box hosts an extension of its own: installed and approved by its owner, its tool called by an agent there',
  () =>
    withBuildBoxOwner(async (owner, fixture) => {
      // The extension's folder, on build-box, as its author left it there.
      const local = writeNotesExtension(join(scratch, 'notes'))
      execFileSync('docker', ['cp', local, `${fixture.id}:/home/dev/notes`])
      fixture.exec('chown -R dev:dev /home/dev/notes')

      assert.equal(owner.grant.owner, true)
      assert.equal(owner.welcome.environment.hostKind, 'ssh')
      assert.ok(owner.supports('extension-host'), "an SSH machine's server offers the extension host")

      const installed = await owner.request('extension.install', { path: '/home/dev/notes', commandId: 'install' })
      assert.equal(installed.ok, true, JSON.stringify(installed))
      const moduleId = installed.ok ? installed.moduleId : ''
      assert.equal(
        fixture.exec(`test -f ${DATA}/installed-extensions/${moduleId}/extension.json && echo yes`).trim(),
        'yes',
      )

      // The person is asked about build-box, the machine that would run it.
      const listed = await owner.request('extension.installed', {})
      assert.equal(listed.machine, 'build-box')
      const view = listed.modules.find((module) => module.manifest.id === moduleId)
      assert.equal(view?.approval.state, 'pending', JSON.stringify(view?.approval))
      const fingerprint = view?.approval.state === 'pending' ? view.approval.fingerprint : ''
      const approved = await owner.request('extension.approve', { moduleId, fingerprint, commandId: 'approve' })
      assert.equal(approved.ok, true, JSON.stringify(approved))
      const enabled = await owner.request('extension.setEnabled', { moduleId, enabled: true, commandId: 'on' })
      assert.equal(enabled.ok, true, JSON.stringify(enabled))

      // An agent on build-box calls the tool, with the server's own Node.
      const serverPid = fixture.exec(`sed -n 's/.*"pid":\\([0-9]*\\).*/\\1/p' ${DATA}/run/server.json`).trim()
      const node = fixture.exec(`readlink /proc/${serverPid}/exe`, 'dev').trim()
      execFileSync('docker', ['exec', '-i', '-u', 'dev', fixture.id, 'sh', '-c', 'cat > /home/dev/agent.cjs'], {
        input: AGENT_SCRIPT,
      })
      const answer = JSON.parse(
        fixture.exec(
          `${node} /home/dev/agent.cjs ${DATA}/sprintengine-studio-mcp-info.json ${NOTE_TOOL.name} 'kept on build-box'`,
          'dev',
        ),
      ) as { result?: { isError?: boolean; content: Array<{ text: string }> } }
      assert.notEqual(answer.result?.isError, true, JSON.stringify(answer))
      const ran = JSON.parse(answer.result!.content[0]!.text) as {
        file: string
        machine: string
        pid: number
        sdk: boolean
      }
      assert.equal(ran.machine, 'build-box', 'the worker ran on build-box')
      assert.equal(ran.sdk, true, 'the worker loaded the SDK that the server tree lends it')
      assert.ok(ran.file.startsWith(`${DATA}/`), `${ran.file} is in the server's data directory on build-box`)
      assert.equal(fixture.exec(`cat '${ran.file}'`, 'dev'), 'kept on build-box')
      assert.notEqual(String(ran.pid), serverPid, 'the worker runs in a process of its own')
    }),
)

/** Wait until `check` holds, or say what never happened. */
async function eventually(check: () => boolean, what: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}.`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

test.skipIf(!DOCKER_TESTS)(
  "build-box's surface panel is drawn over the owner's connection, and a press there comes back from its worker",
  () =>
    withBuildBoxOwner(async (owner, fixture) => {
      // The surface-panel template, as an author would put it on build-box.
      const project = join(scratch, 'tasks-project')
      const made = await scaffoldModuleProject({
        dir: project,
        templateId: 'surface-panel',
        id: 'tasks',
        displayName: 'Tasks',
        sdkVersion: '0.0.0',
        templatesRoot: join(ROOT, 'packages', 'extension-sdk', 'templates'),
      })
      assert.equal(made.ok, true, JSON.stringify(made))
      execFileSync('docker', ['cp', join(project, 'extension'), `${fixture.id}:/home/dev/tasks`])
      fixture.exec('chown -R dev:dev /home/dev/tasks')

      assert.ok(owner.supports('surface-panels'), "an SSH machine's server serves surface panels")
      const installed = await owner.request('extension.install', {
        path: '/home/dev/tasks',
        commandId: 'install-tasks',
      })
      assert.equal(installed.ok, true, JSON.stringify(installed))
      const moduleId = installed.ok ? installed.moduleId : ''
      const listed = await owner.request('extension.installed', {})
      const view = listed.modules.find((module) => module.manifest.id === moduleId)
      const fingerprint = view?.approval.state === 'pending' ? view.approval.fingerprint : ''
      const approved = await owner.request('extension.approve', { moduleId, fingerprint, commandId: 'approve-tasks' })
      assert.equal(approved.ok, true, JSON.stringify(approved))
      const enabled = await owner.request('extension.setEnabled', { moduleId, enabled: true, commandId: 'on-tasks' })
      assert.equal(enabled.ok, true, JSON.stringify(enabled))

      // The window's reader and its controls, as the desktop draws the panel.
      let viewer: string | null = null
      let ended: string | null = null
      const reader = createSurfaceReader({
        locale: 'en',
        send(up) {
          if (viewer) void owner.request('surfaces.act', { viewer, up, commandId: `act-${up.edit}` })
        },
      })
      const panel = createPanelWindow({
        dispatch(callback, args, edit) {
          reader.dispatch(callback, args, { ...(edit === undefined ? {} : { edit }), gesture: false })
          redraw()
        },
        act: async (run) => {
          run()
          redraw()
        },
        grantGesture: () => undefined,
        openUrl: () => undefined,
        chatRuntimes: [],
      })
      const redraw = () => {
        const drawn = reader.view()
        panel.draw(drawn.ok ? (drawn.tree as ComponentNode) : null)
      }
      const stop = owner.subscribe(
        'surfaces.panel',
        { extensionId: moduleId, panelId: 'tasks', workspaceId: null },
        {
          onPayload(payload: StudioSurfacePush) {
            if (payload.type === 'unavailable') {
              ended = payload.message
              return
            }
            reader.receive(payload.down)
            viewer = payload.viewer
            redraw()
          },
          onEnd(error) {
            ended = error?.message ?? 'ended'
          },
        },
      )
      try {
        await eventually(() => panel.controls.find({ type: 'Board' }) !== null || ended !== null, 'the board is drawn')
        assert.equal(ended, null)
        await panel.controls.type({ label: 'New task' }, 'Ship it')
        await panel.controls.press({ role: 'button', text: 'Add' })
        await eventually(
          () => panel.controls.findAll({ type: 'BoardCard' }).some((card) => card.props.title === 'Ship it'),
          'the task added on build-box is on the board',
        )
      } finally {
        stop()
        reader.dispose()
      }

      const removed = await owner.request('extension.uninstall', { moduleId, commandId: 'remove-tasks' })
      assert.equal(removed.ok, true, JSON.stringify(removed))
    }),
)
