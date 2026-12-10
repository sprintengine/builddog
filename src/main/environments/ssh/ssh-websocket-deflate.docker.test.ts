// The WebSocket codec's permessage-deflate over a real network hop. The web
// listener runs here, on loopback, as it does behind `tailscale serve`, and
// each client reaches it through a real SSH connection to the suite's sshd
// container: a local forward into the container and a remote forward back out
// of it, both carried by one SSH session. So every byte crosses TCP into the
// container and back, twice over SSH, before it reaches the listener.
//
//   client ─► 127.0.0.1:<local forward> ─ssh─► container 127.0.0.1:<port>
//          ─ssh─► counting proxy ─► web listener (the real one, and its codec)
//
// The clients are two independent implementations of the extension: Node's
// own WebSocket, which a desktop dials another machine with, and a real
// headless Chromium, which compresses what it sends. Each opens one socket and
// sends a few thousand messages: short ones under the codec's threshold mixed
// with long ones, a streamed chat answer's deltas, a multi-megabyte history,
// and random text. The listener's Studio side here is an echo, so each
// message crosses the codec in both directions, and the listener's own window
// of what it sent (the dictionary for its next message) is exercised across
// thousands of messages, with short messages that skip it in between. A drift
// between that window and the client's would corrupt a later message.
//
// The proxy in front of the listener counts what the listener's socket
// actually sends and receives, and reads the frame headers, so the test knows
// how many messages went compressed and how many bytes the wire carried.
//
// The real path's authentication is used: a browser session paired through
// the listener's own exchange route, and a single-use ticket for each socket.
// The Studio protocol behind it is not: the echo stands in for it, because
// what is under test is the listener's handshake and the codec.
//
// Runs with STUDIO_TEST_DOCKER=1 and a Docker that answers. The Chromium case
// needs Playwright's Chromium (`npx playwright-core install chromium`); without
// one it is skipped here and fails in CI.

import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { afterAll, beforeAll, test } from 'vitest'

import { removeTestFolder, testDatabaseAt } from '../../../../tests/studio-database'
import { createWebListener, type WebListener } from '../../../server/web/web-listener'
import { createWebSessionStore, type WebSessionStore } from '../../../server/web/web-sessions'
import { openWebStaticRoot } from '../../../server/web/web-static'
import { DEFLATE_MIN_MESSAGE_BYTES } from '../../automation/tailnet/websocket-deflate'
import { createWebSocketFrameDecoder, encodeMaskedTextFrame } from '../../automation/tailnet/websocket-frames'
import {
  DOCKER_TESTS,
  prepareSshdImage,
  SSHD_IMAGE_BUILD_MS,
  startSshd,
  type SshdFixture,
} from './__fixtures__/docker-sshd'

/** The name a browser reaches the listener by, as it would reach a `tailscale serve` name. */
const SERVE_NAME = 'build-box.example.ts.net'
/** The port that the remote forward listens on inside the container. */
const CONTAINER_PORT = 18_080
/** Messages on each socket: enough that a drift of the shared window would show. */
const MESSAGES = 3_000

let dir = ''
let sshd: SshdFixture | null = null
let tunnel: ChildProcess | null = null
let proxy: Server | null = null
let listener: WebListener | null = null
let sessions: WebSessionStore
let listenerPort = 0
let tunnelPort = 0
let sessionId = ''
const tallies: Tally[] = []

// ---------------------------------------------------------------------------
// The messages: deterministic, so a failure names the message that broke.

/** A small seeded generator (mulberry32), so every run sends the same messages. */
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

const WORDS = (
  'the agent read the file and found that the test fails because the fixture ' +
  'expects a trailing newline which the writer drops when the buffer is flushed ' +
  'early so the fix keeps the newline and adds a case for an empty file héllo ✓'
).split(' ')

/** Random printable text with no newline, which the line-based Studio stream would split. */
function noise(next: () => number, length: number): string {
  let text = ''
  for (let index = 0; index < length; index++) text += String.fromCharCode(0x21 + Math.floor(next() * 94))
  return text
}

/**
 * Random text of at least `bytes` bytes, half printable ASCII and half
 * two-byte characters. Its bytes vary enough that a message just over the
 * threshold does not shrink when deflated, so it is sent as it is.
 */
function wideNoise(next: () => number, bytes: number): string {
  let text = ''
  while (Buffer.byteLength(text) < bytes)
    text +=
      next() < 0.5
        ? String.fromCharCode(0x20 + Math.floor(next() * 95))
        : String.fromCharCode(0x80 + Math.floor(next() * 0x780))
  return text
}

/**
 * A run of messages like a chat's traffic, with the cases that matter to the
 * codec mixed in: under the 256-byte threshold, just over it, streamed deltas
 * that gain most from the shared window, long JSON, random text that may not
 * shrink at all, a multi-megabyte history and a few megabytes of noise.
 */
function messagesFor(seed: number): string[] {
  const next = random(seed)
  const messages: string[] = []
  let seq = 0
  for (let index = 0; index < MESSAGES; index++) {
    if (index === 500) {
      // A long chat's history in one message, a few megabytes of repetitive JSON.
      const entries = Array.from({ length: 14_000 }, (_, entry) => ({
        id: `msg-${entry}`,
        role: entry % 2 === 0 ? 'user' : 'assistant',
        createdAt: 1_765_000_000_000 + entry * 1_000,
        text: Array.from({ length: 30 }, (__, word) => WORDS[(entry * 7 + word) % WORDS.length]).join(' '),
      }))
      messages.push(JSON.stringify({ jsonrpc: '2.0', id: index, result: { entries } }))
      continue
    }
    if (index === 1_500) {
      messages.push(JSON.stringify({ blob: noise(next, 3 * 1024 * 1024) }))
      continue
    }
    const pick = next()
    if (pick < 0.35) {
      // Short: a ping, a cursor move, an acknowledgement.
      messages.push(JSON.stringify({ t: 'ack', n: index, at: Math.floor(next() * 1e9) }))
    } else if (pick < 0.75) {
      // A streamed answer's delta, a little over the threshold.
      const words = Array.from({ length: 30 + Math.floor(next() * 20) }, () => WORDS[Math.floor(next() * WORDS.length)])
      messages.push(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'conversation.delta',
          params: { conversationId: 'c-0042', messageId: 'm-7', seq: seq++, text: words.join(' ') },
        }),
      )
    } else if (pick < 0.8) {
      // Random text just over the threshold, which would not shrink and goes out as it is.
      messages.push(wideNoise(next, DEFLATE_MIN_MESSAGE_BYTES + Math.floor(next() * 64)))
    } else if (pick < 0.85) {
      // Random text around the threshold.
      messages.push(noise(next, 200 + Math.floor(next() * 800)))
    } else if (pick < 0.97) {
      // A tool's result: a few kilobytes of JSON.
      const lines = Array.from({ length: 20 + Math.floor(next() * 200) }, (_, line) => ({
        line,
        text: WORDS.slice(0, 5 + Math.floor(next() * 20)).join(' '),
      }))
      messages.push(JSON.stringify({ jsonrpc: '2.0', id: index, result: { lines } }))
    } else {
      // Tens of kilobytes of random text.
      messages.push(noise(next, 10_000 + Math.floor(next() * 60_000)))
    }
  }
  return messages
}

// ---------------------------------------------------------------------------
// What the listener's socket carried, read at the TCP level.

/** One direction of one connection: its bytes, and its frames read from their headers. */
type Direction = {
  bytes: number
  head: string
  inHead: boolean
  buffer: Buffer
  skip: number
  dataFrames: number
  compressedFrames: number
}

type Tally = { label: string; toClient: Direction; toServer: Direction }

function direction(): Direction {
  return { bytes: 0, head: '', inHead: true, buffer: Buffer.alloc(0), skip: 0, dataFrames: 0, compressedFrames: 0 }
}

/** Count the bytes, and read each frame's header (RSV1, opcode, length) as it streams past. */
function observe(side: Direction, chunk: Buffer): void {
  side.bytes += chunk.length
  let data = chunk
  if (side.inHead) {
    const text = data.toString('latin1')
    const end = (side.head + text).indexOf('\r\n\r\n')
    if (end === -1) {
      side.head += text
      return
    }
    const taken = end + 4 - side.head.length
    side.head = (side.head + text).slice(0, end + 4)
    side.inHead = false
    data = data.subarray(taken)
  }
  side.buffer = Buffer.concat([side.buffer, data])
  for (;;) {
    if (side.skip > 0) {
      const dropped = Math.min(side.skip, side.buffer.length)
      side.buffer = side.buffer.subarray(dropped)
      side.skip -= dropped
      if (side.skip > 0) return
    }
    if (side.buffer.length < 2) return
    const first = side.buffer[0]
    const second = side.buffer[1]
    let length = second & 0x7f
    let offset = 2
    if (length === 126) {
      if (side.buffer.length < 4) return
      length = side.buffer.readUInt16BE(2)
      offset = 4
    } else if (length === 127) {
      if (side.buffer.length < 10) return
      length = Number(side.buffer.readBigUInt64BE(2))
      offset = 10
    }
    if (second & 0x80) offset += 4
    if (side.buffer.length < offset) return
    const opcode = first & 0x0f
    // A message's first frame: text, or binary, which no client here sends.
    if (opcode === 0x1 || opcode === 0x2) {
      side.dataFrames++
      if (first & 0x40) side.compressedFrames++
    }
    side.buffer = side.buffer.subarray(offset)
    side.skip = length
  }
}

/** The proxy in front of the listener: every connection is spliced to it and tallied. */
function startProxy(target: number): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((client: Socket) => {
      const upstream = connect(target, '127.0.0.1')
      const tally: Tally = { label: '', toClient: direction(), toServer: direction() }
      tallies.push(tally)
      client.on('data', (chunk: Buffer) => {
        observe(tally.toServer, chunk)
        if (!tally.label) tally.label = /[?&]probe=([a-z-]+)/u.exec(tally.toServer.head)?.[1] ?? ''
      })
      upstream.on('data', (chunk: Buffer) => observe(tally.toClient, chunk))
      client.pipe(upstream)
      upstream.pipe(client)
      const end = () => {
        client.destroy()
        upstream.destroy()
      }
      client.on('error', end).on('close', end)
      upstream.on('error', end).on('close', end)
    })
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }))
  })
}

function tallyOf(label: string): Tally {
  const found = tallies.filter((entry) => entry.label === label)
  assert.equal(found.length, 1, `one socket was tallied for ${label}`)
  return found[0]!
}

// ---------------------------------------------------------------------------
// The echo that stands in for the Studio protocol, and what it heard.

const heard = new Map<string, string[]>()

function echo(stream: Duplex): void {
  const lines: string[] = []
  let pending = ''
  stream.on('data', (chunk: Buffer | string) => {
    pending += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    let newline = pending.indexOf('\n')
    while (newline !== -1) {
      const line = pending.slice(0, newline)
      pending = pending.slice(newline + 1)
      // The first message names the client, so the test can read what the listener heard from it.
      if (lines.length === 0 && line.startsWith('{"hello":'))
        heard.set((JSON.parse(line) as { hello: string }).hello, lines)
      else lines.push(line)
      stream.write(`${line}\n`)
      newline = pending.indexOf('\n')
    }
  })
  stream.on('error', () => undefined)
}

// ---------------------------------------------------------------------------
// The tunnel through the container.

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })
}

/** An HTTP answer through the tunnel: a status line means both forwards are up. */
function statusThroughTunnel(): Promise<number> {
  return new Promise((resolve) => {
    const asked = httpRequest({ host: '127.0.0.1', port: tunnelPort, path: '/', timeout: 2_000 }, (response) => {
      response.resume()
      resolve(response.statusCode ?? 0)
    })
    asked.on('error', () => resolve(0))
    asked.on('timeout', () => {
      asked.destroy()
      resolve(0)
    })
    asked.end()
  })
}

async function pair(): Promise<string> {
  const { code } = sessions.mintPairingCode()
  const body = JSON.stringify({ code })
  const answer = await new Promise<string>((resolve, reject) => {
    const asked = httpRequest(
      {
        host: '127.0.0.1',
        port: listenerPort,
        path: '/pair/exchange',
        method: 'POST',
        headers: { Origin: `http://127.0.0.1:${listenerPort}`, 'Content-Type': 'application/json' },
      },
      (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      },
    )
    asked.on('error', reject)
    asked.end(body)
  })
  return (JSON.parse(answer) as { session: { id: string } }).session.id
}

function socketPath(probe: string): string {
  return `/ws?ticket=${encodeURIComponent(sessions.mintTicket({ kind: 'session', sessionId }).ticket)}&probe=${probe}`
}

beforeAll(async () => {
  if (!DOCKER_TESTS) return
  await prepareSshdImage()
  dir = mkdtempSync(join(tmpdir(), 'se-ssh-deflate-'))
  const web = join(dir, 'web')
  mkdirSync(web, { recursive: true })
  writeFileSync(join(web, 'index.html'), '<!doctype html><head><title>app</title></head><body></body>')
  // The page that a browser without a session is shown, which gives the Chromium case its origin.
  writeFileSync(join(web, 'pair.html'), '<!doctype html><head><title>pair</title></head><body></body>')
  sessions = createWebSessionStore({
    database: testDatabaseAt(dir),
    environmentId: '05763914-5fa0-449b-96d7-15af49e0ec86',
  })
  tunnelPort = await freePort()
  listener = createWebListener({
    sessions,
    staticRoot: openWebStaticRoot(web),
    port: 0,
    // The tunnel's end, by address for Node and by name for the browser, as a
    // listener names the origins that it is published at.
    publicOrigins: [`http://127.0.0.1:${tunnelPort}`, `http://${SERVE_NAME}:${tunnelPort}`],
    mintKey: 'mint-key-for-the-test-only-0123456789',
    version: 'test',
    studio: { connect: (stream) => echo(stream) },
  })
  listenerPort = (await listener.start()).port
  sessionId = await pair()
  const proxied = await startProxy(listenerPort)
  proxy = proxied.server

  sshd = startSshd()
  tunnel = spawn(
    'ssh',
    [
      '-F',
      sshd.configFile,
      '-N',
      '-T',
      '-o',
      'BatchMode=yes',
      '-o',
      'StrictHostKeyChecking=accept-new',
      '-o',
      'ExitOnForwardFailure=yes',
      // Into the container, and from there back out to the proxy here.
      '-L',
      `127.0.0.1:${tunnelPort}:127.0.0.1:${CONTAINER_PORT}`,
      '-R',
      `127.0.0.1:${CONTAINER_PORT}:127.0.0.1:${proxied.port}`,
      'build-box',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let stderr = ''
  tunnel.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
  const deadline = Date.now() + 30_000
  while ((await statusThroughTunnel()) === 0) {
    if (tunnel.exitCode !== null || Date.now() > deadline)
      throw new Error(`The SSH tunnel through the container did not come up: ${stderr}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  // The requests that proved the tunnel are not any client's.
  tallies.length = 0
}, SSHD_IMAGE_BUILD_MS)

afterAll(async () => {
  tunnel?.kill()
  sshd?.stop()
  proxy?.close()
  await listener?.stop()
  if (dir) await removeTestFolder(dir)
})

/** Bytes of text as UTF-8, summed. */
const sizeOf = (messages: readonly string[]) => messages.reduce((sum, text) => sum + Buffer.byteLength(text), 0)

/**
 * What the listener heard and what the wire carried, checked for one client
 * that negotiated compression. `clientCompresses` is false for Node's
 * WebSocket, which inflates what it receives and sends every message as it is.
 */
function checkCompressed(label: string, messages: readonly string[], payload: number, clientCompresses: boolean): void {
  const said = heard.get(label)
  assert.ok(said, `the listener heard from ${label}`)
  assert.equal(said.length, messages.length, `the listener heard every message from ${label}`)
  for (let index = 0; index < messages.length; index++)
    if (said[index] !== messages[index]) assert.fail(`message ${index} from ${label} reached the listener changed`)
  const tally = tallyOf(label)
  assert.match(tally.toClient.head, /^HTTP\/1\.1 101 /u)
  assert.match(tally.toClient.head, /\r\nSec-WebSocket-Extensions: permessage-deflate; client_no_context_takeover\r\n/u)
  // The hello is one more message each way.
  assert.equal(tally.toClient.dataFrames, messages.length + 1)
  assert.ok(tally.toClient.compressedFrames > messages.length / 2, 'most of what the listener sent went compressed')
  // Short messages go out as they are, and so do longer ones that would not
  // shrink; both stay out of the listener's window, which the client's must match.
  const short = messages.filter((message) => Buffer.byteLength(message) < DEFLATE_MIN_MESSAGE_BYTES).length + 1
  const plain = tally.toClient.dataFrames - tally.toClient.compressedFrames
  assert.ok(plain > short, `${plain - short} messages over the threshold went out as they are`)
  assert.ok(tally.toClient.bytes < payload * 0.6, `the listener sent ${tally.toClient.bytes} bytes for ${payload}`)
  if (clientCompresses) {
    assert.ok(tally.toServer.compressedFrames > messages.length / 2, `${label} compressed what it sent`)
    assert.ok(tally.toServer.bytes < payload * 0.6, `${label} sent ${tally.toServer.bytes} bytes for ${payload}`)
  } else assert.equal(tally.toServer.compressedFrames, 0)
  console.log(
    `${label}: ${messages.length} messages, ${payload} bytes of payload each way; ` +
      `listener sent ${tally.toClient.bytes} bytes (${tally.toClient.compressedFrames} of ${tally.toClient.dataFrames} messages compressed), ` +
      `${label} sent ${tally.toServer.bytes} bytes (${tally.toServer.compressedFrames} of ${tally.toServer.dataFrames} compressed)`,
  )
}

test.skipIf(!DOCKER_TESTS)(
  "Node's WebSocket, through the container, compresses both ways and loses nothing",
  async () => {
    const messages = messagesFor(1)
    const payload = sizeOf(messages)
    const socket = new WebSocket(`ws://127.0.0.1:${tunnelPort}${socketPath('node')}`, {
      // What `tailscale serve` adds to every request that it forwards, which marks the socket as off this machine.
      headers: { 'X-Forwarded-For': '100.64.0.7' },
    } as unknown as string[])
    const received: string[] = []
    const done = new Promise<void>((resolve, reject) => {
      socket.addEventListener('message', (event) => {
        received.push(String(event.data))
        if (received.length === messages.length + 1) resolve()
      })
      socket.addEventListener('close', (event) => reject(new Error(`closed early: ${event.code} ${event.reason}`)))
    })
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve())
      socket.addEventListener('error', () => reject(new Error('the socket did not open')))
    })
    assert.match(socket.extensions, /^permessage-deflate/u)
    socket.send(JSON.stringify({ hello: 'node' }))
    for (const message of messages) socket.send(message)
    await done
    socket.close()
    for (let index = 0; index < messages.length; index++)
      if (received[index + 1] !== messages[index]) assert.fail(`message ${index} came back to Node changed`)
    checkCompressed('node', messages, payload, false)
  },
)

test.skipIf(!DOCKER_TESTS)(
  'Chromium, through the container, compresses both ways and loses nothing',
  async (context) => {
    const { chromium } = await import('playwright-core')
    const browser = await chromium
      .launch({
        headless: true,
        // The serve name resolves to the tunnel's end here, as a tailnet name resolves to its machine.
        args: [`--host-resolver-rules=MAP ${SERVE_NAME} 127.0.0.1`],
      })
      .catch((error: unknown) => {
        if (process.env.CI) throw error
        return null
      })
    if (!browser) {
      context.skip('No Chromium to launch here: npx playwright-core install chromium')
      return
    }
    try {
      const page = await browser.newPage()
      const origin = `http://${SERVE_NAME}:${tunnelPort}`
      const loaded = await page.goto(`${origin}/pair`)
      assert.equal(loaded?.status(), 200)
      const messages = messagesFor(2)
      const payload = sizeOf(messages)
      const result = await page.evaluate(
        async ({ url, messages }) => {
          const socket = new WebSocket(url)
          await new Promise<void>((resolve, reject) => {
            socket.onopen = () => resolve()
            socket.onerror = () => reject(new Error('the socket did not open'))
          })
          const received: string[] = []
          const done = new Promise<void>((resolve, reject) => {
            socket.onmessage = (event) => {
              received.push(String(event.data))
              if (received.length === messages.length + 1) resolve()
            }
            socket.onclose = (event) => reject(new Error(`closed early: ${event.code} ${event.reason}`))
          })
          socket.send(JSON.stringify({ hello: 'chromium' }))
          for (const message of messages) socket.send(message)
          await done
          socket.onclose = null
          socket.close()
          const changed = messages.findIndex((message, index) => received[index + 1] !== message)
          return { extensions: socket.extensions, changed }
        },
        { url: `ws://${SERVE_NAME}:${tunnelPort}${socketPath('chromium')}`, messages },
      )
      assert.match(result.extensions, /^permessage-deflate/u)
      assert.equal(result.changed, -1, `message ${result.changed} came back to Chromium changed`)
      checkCompressed('chromium', messages, payload, true)
    } finally {
      await browser.close()
    }
  },
)

test.skipIf(!DOCKER_TESTS)(
  'a client that offers no compression, through the container, is answered without it',
  async () => {
    const messages = messagesFor(3)
      .slice(0, 400)
      .filter((message) => message.length < 200_000)
    const socket = connect(tunnelPort, '127.0.0.1')
    await new Promise<void>((resolve, reject) => socket.once('connect', resolve).once('error', reject))
    socket.write(
      [
        `GET ${socketPath('plain')} HTTP/1.1`,
        `Host: 127.0.0.1:${tunnelPort}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13',
        'X-Forwarded-For: 100.64.0.7',
        '',
        '',
      ].join('\r\n'),
    )
    const decoder = createWebSocketFrameDecoder(16 * 1024 * 1024, 'client')
    const received: string[] = []
    let head = ''
    await new Promise<void>((resolve, reject) => {
      socket.on('data', (chunk: Buffer) => {
        let data = chunk
        if (!head.endsWith('\r\n\r\n')) {
          const text = head + chunk.toString('latin1')
          const end = text.indexOf('\r\n\r\n')
          if (end === -1) {
            head = text
            return
          }
          data = chunk.subarray(end + 4 - head.length)
          head = text.slice(0, end + 4)
          assert.match(head, /^HTTP\/1\.1 101 /u)
          socket.write(encodeMaskedTextFrame(JSON.stringify({ hello: 'plain' })))
          for (const message of messages) socket.write(encodeMaskedTextFrame(message))
        }
        const decoded = decoder.push(data)
        if (decoded.kind === 'error') return reject(new Error(decoded.reason))
        for (const frame of decoded.frames) if (frame.kind === 'text') received.push(frame.text)
        if (received.length === messages.length + 1) resolve()
      })
      socket.once('error', reject)
    })
    socket.destroy()
    assert.doesNotMatch(head.toLowerCase(), /sec-websocket-extensions/u)
    assert.deepEqual(received.slice(1), messages)
    assert.deepEqual(heard.get('plain'), messages)
    const tally = tallyOf('plain')
    assert.equal(tally.toClient.compressedFrames, 0)
    assert.equal(tally.toServer.compressedFrames, 0)
    assert.ok(tally.toClient.bytes >= sizeOf(messages))
  },
)

test.skipIf(!DOCKER_TESTS)(
  "a socket that names this machine's loopback is not compressed, though it offers",
  async () => {
    const messages = messagesFor(4).slice(0, 200)
    // No forwarding header: the listener reads the socket as a tab on this machine.
    const socket = new WebSocket(`ws://127.0.0.1:${tunnelPort}${socketPath('loopback')}`)
    const received: string[] = []
    const done = new Promise<void>((resolve) => {
      socket.addEventListener('message', (event) => {
        received.push(String(event.data))
        if (received.length === messages.length + 1) resolve()
      })
    })
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve())
      socket.addEventListener('error', () => reject(new Error('the socket did not open')))
    })
    assert.equal(socket.extensions, '')
    socket.send(JSON.stringify({ hello: 'loopback' }))
    for (const message of messages) socket.send(message)
    await done
    socket.close()
    assert.deepEqual(received.slice(1), messages)
    const tally = tallyOf('loopback')
    assert.equal(tally.toClient.compressedFrames, 0)
    assert.equal(tally.toServer.compressedFrames, 0)
  },
)
