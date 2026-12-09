import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { constants, deflateRawSync } from 'node:zlib'
import { test } from 'vitest'

import {
  DEFLATE_MIN_MESSAGE_BYTES,
  acceptPerMessageDeflate,
  createMessageDeflater,
  deflateMessage,
  type PerMessageDeflate,
} from './websocket-deflate'
import {
  createWebSocketFrameDecoder,
  encodeMaskedTextFrame,
  encodeTextFrame,
  type WebSocketFrameDecoder,
} from './websocket-frames'

// permessage-deflate (RFC 7692): what the listener answers to an offer, the
// codec against itself, and the codec against the byte sequences that the RFC
// gives in §7.2.3, so that it is checked against something other than itself.

/** What a browser's offer is answered with: the listener's side of a compressed socket. */
const SERVER: PerMessageDeflate = { sendNoContextTakeover: false, sendWindowBits: 15, receiveNoContextTakeover: true }
/** The same socket from the client's side: the server keeps its window, and the client starts each message afresh. */
const CLIENT: PerMessageDeflate = { sendNoContextTakeover: true, sendWindowBits: 15, receiveNoContextTakeover: false }

const MASK = Buffer.from([0x37, 0xfa, 0x21, 0x3d])

/** One frame with its first byte given whole (FIN, RSV and opcode), masked as a client sends it or not. */
function frame(first: number, payload: Buffer, masked: boolean): Buffer {
  const head: number[] = [first]
  const maskBit = masked ? 0x80 : 0
  if (payload.length < 126) head.push(maskBit | payload.length)
  else if (payload.length < 65536) head.push(maskBit | 126, payload.length >> 8, payload.length & 0xff)
  else {
    const length = Buffer.alloc(8)
    length.writeBigUInt64BE(BigInt(payload.length))
    head.push(maskBit | 127, ...length)
  }
  if (!masked) return Buffer.concat([Buffer.from(head), payload])
  const out = Buffer.from(payload)
  for (let index = 0; index < out.length; index += 1) out[index] ^= MASK[index % 4]
  return Buffer.concat([Buffer.from(head), MASK, out])
}

const hex = (value: string) => Buffer.from(value.replace(/\s+/gu, ''), 'hex')

function texts(decoder: WebSocketFrameDecoder, bytes: Buffer): string[] {
  const result = decoder.push(bytes)
  assert.equal(result.kind, 'frames', result.kind === 'error' ? result.reason : '')
  return result.kind === 'frames' ? result.frames.map((got) => (got.kind === 'text' ? got.text : `<${got.kind}>`)) : []
}

function errorCode(decoder: WebSocketFrameDecoder, bytes: Buffer): number {
  const result = decoder.push(bytes)
  assert.equal(result.kind, 'error')
  return result.kind === 'error' ? result.code : 0
}

// ── Negotiation ──────────────────────────────────────────────────────────────

test('a browser’s offer is answered with compression, and the client is asked to start each message afresh', () => {
  const browser = acceptPerMessageDeflate('permessage-deflate; client_max_window_bits')
  assert.deepEqual(browser, { header: 'permessage-deflate; client_no_context_takeover', deflate: SERVER })
  // A bare offer, as an Android phone's WebSocket sends it, is answered the same way.
  assert.deepEqual(acceptPerMessageDeflate('permessage-deflate'), browser)
  assert.deepEqual(acceptPerMessageDeflate('Permessage-Deflate ; Client_Max_Window_Bits=15'), browser)
})

test('the parameters of an offer are honoured in the answer', () => {
  assert.deepEqual(
    acceptPerMessageDeflate('permessage-deflate; server_no_context_takeover; server_max_window_bits=10'),
    {
      header: 'permessage-deflate; client_no_context_takeover; server_no_context_takeover; server_max_window_bits=10',
      deflate: { sendNoContextTakeover: true, sendWindowBits: 10, receiveNoContextTakeover: true },
    },
  )
  // A quoted value, and a client that already starts each message afresh.
  assert.deepEqual(
    acceptPerMessageDeflate('permessage-deflate; client_no_context_takeover; server_max_window_bits="12"'),
    {
      header: 'permessage-deflate; client_no_context_takeover; server_max_window_bits=12',
      deflate: { sendNoContextTakeover: false, sendWindowBits: 12, receiveNoContextTakeover: true },
    },
  )
})

test('an offer this side cannot honour is declined, and the next offer is tried', () => {
  // zlib's raw deflate cannot make a window of 8 bits.
  assert.equal(acceptPerMessageDeflate('permessage-deflate; server_max_window_bits=8'), null)
  assert.equal(
    acceptPerMessageDeflate('x-webkit-deflate-frame, permessage-deflate; server_max_window_bits=8, permessage-deflate')
      ?.header,
    'permessage-deflate; client_no_context_takeover',
  )
  assert.equal(
    acceptPerMessageDeflate(['x-other', 'permessage-deflate'])?.header,
    'permessage-deflate; client_no_context_takeover',
  )
  for (const declined of [
    'permessage-deflate; unknown_parameter',
    'permessage-deflate; server_no_context_takeover; server_no_context_takeover',
    'permessage-deflate; server_no_context_takeover=1',
    'permessage-deflate; server_max_window_bits',
    'permessage-deflate; server_max_window_bits=16',
    'permessage-deflate; server_max_window_bits=010',
    'permessage-deflate; client_max_window_bits=7',
    'x-webkit-deflate-frame',
    '',
  ])
    assert.equal(acceptPerMessageDeflate(declined), null, declined)
  // A client that offers nothing goes on uncompressed.
  assert.equal(acceptPerMessageDeflate(undefined), null)
})

test('a connection that did not negotiate compression refuses a compressed frame', () => {
  const compressed = frame(0xc1, hex('f2 48 cd c9 c9 07 00'), true)
  assert.equal(errorCode(createWebSocketFrameDecoder(), compressed), 1002)
  // RSV2 and RSV3 are no extension's here, negotiated or not.
  assert.equal(
    errorCode(createWebSocketFrameDecoder(undefined, 'server', 0, SERVER), frame(0xa1, hex('00'), true)),
    1002,
  )
  assert.equal(
    errorCode(createWebSocketFrameDecoder(undefined, 'server', 0, SERVER), frame(0x91, hex('00'), true)),
    1002,
  )
})

// ── RFC 7692 §7.2.3 ─────────────────────────────────────────────────────────

test('the compressed messages of RFC 7692 §7.2.3 read as the RFC says', () => {
  const client = () => createWebSocketFrameDecoder(undefined, 'client', 0, CLIENT)
  // §7.2.3.1: "Hello" in one compressed frame, and in two fragments.
  assert.deepEqual(texts(client(), hex('c1 07 f2 48 cd c9 c9 07 00')), ['Hello'])
  assert.deepEqual(texts(client(), hex('41 03 f2 48 cd 80 04 c9 c9 07 00')), ['Hello'])
  // §7.2.3.2: the second "Hello" refers back into the first, through the shared window.
  assert.deepEqual(texts(client(), hex('c1 07 f2 48 cd c9 c9 07 00 c1 05 f2 00 11 00 00')), ['Hello', 'Hello'])
  // §7.2.3.3: a block with no compression.
  assert.deepEqual(texts(client(), hex('c1 0b 00 05 00 fa ff 48 65 6c 6c 6f 00')), ['Hello'])
  // §7.2.3.4: a final block (BFINAL set).
  assert.deepEqual(texts(client(), hex('c1 08 f3 48 cd c9 c9 07 00 00')), ['Hello'])
  // §7.2.3.5: two deflate blocks in one message.
  assert.deepEqual(texts(client(), hex('c1 0d f2 48 05 00 00 00 ff ff ca c9 c9 07 00')), ['Hello'])
  // The listener reads the same frames from a client, masked.
  const server = createWebSocketFrameDecoder(undefined, 'server', 0, SERVER)
  assert.deepEqual(
    texts(
      server,
      Buffer.concat([frame(0xc1, hex('f2 48 cd c9 c9 07 00'), true), frame(0xc1, hex('f2 48 cd c9 c9 07 00'), true)]),
    ),
    ['Hello', 'Hello'],
  )
})

test('a message is compressed into RFC 7692’s own bytes, after a shared window as well', () => {
  const hello = Buffer.from('Hello')
  assert.deepEqual(deflateMessage(hello, 15, Buffer.alloc(0)), hex('f2 48 cd c9 c9 07 00'))
  // §7.2.3.2: with the first "Hello" shared, the second is a reference back into it.
  assert.deepEqual(deflateMessage(hello, 15, hello), hex('f2 00 11 00 00'))
  // "Hello" is shorter than either, so the deflater sends it as it is.
  assert.deepEqual(encodeTextFrame('Hello', createMessageDeflater(SERVER, 0)), encodeTextFrame('Hello'))
})

// ── Round trips ─────────────────────────────────────────────────────────────

/** A message the size of `bytes` that reads like the JSON a socket carries. */
const json = (bytes: number, salt: number) =>
  JSON.stringify({ t: 'frame', sub: `s${salt}`, text: `word${salt} and more `.repeat(bytes) }).slice(0, bytes)

test('messages small and large go from the listener to a client and back, in order', () => {
  const toClient = createMessageDeflater(SERVER)
  const toServer = createMessageDeflater(CLIENT)
  const client = createWebSocketFrameDecoder(16 * 1024 * 1024, 'client', 0, CLIENT)
  const server = createWebSocketFrameDecoder(16 * 1024 * 1024, 'server', 0, SERVER)
  const messages = [
    json(10, 1),
    json(300, 2),
    json(4_000, 3),
    json(300, 4),
    json(3_000_000, 5),
    json(500, 6),
    'é'.repeat(400),
  ]
  const down = Buffer.concat(messages.map((message) => encodeTextFrame(message, toClient)))
  // Fed a few bytes at a time, as a network hands them over.
  const read: string[] = []
  for (let offset = 0; offset < down.length; offset += 7_919)
    read.push(...texts(client, down.subarray(offset, offset + 7_919)))
  assert.deepEqual(read, messages)
  // The large message crossed in a small fraction of its size.
  assert.ok(down.length < 200_000, `${down.length} bytes on the wire`)
  const up = Buffer.concat(messages.map((message) => encodeMaskedTextFrame(message, toServer)))
  assert.deepEqual(texts(server, up), messages)
})

test('a compressed message in fragments reads whole, with a ping between them', () => {
  const message = json(5_000, 7)
  const compressed = createMessageDeflater(SERVER).compress(Buffer.from(message))
  assert.ok(compressed)
  const third = Math.ceil(compressed.length / 3)
  const wire = Buffer.concat([
    // RSV1 on the first fragment only.
    frame(0x41, compressed.subarray(0, third), true),
    frame(0x89, Buffer.alloc(0), true),
    frame(0x00, compressed.subarray(third, 2 * third), true),
    frame(0x80, compressed.subarray(2 * third), true),
    frame(0x81, Buffer.from('{"next":1}'), true),
  ])
  assert.deepEqual(texts(createWebSocketFrameDecoder(undefined, 'server', 0, SERVER), wire), [
    '<ping>',
    message,
    '{"next":1}',
  ])
})

test('RSV1 on a continuation or a control frame, or data that is not deflate, closes the connection', () => {
  const decoder = () => createWebSocketFrameDecoder(undefined, 'server', 0, SERVER)
  assert.equal(
    errorCode(decoder(), Buffer.concat([frame(0x41, hex('f2 48 cd'), true), frame(0xc0, hex('c9 c9 07 00'), true)])),
    1002,
  )
  assert.equal(errorCode(decoder(), frame(0xc9, Buffer.alloc(0), true)), 1002)
  assert.equal(errorCode(decoder(), frame(0xc8, hex('03 e8'), true)), 1002)
  assert.equal(errorCode(decoder(), frame(0xc1, hex('ff ff ff ff'), true)), 1007)
})

test('a message under the threshold, or one that would not shrink, goes out uncompressed', () => {
  const deflater = createMessageDeflater(SERVER)
  const short = 'a'.repeat(DEFLATE_MIN_MESSAGE_BYTES - 1)
  assert.deepEqual(encodeTextFrame(short, deflater), encodeTextFrame(short))
  // At the threshold, a message that compresses is compressed.
  const long = 'a'.repeat(DEFLATE_MIN_MESSAGE_BYTES)
  const sent = encodeTextFrame(long, deflater)
  assert.equal(sent[0], 0xc1)
  assert.ok(sent.length < 20)
  // Random bytes grow when deflated, so they are sent as they are, and stay
  // out of the shared window: the client reads what follows them.
  const after = createMessageDeflater(SERVER)
  const client = createWebSocketFrameDecoder(undefined, 'client', 0, CLIENT)
  const first = after.compress(Buffer.from(long))
  assert.ok(first)
  assert.equal(after.compress(randomBytes(600)), null)
  const second = after.compress(Buffer.from(long))
  assert.ok(second)
  assert.deepEqual(texts(client, Buffer.concat([frame(0xc1, first, false), frame(0xc1, second, false)])), [long, long])
})

test('a small frame that inflates past the size cap closes with 1009, and inflating stops at the cap', () => {
  const limit = 64 * 1024
  const bomb = deflateRawSync(Buffer.alloc(50 * 1024 * 1024, 0x61), { finishFlush: constants.Z_SYNC_FLUSH })
  const payload = bomb.subarray(0, bomb.length - 4)
  assert.ok(payload.length < limit, `${payload.length} compressed bytes`)
  const before = process.memoryUsage().arrayBuffers
  assert.equal(errorCode(createWebSocketFrameDecoder(limit, 'server', 0, SERVER), frame(0xc1, payload, true)), 1009)
  assert.ok(process.memoryUsage().arrayBuffers - before < 10 * 1024 * 1024, 'the message was not inflated whole')
  // The same holds in fragments, and with a skip ceiling, which a compressed message does not use.
  const half = Math.ceil(payload.length / 2)
  assert.equal(
    errorCode(
      createWebSocketFrameDecoder(limit, 'server', 4 * limit, SERVER),
      Buffer.concat([frame(0x41, payload.subarray(0, half), true), frame(0x80, payload.subarray(half), true)]),
    ),
    1009,
  )
  // A message that inflates to exactly the cap is read.
  const atCap = 'b'.repeat(limit)
  assert.deepEqual(
    texts(
      createWebSocketFrameDecoder(limit, 'server', 0, SERVER),
      encodeMaskedTextFrame(atCap, createMessageDeflater(CLIENT)),
    ),
    [atCap],
  )
  // Compressed bytes over the cap close as well, however little they say.
  const incompressible = randomBytes(limit + 10)
  assert.equal(
    errorCode(createWebSocketFrameDecoder(limit, 'server', 4 * limit, SERVER), frame(0xc1, incompressible, true)),
    1009,
  )
})
