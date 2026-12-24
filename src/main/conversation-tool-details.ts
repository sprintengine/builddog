import { basename, dirname } from 'node:path'

import { chatLogKey } from '../server/db/chat-logs'
import type { StudioDatabase } from '../server/db/database'
import type {
  ConversationEvent,
  ConversationToolDetail,
  ConversationToolDetailResult,
  ConversationJsonValue,
  ConversationToolStatus,
} from '../shared/conversation-runtime'
import { inferConversationToolKind } from '../shared/conversation/toolKind'
import { normalizeApiKeySource } from '../shared/conversation/apiKeySource'
import { copy as appCopy } from '../shared/copy'

/** The most a tool's detail keeps (its streamed output too). */
const MAX_DETAIL_BYTES = 5 * 1024 * 1024
const HEAD_BYTES = 1024 * 1024
// What a clipped streamed output keeps from its end, beside the head.
const TAIL_BYTES = MAX_DETAIL_BYTES - HEAD_BYTES - 1024
/** Characters of output an event carries as its row preview. */
export const TOOL_PREVIEW_CHARS = 4000

/**
 * A detail's name in the database, from the path builds before it kept the
 * detail at (`<store>/conversations/<chat>/<agent>.tools/<tool use>.json`):
 * its log's name (`chatLogKey`) and the tool use's.
 */
function detailKey(path: string): { detail: string; log: string } {
  const log = chatLogKey(dirname(path).replace(/\.tools$/u, '.jsonl'))
  return { detail: `${log}/${basename(path).replace(/\.json$/u, '')}`, log }
}

/**
 * The same key-based redaction applies to transcript envelopes and tool details.
 * `apiKeySource` names where a credential came from, never the credential.
 * Redacted, it read back from disk as a source the chat did not know, and the
 * API-key warning showed on every session reloaded from its transcript.
 */
export function redactConversationValue<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, entry) => {
      // A count of tokens is a number and never a credential: usage and the
      // compaction row's before/after sizes all end in `Tokens`.
      if (/tokens$/i.test(key) && typeof entry === 'number') return entry
      if (key === 'apiKeySource') return normalizeApiKeySource(entry) ?? '[redacted]'
      return /secret|token|api[-_]?key|authorization/i.test(key) ? '[redacted]' : entry
    }),
  ) as T
}

/**
 * A tool's details in the data folder's database: its JSON detail
 * (`tool_details`) and the output it streamed (`tool_outputs`, in parts), read
 * by Studio when a tool row is expanded.
 */
export class ToolDetailStore {
  constructor(private readonly database?: StudioDatabase) {}

  /** A tool's detail, with the output that streamed in joined to it. */
  async read(path: string): Promise<ConversationToolDetailResult> {
    const database = this.database
    if (!database)
      return { ok: false, code: 'not_found', message: appCopy.main.conversationToolDetails.toolDetailIsUnavailable }
    try {
      const key = detailKey(path)
      const row = await database.get<{ body: string }>('SELECT body FROM tool_details WHERE detail_key = ?', [
        key.detail,
      ])
      if (!row)
        return { ok: false, code: 'not_found', message: appCopy.main.conversationToolDetails.toolDetailIsUnavailable }
      const detail = JSON.parse(row.body) as ConversationToolDetail
      if (detail.output === '') {
        const streamed = await this.outputBytes(key.detail, MAX_DETAIL_BYTES + 1024)
        if (streamed) detail.output = streamed.toString('utf8')
      }
      return { ok: true, detail }
    } catch {
      return { ok: false, code: 'unavailable', message: appCopy.main.conversationToolDetails.toolDetailIsUnavailable }
    }
  }

  /** Keep a tool's detail, redacted and clipped to the budget a detail keeps. */
  async write(path: string, value: ConversationToolDetail): Promise<void> {
    if (!this.database) return
    const key = detailKey(path)
    await this.database.run(
      `INSERT INTO tool_details (detail_key, log_key, body) VALUES (?, ?, ?)
       ON CONFLICT (detail_key) DO UPDATE SET body = excluded.body`,
      [key.detail, key.log, clippedDetail(value)],
    )
  }

  /** A stream of the output a running tool appends. */
  stream(path: string): ToolOutputStream {
    return new ToolOutputStream(this, path)
  }

  /** Forget a tool's streamed output: its final output carries everything. */
  async removeOutput(path: string): Promise<void> {
    await this.database?.run('DELETE FROM tool_outputs WHERE detail_key = ?', [detailKey(path).detail])
  }

  /** Keep a tool's detail under another chat's name (a fork's copy), its streamed output included. */
  async copy(from: string, to: string): Promise<void> {
    if (!this.database) return
    const source = detailKey(from)
    const target = detailKey(to)
    await this.database.batch([
      {
        sql: `INSERT OR REPLACE INTO tool_details (detail_key, log_key, body)
              SELECT ?, ?, body FROM tool_details WHERE detail_key = ?`,
        params: [target.detail, target.log, source.detail],
      },
      { sql: 'DELETE FROM tool_outputs WHERE detail_key = ?', params: [target.detail] },
      {
        sql: `INSERT INTO tool_outputs (detail_key, part, log_key, bytes)
              SELECT ?, part, ?, bytes FROM tool_outputs WHERE detail_key = ?`,
        params: [target.detail, target.log, source.detail],
      },
    ])
  }

  /**
   * @internal A stream's next part, after every part already kept: a tool
   * streaming again after a restart goes on from its output so far.
   */
  async appendOutput(path: string, bytes: Buffer): Promise<void> {
    const key = detailKey(path)
    await this.database?.run(
      `INSERT INTO tool_outputs (detail_key, part, log_key, bytes)
       VALUES (?, (SELECT COALESCE(MAX(part) + 1, 0) FROM tool_outputs WHERE detail_key = ?), ?, ?)`,
      [key.detail, key.detail, key.log, bytes],
    )
  }

  /** @internal Replace a stream's parts with one (its clipped head and tail). */
  async replaceOutput(path: string, bytes: Buffer): Promise<void> {
    const key = detailKey(path)
    await this.database?.batch([
      { sql: 'DELETE FROM tool_outputs WHERE detail_key = ?', params: [key.detail] },
      {
        sql: 'INSERT INTO tool_outputs (detail_key, part, log_key, bytes) VALUES (?, 0, ?, ?)',
        params: [key.detail, key.log, bytes],
      },
    ])
  }

  /** @internal The first `limit` bytes of a stream's output, or null when it streamed none. */
  outputHead(path: string, limit: number): Promise<Buffer | null> {
    return this.outputBytes(detailKey(path).detail, limit)
  }

  private async outputBytes(detail: string, limit: number): Promise<Buffer | null> {
    const rows = await this.database!.all<{ bytes: Uint8Array }>(
      'SELECT bytes FROM tool_outputs WHERE detail_key = ? ORDER BY part',
      [detail],
    )
    if (rows.length === 0) return null
    const parts: Buffer[] = []
    let size = 0
    for (const row of rows) {
      if (size >= limit) break
      const bytes = Buffer.from(row.bytes)
      parts.push(bytes)
      size += bytes.length
    }
    return Buffer.concat(parts).subarray(0, limit)
  }
}

/** A detail as it is kept: redacted, and clipped to the budget with its JSON still valid. */
function clippedDetail(value: ConversationToolDetail): string {
  const detail = redactConversationValue(value)
  let serialized = JSON.stringify(detail)
  if (Buffer.byteLength(serialized) > MAX_DETAIL_BYTES) {
    detail.clipped = true
    // Keep JSON valid: clip the largest field, including escaped-string overhead,
    // and preserve both the beginning and the most recent output.
    let budget = MAX_DETAIL_BYTES - 1024
    while (Buffer.byteLength(serialized) > MAX_DETAIL_BYTES) {
      const field =
        Buffer.byteLength(JSON.stringify(detail.output)) >= Buffer.byteLength(JSON.stringify(detail.input))
          ? 'output'
          : 'input'
      detail[field] = clipValue(detail[field], budget)
      serialized = JSON.stringify(detail)
      budget = Math.floor(budget * 0.8)
    }
  }
  return serialized
}

function clipValue(value: ConversationJsonValue, budget: number): string {
  const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
  const head = Math.min(HEAD_BYTES, Math.floor(budget / 5))
  return (
    bytes.subarray(0, head).toString('utf8') +
    '\n[clipped]\n' +
    bytes.subarray(-Math.max(1, budget - head)).toString('utf8')
  )
}

/**
 * A tool's output as it streams: each chunk is kept once, as a part, and the
 * row preview is the latest text. Re-sending and re-writing the whole output
 * per chunk made a long command quadratic in its own output; chunks that come
 * while a part is being written go together in the next. Past the detail
 * budget the parts keep their head, and `finish` replaces them once with head
 * plus the most recent output, the way a clipped detail always reads.
 */
export class ToolOutputStream {
  tail = ''
  chars = 0
  totalBytes = 0
  clipped = false
  private keptBytes = 0
  private recent: Buffer[] = []
  private recentBytes = 0
  private queued: Buffer[] = []
  private writing = false
  private writes: Promise<void> = Promise.resolve()
  private failed = false

  constructor(
    private readonly store: ToolDetailStore,
    readonly path: string,
  ) {}

  append(text: string): void {
    if (!text) return
    this.chars += text.length
    this.tail = (this.tail + text).slice(-TOOL_PREVIEW_CHARS)
    const bytes = Buffer.from(text)
    this.totalBytes += bytes.length
    this.recent.push(bytes)
    this.recentBytes += bytes.length
    while (this.recent.length > 1 && this.recentBytes - this.recent[0].length >= TAIL_BYTES)
      this.recentBytes -= this.recent.shift()!.length
    const room = MAX_DETAIL_BYTES - this.keptBytes
    if (room < bytes.length) this.clipped = true
    if (room <= 0) return
    const chunk = bytes.length > room ? bytes.subarray(0, room) : bytes
    this.keptBytes += chunk.length
    this.queued.push(chunk)
    if (this.writing) return
    this.writing = true
    this.writes = this.writes.then(async () => {
      this.writing = false
      const parts = this.queued.splice(0)
      if (this.failed || parts.length === 0) return
      try {
        await this.store.appendOutput(this.path, Buffer.concat(parts))
      } catch {
        // The preview still streams; only the full output is lost.
        this.failed = true
      }
    })
  }

  /** Every chunk appended so far is kept. */
  settled(): Promise<void> {
    return this.writes
  }

  /** Done: clipped to head and tail if it overflowed. */
  async finish(): Promise<void> {
    await this.writes
    if (!this.clipped || this.failed) return
    const head = ((await this.store.outputHead(this.path, MAX_DETAIL_BYTES)) ?? Buffer.alloc(0)).subarray(0, HEAD_BYTES)
    const tail = Buffer.concat(this.recent).subarray(-TAIL_BYTES)
    await this.store.replaceOutput(
      this.path,
      Buffer.from(`${head.toString('utf8')}\n[clipped]\n${tail.toString('utf8')}`),
    )
  }
}

/**
 * How long a running tool's replaced output may wait before its detail file is
 * rewritten. Updates inside the window fold into the one write at its end.
 */
export const TOOL_DETAIL_WRITE_WINDOW_MS = 250

type WaitingToolDetailWrite = {
  detail: ConversationToolDetail
  mergeInput: boolean
  write: Promise<void>
  /** Start it now (once the write ahead of it has landed) rather than at the window's end. */
  release: () => void
}

/**
 * Detail files, each written behind any earlier write for the same tool. A
 * detail whose input was never seen this run (the tool started before a
 * restart) keeps the input already on disk.
 *
 * A write that has not started yet takes the newer detail instead of a second
 * write queueing behind it: a provider that re-sends a running tool's whole
 * output on every update would otherwise rewrite the file once per update,
 * each copy larger than the last, and only the newest is read. On a fast disk
 * each write lands before the next update arrives, so that alone still wrote
 * once per update; a coalesced update (`coalesce`, a running tool's replaced
 * output) also waits out a short window, from the first update it holds, and
 * every update inside it joins the one write. It is the window's end, not its
 * start, that writes: the tool's start has already put a detail on disk, and
 * nothing reads the file without `flush`ing it first, so a reader never sees
 * an update older than the newest. Anything else (a start, a final output)
 * releases a waiting write at once.
 */
export class ToolDetailWriteQueue {
  private readonly writes = new Map<string, Promise<void>>()
  private readonly waiting = new Map<string, WaitingToolDetailWrite>()

  constructor(
    private readonly deps: {
      read: ToolDetailStore['read']
      write: ToolDetailStore['write']
      windowMs?: number
    },
  ) {}

  queue(
    path: string,
    detail: ConversationToolDetail,
    options: { mergeInput?: boolean; coalesce?: boolean } = {},
  ): Promise<void> {
    const waiting = this.waiting.get(path)
    if (waiting) {
      waiting.detail = detail
      waiting.mergeInput ||= options.mergeInput === true
      if (!options.coalesce) waiting.release()
      return waiting.write
    }
    let open!: () => void
    const windowEnd = new Promise<void>((resolve) => (open = resolve))
    let timer: ReturnType<typeof setTimeout> | null = null
    const entry: WaitingToolDetailWrite = {
      detail,
      mergeInput: options.mergeInput === true,
      write: Promise.resolve(),
      release: () => {
        if (timer) clearTimeout(timer)
        timer = null
        open()
      },
    }
    const windowMs = this.deps.windowMs ?? TOOL_DETAIL_WRITE_WINDOW_MS
    if (options.coalesce && windowMs > 0) {
      timer = setTimeout(entry.release, windowMs)
      timer.unref?.()
    } else open()
    const write = (this.writes.get(path) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => windowEnd)
      .then(async () => {
        // Started: a newer detail now queues behind this write.
        if (this.waiting.get(path) === entry) this.waiting.delete(path)
        if (entry.mergeInput) {
          const previous = await this.deps.read(path)
          if (previous.ok) entry.detail.input = previous.detail.input
        }
        await this.deps.write(path, entry.detail)
      })
    entry.write = write
    this.waiting.set(path, entry)
    this.writes.set(path, write)
    void write
      .finally(() => {
        if (this.writes.get(path) === write) this.writes.delete(path)
      })
      .catch(() => undefined)
    return write
  }

  /** Start a write still waiting out its window, and wait until every write of the file has landed. */
  async flush(path: string): Promise<void> {
    this.waiting.get(path)?.release()
    await this.writes.get(path)?.catch(() => undefined)
  }

  /** Every file's, for a shutdown: nothing is left waiting on a timer. */
  async flushAll(): Promise<void> {
    await Promise.all(Array.from(new Set([...this.waiting.keys(), ...this.writes.keys()]), (path) => this.flush(path)))
  }
}

export const emptyToolDetail = (): ConversationToolDetail => ({ input: {}, output: '', status: 'ok', clipped: false })

/** Say what a call is and keep its whole input in `detail`; the event holds the input only while it is short. */
export function setToolInput(payload: Record<string, unknown>, detail: ConversationToolDetail): void {
  const name = typeof payload.name === 'string' ? payload.name : typeof payload.tool === 'string' ? payload.tool : ''
  payload.name = name
  payload.kind = payload.kind ?? inferConversationToolKind(name)
  detail.input = (payload.input ?? {}) as ConversationJsonValue
  if (Buffer.byteLength(JSON.stringify(detail.input)) <= 64 * 1024) return
  payload.input = {}
  payload.inputTruncated = true
}

export const isBinaryMime = (mime: string | undefined): boolean =>
  mime !== undefined && !/^(text\/|application\/(json|xml))/.test(mime)

export function toolStatus({ status, isError }: Record<string, unknown>): ConversationToolStatus {
  if (status === 'declined' || status === 'stopped' || status === 'error') return status
  return isError ? 'error' : 'ok'
}

/**
 * An imported step's event as prepareToolEvent leaves a live one's: the call's
 * input and its whole result go to the detail kept under `details`, and the
 * transcript holds the opening of the result, as a one-shot result's preview
 * is read.
 */
export function importedToolPayload(
  type: ConversationEvent['type'],
  source: Record<string, unknown>,
  details: Map<string, ConversationToolDetail>,
): Record<string, unknown> {
  const toolUseId = typeof source.toolUseId === 'string' ? source.toolUseId : undefined
  if ((type !== 'tool_started' && type !== 'tool_output') || !toolUseId) return source
  const payload = { ...source }
  const detail: ConversationToolDetail = details.get(toolUseId) ?? emptyToolDetail()
  details.set(toolUseId, detail)
  if (type === 'tool_started') {
    setToolInput(payload, detail)
    return payload
  }
  const output = (payload.output ?? '') as ConversationJsonValue
  const text = typeof output === 'string' ? output : JSON.stringify(output)
  const mime = typeof payload.mime === 'string' ? payload.mime : undefined
  const binary = isBinaryMime(mime)
  const status = toolStatus(payload)
  payload.preview = binary ? '' : text.slice(0, TOOL_PREVIEW_CHARS)
  payload.truncated = binary || text.length > TOOL_PREVIEW_CHARS
  payload.totalBytes = Math.max(
    Buffer.byteLength(text),
    typeof payload.totalBytes === 'number' ? payload.totalBytes : 0,
  )
  payload.output = payload.preview
  payload.status = status
  detail.status = status
  detail.totalBytes = payload.totalBytes as number
  detail.output = binary ? '' : output
  if (typeof payload.exitCode === 'number') detail.exitCode = payload.exitCode
  if (mime !== undefined) detail.mime = mime
  return payload
}

/**
 * A tool event's payload, redacted. Redaction goes by key, so output that is
 * only text (a string, or the list of text blocks some providers send) has
 * nothing in it to redact; it is set aside and put back rather than taken
 * through a JSON round trip, which a provider re-sending the whole output on
 * every update would pay again for each one.
 */
export function redactToolPayload(payload: ConversationEvent['payload']): Record<string, unknown> {
  const output = payload?.output
  const plainText =
    typeof output === 'string' || (Array.isArray(output) && output.every((entry) => typeof entry === 'string'))
  if (!plainText) return redactConversationValue({ ...payload })
  const redacted: Record<string, unknown> = redactConversationValue({ ...payload, output: '' })
  redacted.output = output
  return redacted
}

export function redactEvent(event: ConversationEvent): ConversationEvent {
  return isPlainDelta(event) ? event : redactConversationValue(event)
}

const ENVELOPE_KEYS = new Set([
  'id',
  'seq',
  'sessionId',
  'workspaceId',
  'agentId',
  'providerId',
  'modelId',
  'type',
  'createdAt',
  'payload',
])

/**
 * A reply or reasoning delta that is only its text: every token of a reply is
 * one, and redaction goes by key, so none of its keys has anything to redact.
 * Skipping it spares a JSON round trip per token. A delta carrying anything
 * else is redacted like any event.
 */
function isPlainDelta(event: ConversationEvent): boolean {
  if (event.type !== 'content_delta' && event.type !== 'reasoning_delta') return false
  for (const key in event) if (!ENVELOPE_KEYS.has(key)) return false
  for (const key in event.payload ?? {}) if (key !== 'text' && key !== 'turnId') return false
  return true
}
