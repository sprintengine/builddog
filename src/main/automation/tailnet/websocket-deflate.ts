import { constants, deflateRawSync, inflateRawSync } from 'zlib'

// The permessage-deflate extension (RFC 7692) for the hand-written WebSocket
// codec in websocket-frames.ts: what a listener answers to a client's offer,
// and how one message is compressed and inflated.
//
// Every call here is synchronous, so a message is compressed while it is
// being sent and the frames reach the socket in the order of the sends. No
// zlib stream is kept open between messages. A sender that keeps its window
// across messages ("context takeover") keeps only the last bytes that it
// compressed, and hands them to the next message's compressor as a preset
// dictionary. A peer that inflates with a sliding window holds those same
// bytes at the end of its window, so the two read the same back-references,
// and RFC 7692's own example of a shared window comes out byte for byte. What
// a socket holds between messages is therefore those bytes of plain text and
// nothing else: the compressor's own state, about 256 KiB, lives only for the
// length of one call.

/** The extension's name in `Sec-WebSocket-Extensions`. */
const PERMESSAGE_DEFLATE = 'permessage-deflate'

/**
 * The empty stored block that a sync flush ends with. A sender removes it from
 * each message, and a receiver puts it back before it inflates (RFC 7692 §7.2.1, §7.2.2).
 */
const SYNC_FLUSH_TAIL = Buffer.from([0x00, 0x00, 0xff, 0xff])

/**
 * Messages shorter than this go out uncompressed. A short message saves a
 * handful of bytes at most, and each compression costs the setup of a zlib
 * state. A streamed answer's deltas are a little over this, and they gain the
 * most from the shared window, so the threshold sits just below them.
 */
export const DEFLATE_MIN_MESSAGE_BYTES = 256

/** The window that this side compresses with, in bits, unless the client asks for a smaller one. */
const DEFLATE_WINDOW_BITS = 15

/**
 * How much of what a socket sent is kept for the next message to refer back
 * to: this is the memory that each socket holds. Without it, each streamed
 * delta is compressed alone, and a streamed turn shrinks only from about
 * 29,600 bytes to 18,500. With 8 KiB it comes to about 2,500, which is what a
 * full 32 KiB window gives too, at a quarter of the memory and of the time
 * that loading the dictionary takes before each message.
 */
const SHARED_WINDOW_BYTES = 8 * 1024

/**
 * The compression level. Level 1 compresses a megabyte of chat history in a
 * few milliseconds on the event loop, where the default level takes several
 * times as long for a few percent more.
 */
const DEFLATE_LEVEL = 1

/** Inflating takes the largest window, so a peer may compress with any window that it likes. */
const INFLATE_WINDOW_BITS = 15

/** What a negotiated extension means for one side of the connection. */
export type PerMessageDeflate = {
  /** Each message that this side sends starts with an empty window, because the peer asked for that. */
  sendNoContextTakeover: boolean
  /** The largest window that this side may compress with, in bits (9 to 15). */
  sendWindowBits: number
  /** Each message that the peer sends starts with an empty window, as this side asked. */
  receiveNoContextTakeover: boolean
}

type Offer = Map<string, string | true>

/**
 * Split a `Sec-WebSocket-Extensions` header into its offers (RFC 6455 §9.1).
 * A parameter's value may be quoted. An offer that names a parameter twice is
 * dropped, as RFC 7692 §7 asks of the server.
 */
function parseOffers(header: string | readonly string[]): Array<{ name: string; params: Offer | null }> {
  const lines = typeof header === 'string' ? [header] : header
  const offers: Array<{ name: string; params: Offer | null }> = []
  for (const line of lines) {
    for (const entry of line.split(',')) {
      const [rawName, ...rawParams] = entry.split(';')
      const name = rawName.trim().toLowerCase()
      if (!name) continue
      let params: Offer | null = new Map()
      for (const raw of rawParams) {
        const equals = raw.indexOf('=')
        const key = (equals === -1 ? raw : raw.slice(0, equals)).trim().toLowerCase()
        let value: string | true = equals === -1 ? true : raw.slice(equals + 1).trim()
        if (typeof value === 'string' && value.length >= 2 && value.startsWith('"') && value.endsWith('"'))
          value = value.slice(1, -1)
        if (!key || params.has(key)) {
          params = null
          break
        }
        params.set(key, value)
      }
      offers.push({ name, params })
    }
  }
  return offers
}

/** A window size in bits as RFC 7692 §7.1.2 writes it: a number from 8 to 15, no leading zero. */
function windowBitsOf(value: string | true): number | null {
  return typeof value === 'string' && /^(8|9|1[0-5])$/u.test(value) ? Number(value) : null
}

/**
 * The listener's answer to a client's `Sec-WebSocket-Extensions`: the
 * header to send back and what it agreed to, or null to go on uncompressed.
 *
 * The first offer of permessage-deflate that this side can honour is taken.
 * An offer with a parameter that RFC 7692 does not define, with a value that
 * it does not allow, or that asks for a window of 8 bits, which zlib's raw
 * deflate cannot make, is declined, and the next offer is tried.
 *
 * The answer always says `client_no_context_takeover`, which a client must
 * accept (§7.1.1.2): each message that a client sends is then inflated on its
 * own, and the listener keeps no window for what it receives. A client's
 * messages are short requests, so the shared window would save little there.
 * `client_max_window_bits` is left out of the answer, because a window of 15
 * bits inflates whatever window the client uses. A browser offers
 * `permessage-deflate; client_max_window_bits`, and Node's own WebSocket
 * offers the same, so both are answered with compression.
 */
export function acceptPerMessageDeflate(
  header: string | readonly string[] | undefined,
): { header: string; deflate: PerMessageDeflate } | null {
  if (header === undefined) return null
  for (const offer of parseOffers(header)) {
    if (offer.name !== PERMESSAGE_DEFLATE || !offer.params) continue
    let serverNoContextTakeover = false
    let serverMaxWindowBits: number | null = null
    let usable = true
    for (const [key, value] of offer.params) {
      if (key === 'server_no_context_takeover' || key === 'client_no_context_takeover') {
        if (value !== true) usable = false
        else if (key === 'server_no_context_takeover') serverNoContextTakeover = true
      } else if (key === 'server_max_window_bits') {
        serverMaxWindowBits = windowBitsOf(value)
        if (serverMaxWindowBits === null || serverMaxWindowBits < 9) usable = false
      } else if (key === 'client_max_window_bits') {
        if (value !== true && windowBitsOf(value) === null) usable = false
      } else usable = false
      if (!usable) break
    }
    if (!usable) continue
    const sendWindowBits = Math.min(serverMaxWindowBits ?? DEFLATE_WINDOW_BITS, DEFLATE_WINDOW_BITS)
    const answer = [PERMESSAGE_DEFLATE, 'client_no_context_takeover']
    if (serverNoContextTakeover) answer.push('server_no_context_takeover')
    if (serverMaxWindowBits !== null) answer.push(`server_max_window_bits=${sendWindowBits}`)
    return {
      header: answer.join('; '),
      deflate: { sendNoContextTakeover: serverNoContextTakeover, sendWindowBits, receiveNoContextTakeover: true },
    }
  }
  return null
}

/** The last `size` bytes of `kept` followed by `added`, in a buffer of its own. */
function lastBytes(kept: Buffer, added: Buffer, size: number): Buffer {
  if (added.length >= size) return Buffer.from(added.subarray(added.length - size))
  const keep = Math.min(kept.length, size - added.length)
  return Buffer.concat([kept.subarray(kept.length - keep), added])
}

/**
 * One message compressed as RFC 7692 §7.2.1 has it, without the sync flush's
 * tail, by a compressor that has just sent `shared`: the bytes that the
 * peer's window ends with. Null when zlib's output does not end in the tail.
 */
export function deflateMessage(payload: Buffer, windowBits: number, shared: Buffer): Buffer | null {
  const out = deflateRawSync(payload, {
    level: DEFLATE_LEVEL,
    windowBits,
    finishFlush: constants.Z_SYNC_FLUSH,
    ...(shared.length > 0 ? { dictionary: shared } : {}),
  })
  const end = out.length - SYNC_FLUSH_TAIL.length
  return end >= 0 && out.subarray(end).equals(SYNC_FLUSH_TAIL) ? out.subarray(0, end) : null
}

export type MessageDeflater = {
  /**
   * One message's payload compressed, without the sync flush's tail, to be
   * sent with RSV1 set. Null sends the message as it is: it is too short, or
   * compressing did not make it shorter.
   */
  compress(payload: Buffer): Buffer | null
}

export function createMessageDeflater(
  deflate: PerMessageDeflate,
  minMessageBytes: number = DEFLATE_MIN_MESSAGE_BYTES,
): MessageDeflater {
  const windowBytes = Math.min(1 << deflate.sendWindowBits, SHARED_WINDOW_BYTES)
  // The plain text of the messages sent compressed, as much as is shared.
  let window: Buffer = Buffer.alloc(0)
  return {
    compress(payload) {
      if (payload.length < minMessageBytes) return null
      const body = deflateMessage(payload, deflate.sendWindowBits, window)
      // A message that would grow goes out as it is, and stays out of the
      // window, because the peer's window holds only what it inflated.
      if (!body || body.length >= payload.length) return null
      if (!deflate.sendNoContextTakeover) window = lastBytes(window, payload, windowBytes)
      return body
    },
  }
}

export type MessageInflater = {
  /**
   * One compressed message's payload inflated: the bytes, or why it could not
   * be. `too_big` is a message that inflates past the size cap, which is
   * stopped there and never inflated whole. `invalid` is data that is not
   * deflate.
   */
  inflate(payload: Buffer): Buffer | 'too_big' | 'invalid'
}

export function createMessageInflater(deflate: PerMessageDeflate, maxMessageBytes: number): MessageInflater {
  const windowBytes = 1 << INFLATE_WINDOW_BITS
  // What the peer's messages inflated to, as much as a window holds, when the peer keeps its window.
  let window: Buffer = Buffer.alloc(0)
  return {
    inflate(payload) {
      try {
        const data = inflateRawSync(Buffer.concat([payload, SYNC_FLUSH_TAIL]), {
          windowBits: INFLATE_WINDOW_BITS,
          finishFlush: constants.Z_SYNC_FLUSH,
          maxOutputLength: Math.max(1, maxMessageBytes),
          ...(window.length > 0 ? { dictionary: window } : {}),
        })
        if (!deflate.receiveNoContextTakeover) window = lastBytes(window, data, windowBytes)
        return data
      } catch (error) {
        return (error as { code?: unknown } | null)?.code === 'ERR_BUFFER_TOO_LARGE' ? 'too_big' : 'invalid'
      }
    },
  }
}
