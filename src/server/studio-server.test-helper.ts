import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { afterAll, beforeAll } from 'vitest'

import {
  connect,
  webSocketTransport,
  type StudioClient,
  type StudioWebSocketConstructor,
} from '../../packages/client-runtime/src/public'
import { standInPrograms } from '../../tests/stand-in-programs'

// The built server, run by plain Node with an owner's connection to it, for a
// test file that drives a whole server and no window (`serve-for-owner.cjs`).
// The only agent CLI that it finds is the stand-in of tests/docker/bin.

const ROOT = join(__dirname, '..', '..')
const FIXTURE = join(__dirname, '__fixtures__', 'serve-for-owner.cjs')

/** Node's WebSocket, saying the origin that a desktop window's says. */
function windowWebSocket(): StudioWebSocketConstructor {
  const NodeWebSocket = (globalThis as unknown as { WebSocket: new (url: string, init: unknown) => unknown }).WebSocket
  return class {
    constructor(url: string) {
      return new NodeWebSocket(url, { headers: { origin: 'file://' } }) as never
    }
  } as unknown as StudioWebSocketConstructor
}

/** Build the server for this file's tests. A server of one `name` finds the data that the one before it left. */
export function ownedServers(file: string) {
  let scratch = ''
  let bundle = ''

  beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), `studio-server-${file}-`)))
    bundle = join(ROOT, 'node_modules', '.cache', 'builddog', `studio-server-${file}-${process.pid}`, 'server.cjs')
    await promisify(execFile)(process.execPath, [join(ROOT, 'scripts', 'build-server.mjs'), '--outfile', bundle], {
      cwd: ROOT,
    })
  }, 120_000)

  afterAll(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true })
    if (bundle) rmSync(join(bundle, '..'), { recursive: true, force: true })
  })

  const withServer = async (
    name: string,
    variables: Record<string, string>,
    use: (owner: StudioClient, home: string) => Promise<void>,
  ): Promise<void> => {
    // A home of its own, so nothing the server does reaches the real one.
    const home = join(scratch, name, 'home')
    mkdirSync(home, { recursive: true })
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      ...standInPrograms(join(scratch, name)),
    }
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

  return { withServer, scratch: () => scratch }
}
