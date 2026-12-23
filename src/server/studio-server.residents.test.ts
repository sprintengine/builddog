import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, test } from 'vitest'

import {
  connect,
  webSocketTransport,
  type StudioClient,
  type StudioWebSocketConstructor,
} from '../../packages/client-runtime/src/public'

// The server in the long-lived agents' container, end to end but for its
// browser: the built server is run with the variables that the image sets, and
// an owner's connection makes an agent's chat, reads its computer and deletes
// it. A server that is run without them has no such capability. The browser is
// in residents/computer/residents-computer.docker.test.ts.

const ROOT = join(__dirname, '..', '..')
const FIXTURE = join(__dirname, '__fixtures__', 'serve-for-owner.cjs')
let scratch = ''
let bundle = ''

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'studio-server-residents-')))
  bundle = join(ROOT, 'node_modules', '.cache', 'builddog', `studio-server-residents-${process.pid}`, 'server.cjs')
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-server.mjs'), '--outfile', bundle], {
    cwd: ROOT,
    stdio: 'pipe',
  })
}, 120_000)

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true })
  if (bundle) rmSync(join(bundle, '..'), { recursive: true, force: true })
})

/** Node's WebSocket, saying the origin that a desktop window's says. */
function windowWebSocket(): StudioWebSocketConstructor {
  const NodeWebSocket = (globalThis as unknown as { WebSocket: new (url: string, init: unknown) => unknown }).WebSocket
  return class {
    constructor(url: string) {
      return new NodeWebSocket(url, { headers: { origin: 'file://' } }) as never
    }
  } as unknown as StudioWebSocketConstructor
}

async function withServer(
  name: string,
  variables: Record<string, string>,
  use: (owner: StudioClient, home: string) => Promise<void>,
): Promise<void> {
  // A home of its own, so nothing the server does reaches the real one.
  const home = join(scratch, name, 'home')
  mkdirSync(home, { recursive: true })
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home }
  env.XDG_DATA_HOME = join(home, '.local', 'share')
  env.XDG_STATE_HOME = join(home, '.local', 'state')
  for (const key of Object.keys(env)) if (key.startsWith('BUILDDOG_')) delete env[key]
  const child = spawn(
    process.execPath,
    [FIXTURE, bundle, join(scratch, name, 'data'), ROOT, JSON.stringify({ hostKind: 'ssh' })],
    { env: { ...env, ...variables }, cwd: tmpdir() },
  )
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const next = async () => {
    const line = await lines.next()
    assert.equal(line.done, false, stderr)
    return JSON.parse(line.value as string) as Record<string, never>
  }
  let owner: StudioClient | null = null
  try {
    assert.ok((await next()).ready, stderr)
    child.stdin.write('{"op":"ticket"}\n')
    const { ticket } = await next()
    owner = await connect({
      transport: webSocketTransport({ ticket: async () => ticket, WebSocket: windowWebSocket() }),
      client: { name: 'owner window', kind: 'desktop' },
      reconnect: false,
      heartbeat: false,
      parkWhenOffline: false,
    })
    await use(owner, home)
  } finally {
    owner?.close()
    child.stdin.write('{"op":"stop"}\n')
    assert.equal(await exited, 0, stderr)
  }
}

test('the server in the agents’ container makes, keeps and deletes an agent’s chat', async () => {
  await withServer('on', { BUILDDOG_RESIDENTS: '1', BUILDDOG_RESIDENTS_BROWSER: '0' }, async (owner, home) => {
    const made = await owner.request('resident.chat', {
      commandId: 'make',
      id: 'biscuit',
      name: 'Biscuit',
      job: 'Look after the invoices.',
      model: { cli: 'claude-code', model: '' },
    })
    assert.equal(made.created, true)
    const again = await owner.request('resident.chat', { commandId: 'open', id: 'biscuit', name: 'Biscuit' })
    assert.deepEqual(again, { ...made, created: false })
    const folder = join(home, 'agents', 'biscuit')
    assert.equal(JSON.parse(readFileSync(join(folder, 'agent.json'), 'utf8')).job, 'Look after the invoices.')
    const { workspaces } = await owner.request('workspaces.list', {})
    assert.equal(workspaces.find((each) => each.id === made.workspaceId)?.resident, true)

    const view = await owner.request('computer.state', { resident: 'biscuit' })
    assert.equal(view.available, false)
    await assert.rejects(owner.request('computer.state', { resident: 'nobody' }), /not on this computer/u)
    await owner.request('computer.close', { commandId: 'close' })

    await owner.request('resident.forget', { commandId: 'forget', id: 'biscuit' })
    assert.equal(existsSync(folder), false)
    assert.deepEqual((await owner.request('workspaces.list', {})).workspaces, [])
  })
}, 60_000)

test('any other server has no agents’ computer', async () => {
  await withServer('off', {}, async (owner) => {
    await assert.rejects(owner.request('computer.state', { resident: 'biscuit' }))
  })
}, 60_000)
