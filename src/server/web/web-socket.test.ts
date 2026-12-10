import { createServer, type Server } from 'node:http'
import { connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, expect, test } from 'vitest'

import { acceptWebSocket, webSocketKeyOf, type WebSocketPeer } from './web-socket'

// The listener's socket against Node's own WebSocket, which is what a desktop
// dials another machine with, and which offers permessage-deflate as a
// browser does. It is a second implementation of RFC 7692, so this checks the
// codec's compression against something other than itself.

let server: Server | null = null

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
  server = null
})

type Accepted = { peer: WebSocketPeer; written: () => number; received: string[] }

/** A listener that accepts every upgrade, answering the client's offer only when `compress` is set. */
async function listen(compress: boolean): Promise<{ port: number; accepted: Promise<Accepted> }> {
  let resolveAccepted: (accepted: Accepted) => void = () => undefined
  const accepted = new Promise<Accepted>((resolve) => (resolveAccepted = resolve))
  server = createServer()
  server.on('upgrade', (request, socket: Duplex, head: Buffer) => {
    const key = webSocketKeyOf(request)
    if (!key.ok) throw new Error(key.code)
    // Count what the listener writes once the handshake is out.
    let bytes = 0
    let handshake = true
    const write = socket.write.bind(socket) as (chunk: Buffer | string) => boolean
    socket.write = ((chunk: Buffer | string) => {
      if (handshake) handshake = false
      else bytes += Buffer.byteLength(chunk)
      return write(chunk)
    }) as typeof socket.write
    const peer = acceptWebSocket(socket, key.key, head, {
      ...(compress ? { extensionOffer: request.headers['sec-websocket-extensions'] } : {}),
    })
    const received: string[] = []
    peer.onText((text) => received.push(text))
    resolveAccepted({ peer, written: () => bytes, received })
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  return { port: (server!.address() as AddressInfo).port, accepted }
}

/** Node's WebSocket, open, with every message it reads. */
async function dial(port: number): Promise<{ socket: WebSocket; messages: string[] }> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`)
  const messages: string[] = []
  socket.onmessage = (event) => messages.push(String(event.data))
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve()
    socket.onerror = () => reject(new Error('the socket did not open'))
  })
  return { socket, messages }
}

async function until(done: () => boolean): Promise<void> {
  for (let turns = 0; !done(); turns++) {
    if (turns > 500) throw new Error('waited too long')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const chatLike = (count: number) =>
  JSON.stringify({
    t: 'frame',
    sub: 's1',
    frame: {
      type: 'snapshot',
      events: Array.from({ length: count }, (_, index) => ({
        type: 'tool_output',
        seq: index,
        output: `line ${index} ok`,
      })),
    },
  })

test('Node’s WebSocket negotiates compression with the listener and reads every message, in order', async () => {
  const { port, accepted } = await listen(true)
  const { socket, messages } = await dial(port)
  expect(socket.extensions).toBe('permessage-deflate; client_no_context_takeover')
  const { peer, written, received } = await accepted
  const sent = [
    'short',
    chatLike(5),
    chatLike(20_000),
    ...Array.from({ length: 50 }, (_, index) =>
      JSON.stringify({ t: 'frame', sub: 's1', delta: `word${index} and more `.repeat(12) }),
    ),
    'é'.repeat(1_000),
  ]
  for (const message of sent) peer.send(message)
  await until(() => messages.length === sent.length)
  expect(messages).toEqual(sent)
  const plain = sent.reduce((total, message) => total + Buffer.byteLength(message), 0)
  expect(written()).toBeLessThan(plain / 10)
  // What the client sends reaches the listener, compressed or not.
  socket.send(chatLike(3_000))
  socket.send('{"next":1}')
  await until(() => received.length === 2)
  expect(received).toEqual([chatLike(3_000), '{"next":1}'])
  socket.close()
})

test('a listener that does not offer compression is read by Node’s WebSocket as before', async () => {
  const { port, accepted } = await listen(false)
  const { socket, messages } = await dial(port)
  expect(socket.extensions).toBe('')
  const { peer, written } = await accepted
  const large = chatLike(2_000)
  peer.send(large)
  await until(() => messages.length === 1)
  expect(messages).toEqual([large])
  expect(written()).toBeGreaterThan(Buffer.byteLength(large))
  socket.close()
})

test('a client that offers nothing is answered without the extension, and its frames are not compressed', async () => {
  const { port, accepted } = await listen(true)
  const raw = connect(port, '127.0.0.1')
  const chunks: Buffer[] = []
  raw.on('data', (chunk: Buffer) => chunks.push(chunk))
  await new Promise<void>((resolve) => raw.once('connect', () => resolve()))
  raw.write(
    [
      'GET / HTTP/1.1',
      `Host: 127.0.0.1:${port}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      '',
      '',
    ].join('\r\n'),
  )
  const { peer } = await accepted
  const large = chatLike(2_000)
  peer.send(large)
  const ending = Buffer.from('\r\n\r\n')
  await until(() => {
    const all = Buffer.concat(chunks)
    const end = all.indexOf(ending)
    return end !== -1 && all.length >= end + ending.length + 10 + Buffer.byteLength(large)
  })
  const all = Buffer.concat(chunks)
  const end = all.indexOf(ending) + ending.length
  const handshake = all.subarray(0, end).toString('latin1')
  expect(handshake).toMatch(/^HTTP\/1\.1 101 /u)
  expect(handshake.toLowerCase()).not.toContain('sec-websocket-extensions')
  // A text frame with FIN set and no reserved bits: 0x81.
  expect(all[end]).toBe(0x81)
  raw.destroy()
})
