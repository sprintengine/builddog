// An SSH machine hosts its own extensions, for real: the server tree is
// installed and started in a container's sshd as the desktop does it, and a
// window's owner connection, carried over the SSH session, installs an
// extension from a folder on that machine, approves it and switches it on.
// An agent on that machine then calls the extension's tool through the
// server's MCP gateway, as an agent's bridge there would. The worker runs
// there, its storage is in that server's data directory, and the approval
// names that machine.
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
  type StudioWebSocketConstructor,
} from '../../../../packages/client-runtime/src/public'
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

test.skipIf(!DOCKER_TESTS)(
  'build-box hosts an extension of its own: installed and approved by its owner, its tool called by an agent there',
  async () => {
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
      // The extension's folder, on build-box, as its author left it there.
      const local = writeNotesExtension(join(scratch, 'notes'))
      execFileSync('docker', ['cp', local, `${fixture.id}:/home/dev/notes`])
      fixture.exec('chown -R dev:dev /home/dev/notes')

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
      } finally {
        owner.close()
      }
    } finally {
      await route.close()
      env.disconnect()
      broker.close()
    }
  },
)
