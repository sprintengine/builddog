// ssh's own compression on a session, measured on the wire. A session is
// spawned the way the app spawns one (spawnSshSession, so with `-C`) and the
// same argv is spawned again without `-C`. Each reaches the suite's sshd
// container through a counting proxy here, so the test reads the bytes that
// the ssh connection itself carried, after encryption, in both directions.
//
// The remote end is `cat`, so everything that is sent comes back, and the
// test checks that it came back unchanged. Three loads go through it: a long
// chat's history in one JSON line, a streamed turn of small deltas sent one at
// a time (each waits for its echo, so each crosses as a packet of its own, as
// a streamed answer does), and an already compressed archive, which is what an
// install sends and which must not grow much. The round trip of a small
// message is timed with and without, and logged.
//
// Runs with STUDIO_TEST_DOCKER=1 and a Docker that answers.

import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, test } from 'vitest'

import {
  DOCKER_TESTS,
  prepareSshdImage,
  SSHD_IMAGE_BUILD_MS,
  startSshd,
  type SshdFixture,
} from './__fixtures__/docker-sshd'
import { buildSshArgs, parseDestination, spawnSshSession, type SshDestination } from './ssh-command'

const READY = '@@COMPRESSION_READY'
const STREAMED_DELTAS = 2_000
const ROUND_TRIPS = 300

let sshd: SshdFixture | null = null
let proxy: Server | null = null
let configFile = ''
let destination: SshDestination
/** The bytes that each connection through the proxy carried: both ways together, and from the machine alone. */
const connections: Array<{ bytes: number; down: number }> = []

/** A small seeded generator (mulberry32), so every run sends the same text. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/**
 * Real text to fill the messages with: this folder's own source files, which
 * read as a coding chat does, prose in the comments and code in the rest.
 */
function corpus(): string {
  return readdirSync(__dirname)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .sort()
    .map((name) => readFileSync(join(__dirname, name), 'utf8'))
    .join('\n')
}

/**
 * A long chat's history as one JSON line of about a megabyte: turns and tool
 * results cut in order from the corpus. The corpus is a few hundred kilobytes,
 * so a repeat lies far beyond the 32 KB that deflate can look back.
 */
function longChat(): string {
  const next = random(7)
  const text = corpus()
  const entries = []
  let at = 0
  for (let entry = 0; Buffer.byteLength(JSON.stringify(entries)) < 1_000_000; entry++) {
    const length = 200 + Math.floor(next() * 3_000)
    const slice = text.slice(at, at + length)
    at = at + length >= text.length ? 0 : at + length
    const role = entry % 3 === 2 ? 'tool' : entry % 3 === 0 ? 'user' : 'assistant'
    entries.push({
      id: `msg-${entry.toString(36)}-${Math.floor(next() * 1e9).toString(36)}`,
      role,
      createdAt: 1_765_000_000_000 + entry * 7_919,
      ...(role === 'tool' ? { tool: { name: 'read_file', output: slice } } : { text: slice }),
    })
  }
  return JSON.stringify({ jsonrpc: '2.0', id: 12, result: { conversationId: 'c-0042', entries } })
}

/** A streamed turn: the corpus's comment prose, a few words to each delta line. */
function streamedTurn(): string[] {
  const next = random(11)
  const words = corpus()
    .split('\n')
    .filter((line) => /^\s*(\/\/|\*)/u.test(line))
    .map((line) => line.replace(/^\s*(\/\/|\/\*\*|\*)\s?/u, ''))
    .join(' ')
    .split(/\s+/u)
    .filter(Boolean)
  let at = 0
  return Array.from({ length: STREAMED_DELTAS }, (_, seq) => {
    const count = 3 + Math.floor(next() * 10)
    const text = words.slice(at, at + count).join(' ')
    at = at + count >= words.length ? 0 : at + count
    return JSON.stringify({
      jsonrpc: '2.0',
      method: 'conversation.delta',
      params: { conversationId: 'c-0042', messageId: 'm-7', seq, text: ` ${text}` },
    })
  })
}

/** The proxy that ssh connects through, counting what each connection carries. */
function startProxy(target: number): Promise<number> {
  return new Promise((resolve) => {
    proxy = createServer((client: Socket) => {
      const upstream = connect(target, '127.0.0.1')
      const tally = { bytes: 0, down: 0 }
      connections.push(tally)
      client.on('data', (chunk: Buffer) => (tally.bytes += chunk.length))
      upstream.on('data', (chunk: Buffer) => {
        tally.bytes += chunk.length
        tally.down += chunk.length
      })
      client.pipe(upstream)
      upstream.pipe(client)
      const end = () => {
        client.destroy()
        upstream.destroy()
      }
      client.on('error', end).on('close', end)
      upstream.on('error', end).on('close', end)
    })
    proxy.listen(0, '127.0.0.1', () => resolve((proxy!.address() as AddressInfo).port))
  })
}

/** One session whose remote end is `cat`: what is sent comes back. */
type Echo = {
  /** Send these bytes and wait for all of them to come back. */
  round(data: Buffer): Promise<Buffer>
  /** The bytes that this session's connection has carried so far. */
  wire(): number
  /** Of those, the bytes that came from the machine. */
  down(): number
  close(): Promise<void>
}

async function openEcho(compress: boolean): Promise<Echo> {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME }
  const before = connections.length
  let child: ChildProcessWithoutNullStreams
  if (compress)
    child = spawnSshSession({
      ssh: 'ssh',
      destination,
      label: 'build-box',
      interactive: false,
      askpass: null,
      configFile,
      env,
    }) as unknown as ChildProcessWithoutNullStreams
  else {
    // The app's argv with the one flag taken out.
    const args = buildSshArgs(destination, { batch: true, configFile }).filter((arg) => arg !== '-C')
    child = spawn('ssh', args, { env: { ...env, LC_ALL: 'C' }, stdio: ['pipe', 'pipe', 'pipe'] })
  }
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
  let pending = Buffer.alloc(0)
  let wake: (() => void) | null = null
  child.stdout.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk])
    wake?.()
  })
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  const waitFor = (ready: () => boolean) =>
    new Promise<void>((resolve, reject) => {
      const check = () => {
        if (ready()) {
          wake = null
          resolve()
        } else if (child.exitCode !== null) reject(new Error(`ssh ended: ${stderr}`))
      }
      wake = check
      check()
      void closed.then(check)
    })
  child.stdin.write(`echo ${READY}; exec cat\n`)
  // A login profile's greeting may come first: everything up to the marker is dropped.
  await waitFor(() => pending.includes(`${READY}\n`))
  pending = pending.subarray(pending.indexOf(`${READY}\n`) + READY.length + 1)
  const tally = connections[before]
  assert.ok(tally, 'the session went through the counting proxy')
  return {
    async round(data) {
      child.stdin.write(data)
      await waitFor(() => pending.length >= data.length)
      const back = pending.subarray(0, data.length)
      pending = pending.subarray(data.length)
      return back
    },
    wire: () => tally.bytes,
    down: () => tally.down,
    async close() {
      child.stdin.end()
      await closed
    },
  }
}

type Measured = {
  chat: number
  chatDown: number
  streamed: number
  archive: number
  archiveMs: number
  roundTripMs: number
}

async function measure(compress: boolean, chat: string, deltas: string[], archive: Buffer): Promise<Measured> {
  const echo = await openEcho(compress)
  try {
    let start = echo.wire()
    const downStart = echo.down()
    const chatBack = await echo.round(Buffer.from(`${chat}\n`))
    assert.equal(chatBack.toString('utf8'), `${chat}\n`, 'the long chat came back unchanged')
    const chatBytes = echo.wire() - start
    const chatDown = echo.down() - downStart

    start = echo.wire()
    for (const [index, delta] of deltas.entries()) {
      const back = await echo.round(Buffer.from(`${delta}\n`))
      if (back.toString('utf8') !== `${delta}\n`) assert.fail(`delta ${index} came back changed`)
    }
    const streamedBytes = echo.wire() - start

    start = echo.wire()
    const began = performance.now()
    const archiveBack = await echo.round(archive)
    const archiveMs = performance.now() - began
    assert.ok(archiveBack.equals(archive), 'the compressed archive came back unchanged')
    const archiveBytes = echo.wire() - start

    const times: number[] = []
    const ping = Buffer.from(`${JSON.stringify({ t: 'ack', n: 0, at: 1_765_000_000_000 })}\n`)
    for (let index = 0; index < ROUND_TRIPS; index++) {
      const began = performance.now()
      await echo.round(ping)
      times.push(performance.now() - began)
    }
    times.sort((a, b) => a - b)
    return {
      chat: chatBytes,
      chatDown,
      streamed: streamedBytes,
      archive: archiveBytes,
      archiveMs,
      roundTripMs: times[Math.floor(times.length / 2)]!,
    }
  } finally {
    await echo.close()
  }
}

beforeAll(async () => {
  if (!DOCKER_TESTS) return
  await prepareSshdImage()
  sshd = startSshd()
  const port = await startProxy(sshd.port)
  // The container's host key, under the name that ssh looks the proxy up by.
  const scanned = spawnSync('ssh-keyscan', ['-p', String(sshd.port), '127.0.0.1'], { encoding: 'utf8' }).stdout
  const knownHosts = join(sshd.dir, 'known_hosts_proxy')
  writeFileSync(
    knownHosts,
    scanned
      .split('\n')
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => `[127.0.0.1]:${port} ${line.split(' ').slice(1).join(' ')}`)
      .join('\n') + '\n',
  )
  configFile = join(sshd.dir, 'ssh_config_proxy')
  writeFileSync(
    configFile,
    [
      'Host build-box',
      '  HostName 127.0.0.1',
      `  Port ${port}`,
      '  User dev',
      `  IdentityFile ${sshd.keyPath}`,
      '  IdentitiesOnly yes',
      `  UserKnownHostsFile ${knownHosts}`,
      '',
    ].join('\n'),
  )
  const parsed = parseDestination('build-box')
  assert.ok(parsed.ok)
  destination = parsed.destination
}, SSHD_IMAGE_BUILD_MS)

afterAll(() => {
  proxy?.close()
  sshd?.stop()
})

test.skipIf(!DOCKER_TESTS)(
  "a session's traffic arrives unchanged with ssh's compression on, and fewer bytes cross the wire",
  async () => {
    const chat = longChat()
    const deltas = streamedTurn()
    // What an install sends is a gzipped archive: random bytes, gzipped, do not shrink again.
    const archive = gzipSync(randomBytes(8 * 1024 * 1024))
    const off = await measure(false, chat, deltas, archive)
    const on = await measure(true, chat, deltas, archive)
    const streamedPayload = deltas.reduce((sum, delta) => sum + Buffer.byteLength(delta) + 1, 0)
    console.log(
      `long chat, ${Buffer.byteLength(chat)} bytes each way: ${off.chat} bytes on the wire without, ${on.chat} with (from the machine ${off.chatDown} and ${on.chatDown}); ` +
        `streamed turn, ${deltas.length} deltas of ${streamedPayload} bytes each way: ${off.streamed} without, ${on.streamed} with; ` +
        `gzipped archive, ${archive.length} bytes each way: ${off.archive} without in ${off.archiveMs.toFixed(0)} ms, ` +
        `${on.archive} with in ${on.archiveMs.toFixed(0)} ms; ` +
        `median round trip of a small message: ${off.roundTripMs.toFixed(3)} ms without, ${on.roundTripMs.toFixed(3)} ms with`,
    )
    // Without compression the wire carries at least the payload, both ways.
    assert.ok(off.chat >= 2 * Buffer.byteLength(chat))
    assert.ok(off.streamed >= 2 * streamedPayload)
    // How much is saved depends on how the two ends split their writes, which
    // differs from one machine to the next: a hosted runner saved 37 percent
    // on the long chat where a desktop saved 55, and 14 percent on the streamed
    // turn where a desktop saved 42. The test asks for a fifth on the long chat
    // and only for fewer bytes on the streamed turn.
    assert.ok(on.chat < off.chat * 0.8, `the long chat took ${on.chat} bytes with compression, ${off.chat} without`)
    assert.ok(
      on.streamed < off.streamed,
      `the streamed turn took ${on.streamed} bytes with compression, ${off.streamed} without`,
    )
    // An archive that is compressed already costs at most a little more.
    assert.ok(
      on.archive < off.archive * 1.02,
      `the archive took ${on.archive} bytes with compression, ${off.archive} without`,
    )
  },
  120_000,
)
