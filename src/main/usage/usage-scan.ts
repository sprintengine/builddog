import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { copy } from '../../shared/copy'

// The usage scan: find every agent session log on this machine, decide which
// changed since the last scan (by each file's size and modified time), and
// fold each changed one into a small aggregate — tokens per hour per model.
// Nothing here keeps a transcript: a 50 MB session folds to a few hundred
// bytes.
//
// Six sources:
//
// - Claude Code's logs, `<config>/projects/<folder>/<session>.jsonl` and the
//   subagent logs in `<folder>/<session>/**`. Studio's own Claude chats run
//   through the Agent SDK and write here too.
// - Codex's rollouts, `<home>/sessions/YYYY/MM/DD/rollout-*.jsonl`, Studio's
//   Codex chats among them.
// - OpenCode's store: `<data>/opencode.db`, one SQLite file holding every
//   session's messages, or the JSON files an older OpenCode kept per message
//   under `<data>/storage/message/<session>/`.
// - Gemini CLI's chat recordings, `<home>/tmp/<project>/chats/session-*.json`.
// - Grok's session updates, `<home>/sessions/<cwd>/<session>/updates.jsonl`.
// - Studio's chats, in the data folder's database (`chat_events`), read only.
//   Their `turn_completed` events carry the turn's usage when the runtime
//   reported it, the cost when it reported that, and the agent CLI session the
//   turn ran (`providerCursor.sessionId`), which is the only link between a
//   Studio chat and its CLI's log. The aggregation (usage-aggregate.ts) counts
//   a linked session from the CLI's own log, per request, and the transcript's
//   usage only for turns whose CLI log this machine does not have. Cursor
//   keeps no token counts on disk, so its Studio chats are counted from the
//   transcript alone, and a session run in its own terminal is not.
//
// It is pure Node and imports nothing of Electron, so it runs in the scan's
// worker thread (usage-scan-worker.ts), or inline, yielding between chunks,
// where no worker can start.

export type UsageSourceId = 'studio' | 'claude-code' | 'codex' | 'opencode' | 'gemini' | 'grok'

/**
 * A speed tier billed above the model's list price: Claude Code's fast mode
 * (`usage.speed: 'fast'`), and Codex's priority and ultrafast service tiers.
 * Standard speed is the absence of one.
 */
export type UsageSpeed = 'fast' | 'ultrafast'

/**
 * The prompt sizes, in thousands of tokens, past which some model's price
 * list charges a whole request more (`input_cost_per_token_above_272k_tokens`
 * and its like). A request is filed under the largest one that its prompt ran
 * past, so the report can tell whether a model's long-context price applies
 * without the scan knowing any price. A model whose threshold is not among
 * these is priced at the nearest one above it.
 */
export const USAGE_PROMPT_STEPS: readonly number[] = [32, 100, 128, 200, 256, 272, 512]

/** The largest step that a prompt of `tokens` ran past, or 0 when it ran past none. */
export function promptStep(tokens: number): number {
  let step = 0
  for (const thousands of USAGE_PROMPT_STEPS) if (tokens > thousands * 1000) step = thousands
  return step
}

/**
 * One hour of one model's usage in one session at one speed and prompt size:
 * `[hourStartMs, model, link, input, output, cacheRead, cacheWrite, requests, costUsd, speed?, cacheWrite1h?, over?]`.
 * `link` is the agent CLI session a Studio turn ran, '' elsewhere. `input` is
 * fresh input only; cache reads and writes are apart from it. The last three
 * are left off when they say nothing, so a plain bucket reads as it always
 * did: `speed` is null or absent at standard speed, `cacheWrite1h` is the part
 * of `cacheWrite` written to the one-hour cache (which costs more than the
 * five-minute one), and `over` is the step of `USAGE_PROMPT_STEPS` that each
 * request's prompt ran past.
 */
export type UsageBucket = [
  hour: number,
  model: string,
  link: string,
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
  requests: number,
  costUsd: number,
  speed?: UsageSpeed | null,
  cacheWrite1h?: number,
  over?: number,
]

/** One session's aggregate, as the cache keeps it per group of files. */
export type UsageCacheEntry = {
  key: string
  src: UsageSourceId
  /** Fingerprint of the files the entry was read from: their sizes and modified times. */
  fp: string
  /** The agent CLI's session id; for a Studio transcript, the chat's agent id. */
  sessionId: string
  cwd: string | null
  /** The repository `cwd` belongs to, a linked worktree followed back to its main checkout. */
  repoRoot: string | null
  title: string | null
  providerId: string
  /** Studio transcripts: the chat, and every CLI session its turns ran. */
  studio?: { workspaceId: string; agentId: string; root: string; links: string[] }
  buckets: UsageBucket[]
  /** Where the session's logs were read to, so that the next read takes up from there. Absent, they are read whole. */
  resume?: ClaudeResume | CodexResume
}

/** Where a log was read to: the offset after its last whole line, and the bytes just before it, which tell a log that was rewritten. */
export type UsageFileMark = { at: number; tail: string }

/** One of a log's last replies: `[key, at, model, input, output, cacheRead, cacheWrite, cacheWrite1h, speed]`. */
export type ClaudeRecent = [string, number, string, number, number, number, number, number, UsageSpeed | null]

export type ClaudeResume = {
  kind: 'claude'
  /** Each log of the session, by its path, with the last replies first seen in it. */
  files: Record<string, UsageFileMark & { recent: ClaudeRecent[] }>
  /** A short hash of every reply counted, end to end. */
  keys: string
  /** The CLI's own title, apart from a name the person gave. */
  title: string | null
  named?: string
}

export type CodexResume = UsageFileMark & {
  kind: 'codex'
  model: string
  /** The service tier in force: null before any thread settings, '' for standard. */
  speed: UsageSpeed | '' | null
  /** Whether the rollout has per-response records, and so ignores its running totals. */
  records: boolean
  /** The last running total read. */
  total: number[] | null
  /** A short hash of every response counted, end to end. */
  ids: string
}

/** One workspace's chats under one root: their logs are named `<chatKey>/<agent>` in the database, `chatKey` being `<store>/<chat>`. */
export type UsageStudioDir = { dir: string; workspaceId: string; root: string; chatKey: string }

export type UsageScanRoots = {
  claudeProjects: string
  codexHome: string
  /** OpenCode's data folder (`opencode.db`, or the older `storage/`). Absent, OpenCode is not read. */
  opencodeData?: string
  /** Gemini CLI's home (`~/.gemini`). Absent, Gemini is not read. */
  geminiHome?: string
  /** Grok's home (`~/.grok`). Absent, Grok is not read. */
  grokHome?: string
  studioDirs: UsageStudioDir[]
  /** The data folder's database, which keeps Studio's chats. Absent, they are not read. */
  studioDatabase?: string
}

export type UsageSourceStatus = { id: UsageSourceId; found: number; error: string | null }

export type UsageScanResult = {
  sources: UsageSourceStatus[]
  groups: number
  changed: number
  removed: string[]
}

type Group = {
  key: string
  src: UsageSourceId
  files: string[]
  main: string
  fp: string
  newest: number
  /** A session read out of a store that holds many (OpenCode's database). */
  sessionId?: string
}

const HOUR_MS = 3_600_000
const CLAUDE_PROVIDER = 'claude-agent'
const CODEX_PROVIDER = 'codex-agent'
const OPENCODE_PROVIDER = 'opencode-agent'
// No conversation provider drives Gemini CLI; its sessions report as the CLI.
const GEMINI_PROVIDER = 'gemini'
const GROK_PROVIDER = 'grok-agent'

// ── Reading lines ────────────────────────────────────────────────────────────

/**
 * Stream a file's lines without holding the file. `keep` is a cheap test of a
 * line's raw bytes, run before the line is decoded and handed on, so the many
 * lines a reader does not care about (tool output, attachments: most of a
 * log's bytes) are never decoded, let alone JSON-parsed. The markers a reader
 * looks for are ASCII, and in UTF-8 an ASCII byte only ever stands for itself,
 * so a marker is in a line's bytes exactly when it is in the decoded line,
 * whatever else the line holds. A line keeps a CRLF's carriage return, which
 * JSON reads as whitespace.
 *
 * Reading starts at `start`, and the answer is the offset after the last
 * whole line read, where a later read takes up. With `whole: false` a last
 * line with no newline yet is left for that later read, since its writer may
 * not have finished it.
 */
export async function forEachLine(
  path: string,
  keep: (line: Buffer) => boolean,
  onLine: (line: string) => void,
  options: { yieldEveryBytes?: number; chunkBytes?: number; start?: number; whole?: boolean } = {},
): Promise<number> {
  const start = options.start ?? 0
  const stream = createReadStream(path, { highWaterMark: options.chunkBytes ?? 1 << 20, start })
  let read = 0
  // The start of a line that runs past the chunks read so far, joined once its end comes.
  let carry: Buffer[] = []
  let carried = 0
  const take = (line: Buffer) => {
    if (line.length && keep(line)) onLine(line.toString('utf8'))
  }
  let sinceYield = 0
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      sinceYield += chunk.length
      read += chunk.length
      let from = 0
      let at = chunk.indexOf(NEWLINE)
      if (carry.length && at >= 0) {
        take(Buffer.concat([...carry, chunk.subarray(0, at)]))
        carry = []
        carried = 0
        from = at + 1
        at = chunk.indexOf(NEWLINE, from)
      }
      for (; at >= 0; at = chunk.indexOf(NEWLINE, from)) {
        take(chunk.subarray(from, at))
        from = at + 1
      }
      if (from < chunk.length) {
        // A tail is copied, so the chunk it came in is not held for it.
        carry.push(from === 0 ? chunk : Buffer.from(chunk.subarray(from)))
        carried += chunk.length - from
        // A single line longer than 64 MB is not one any reader here wants.
        if (carried > 64 << 20) {
          carry = []
          carried = 0
        }
      }
      if (options.yieldEveryBytes && sinceYield >= options.yieldEveryBytes) {
        sinceYield = 0
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
    if (carry.length && options.whole !== false) {
      take(Buffer.concat(carry))
      carried = 0
    }
  } finally {
    stream.destroy()
  }
  return start + read - carried
}

/** The bytes just before `at` in a log, as text that a cache can keep. */
async function tailOf(path: string, at: number): Promise<string> {
  const length = Math.min(TAIL_BYTES, at)
  if (length <= 0) return ''
  const file = await open(path, 'r')
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at - length)
    return buffer.subarray(0, bytesRead).toString('base64')
  } finally {
    await file.close()
  }
}

const TAIL_BYTES = 48

/** Whether a log still holds what was read of it: it is at least as long, and the bytes before the mark are the same. */
async function markHolds(path: string, mark: UsageFileMark): Promise<boolean> {
  try {
    if ((await stat(path)).size < mark.at) return false
    return (await tailOf(path, mark.at)) === mark.tail
  } catch {
    return false
  }
}

const SHORT_HASH_LENGTH = 8

/** Forty-eight bits of a key's hash: enough to tell one session's replies apart, in eight characters. */
const shortHash = (key: string): string => createHash('sha1').update(key).digest('base64').slice(0, SHORT_HASH_LENGTH)

const NEWLINE = 0x0a

/** A line's test for any of `markers`, each an ASCII string, as raw bytes. */
function markers(...texts: string[]): (line: Buffer) => boolean {
  const encoded = texts.map((text) => Buffer.from(text, 'latin1'))
  return (line) => encoded.some((marker) => line.includes(marker))
}

// What each reader keeps a line for.
const CLAUDE_REPLY = markers('"type":"assistant"')
const CLAUDE_TITLE = markers('"type":"custom-title"', '"type":"ai-title"', '"type":"summary"')
const CODEX_RECORD = markers(
  '"session_meta"',
  '"turn_context"',
  '"token_usage_record"',
  '"token_count"',
  '"thread_settings_applied"',
)
const CODEX_USER_MESSAGE = markers('"user_message"')
const CODEX_THREAD_NAME = markers('thread_name')
const GROK_TURN = markers('turn_completed')

function parseJson(line: string): Record<string, unknown> | null {
  try {
    return rec(JSON.parse(line))
  } catch {
    return null
  }
}

const rec = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

function timeOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? value : value * 1000
  if (typeof value !== 'string') return null
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

const hourOf = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS

// ── Discovery ────────────────────────────────────────────────────────────────

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

async function listDir(path: string): Promise<Array<{ name: string; dir: boolean }>> {
  const entries = await readdir(path, { withFileTypes: true })
  return entries.map((entry) => ({ name: entry.name, dir: entry.isDirectory() }))
}

async function jsonlUnder(root: string, depth: number, out: string[]): Promise<void> {
  if (depth > 4) return
  let entries: Array<{ name: string; dir: boolean }>
  try {
    entries = await listDir(root)
  } catch {
    return
  }
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.dir) await jsonlUnder(path, depth + 1, out)
    else if (entry.name.endsWith('.jsonl')) out.push(path)
  }
}

/** Each file's size and modified time, so an unchanged session is never read again. */
async function fingerprint(files: string[]): Promise<{ fp: string; newest: number }> {
  const parts: string[] = []
  let newest = 0
  for (const file of [...files].sort()) {
    try {
      const info = await stat(file)
      parts.push(`${info.size}:${Math.floor(info.mtimeMs)}`)
      newest = Math.max(newest, info.mtimeMs)
    } catch {
      // Gone between listing and stat: left out of the fingerprint.
    }
  }
  return { fp: `${parts.length}|${parts.join(',')}`, newest }
}

async function discoverClaude(projects: string, status: UsageSourceStatus): Promise<Group[]> {
  let folders: Array<{ name: string; dir: boolean }>
  try {
    folders = await listDir(projects)
  } catch (error) {
    if (!isMissing(error)) status.error = copy.main.usage.usageScan.couldNotRead(projects, (error as Error).message)
    return []
  }
  const groups: Group[] = []
  for (const folder of folders) {
    if (!folder.dir) continue
    const dir = join(projects, folder.name)
    let entries: Array<{ name: string; dir: boolean }>
    try {
      entries = await listDir(dir)
    } catch {
      continue
    }
    const sessions = new Map<string, { main: string | null; extra: string[] }>()
    for (const entry of entries) {
      if (!entry.dir && entry.name.endsWith('.jsonl')) {
        const id = entry.name.slice(0, -'.jsonl'.length)
        const session = sessions.get(id) ?? { main: null, extra: [] }
        session.main = join(dir, entry.name)
        sessions.set(id, session)
      } else if (entry.dir && /^[0-9a-f-]{36}$/i.test(entry.name)) {
        // A session's own folder holds its subagents' logs.
        const extra: string[] = []
        await jsonlUnder(join(dir, entry.name), 0, extra)
        if (extra.length === 0) continue
        const session = sessions.get(entry.name) ?? { main: null, extra: [] }
        session.extra = extra
        sessions.set(entry.name, session)
      }
    }
    for (const [id, session] of sessions) {
      const files = [...(session.main ? [session.main] : []), ...session.extra]
      if (files.length === 0) continue
      const { fp, newest } = await fingerprint(files)
      groups.push({
        key: `claude-code:${folder.name}/${id}`,
        src: 'claude-code',
        files,
        main: session.main ?? files[0]!,
        fp,
        newest,
      })
    }
  }
  status.found = groups.length
  return groups
}

async function discoverCodex(codexHome: string, status: UsageSourceStatus): Promise<Group[]> {
  const root = join(codexHome, 'sessions')
  try {
    await stat(root)
  } catch (error) {
    if (!isMissing(error)) status.error = copy.main.usage.usageScan.couldNotRead(root, (error as Error).message)
    return []
  }
  const files: string[] = []
  await jsonlUnder(root, 0, files)
  const groups: Group[] = []
  for (const file of files) {
    if (!basename(file).startsWith('rollout-')) continue
    const { fp, newest } = await fingerprint([file])
    groups.push({ key: `codex:${file.slice(root.length + 1)}`, src: 'codex', files: [file], main: file, fp, newest })
  }
  status.found = groups.length
  return groups
}

async function discoverStudio(
  dirs: UsageStudioDir[],
  path: string | undefined,
  status: UsageSourceStatus,
  databases: Map<string, SqliteDatabase>,
): Promise<Group[]> {
  const groups: Group[] = []
  if (!path || dirs.length === 0) return groups
  let db = databases.get(path)
  if (!db) {
    const opened = await openSqlite(path)
    if (!opened) return groups
    db = opened
    databases.set(path, db)
  }
  const seen = new Set<string>()
  for (const dir of dirs) {
    let rows: Array<{ log_key: string; last_seq: number; at: unknown }>
    try {
      // Every log of the chat: `<chat>/` up to, not including, `<chat>0`, with
      // when its newest event was published (what a file's time was), so the
      // newest work is folded first beside the other sources.
      rows = db
        .prepare(
          `SELECT log_key, last_seq,
             (SELECT json_extract(body, '$.createdAt') FROM chat_events e
              WHERE e.log_key = chat_logs.log_key ORDER BY seq DESC LIMIT 1) AS at
           FROM chat_logs WHERE log_key >= ? AND log_key < ?`,
        )
        .all(`${dir.chatKey}/`, `${dir.chatKey}0`) as Array<{ log_key: string; last_seq: number; at: unknown }>
    } catch {
      continue
    }
    for (const row of rows) {
      if (seen.has(row.log_key)) continue
      seen.add(row.log_key)
      groups.push({
        key: `studio:${row.log_key}`,
        src: 'studio',
        files: [],
        main: row.log_key,
        fp: String(row.last_seq),
        newest: typeof row.at === 'number' ? row.at : 0,
        sessionId: dir.chatKey,
      })
    }
  }
  status.found = groups.length
  return groups
}

// ── Claude Code ──────────────────────────────────────────────────────────────

function blankEntry(group: Group, providerId: string): UsageCacheEntry {
  return {
    key: group.key,
    src: group.src,
    fp: group.fp,
    sessionId: '',
    cwd: null,
    repoRoot: null,
    title: null,
    providerId,
    buckets: [],
  }
}

type UsageCounts = [
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
  requests: number,
  costUsd: number,
]

/**
 * Add one request (or one turn) to the entry's hour bucket for its model,
 * link, speed and prompt size. `prompt` is the request's whole prompt, cached
 * part included, for a source that records one request at a time.
 */
function addUsage(
  buckets: Map<string, UsageBucket>,
  at: number,
  model: string,
  link: string,
  counts: UsageCounts,
  speed?: UsageSpeed,
  more: { cacheWrite1h?: number; prompt?: number } = {},
  sign: 1 | -1 = 1,
): void {
  const hour = hourOf(at)
  const over = promptStep(more.prompt ?? 0)
  const key = `${hour}|${model}|${link}|${speed ?? ''}|${over || ''}`
  let bucket = buckets.get(key)
  if (!bucket) {
    bucket = [hour, model, link, 0, 0, 0, 0, 0, 0]
    if (speed || over) bucket[9] = speed ?? null
    if (over) {
      bucket[10] = 0
      bucket[11] = over
    }
  }
  for (let index = 0; index < 6; index += 1) bucket[3 + index] = (bucket[3 + index] as number) + sign * counts[index]!
  const hourLong = Math.min(counts[3], more.cacheWrite1h ?? 0)
  if (hourLong > 0) {
    bucket[9] ??= null
    bucket[10] = (bucket[10] ?? 0) + sign * hourLong
  }
  buckets.set(key, bucket)
}

/** The key `addUsage` files a bucket under, for a bucket read back from the cache. */
const bucketKey = (bucket: UsageBucket): string =>
  `${bucket[0]}|${bucket[1]}|${bucket[2]}|${bucket[9] ?? ''}|${bucket[11] || ''}`

// Claude Code stamps each reply's usage with the speed it ran at.
const claudeSpeed = (usage: Record<string, unknown>): UsageSpeed | undefined =>
  usage.speed === 'fast' ? 'fast' : undefined

// Codex's service tier, as its thread settings name it: `fast` is the
// configuration's word for the API's `priority`.
function codexSpeed(tier: unknown): UsageSpeed | undefined {
  if (tier === 'priority' || tier === 'fast') return 'fast'
  if (tier === 'ultrafast') return 'ultrafast'
  return undefined
}

/** One Claude Code reply, as its log records it. */
type ClaudeReply = { key: string | null; at: number; model: string; counts: number[]; speed?: UsageSpeed }

/** A reply's usage from one log record, or null for a record that is not a counted reply. */
function claudeReplyOf(record: Record<string, unknown>): ClaudeReply | null {
  if (record.type !== 'assistant') return null
  const copiedFrom = str(record.session_id)
  if (copiedFrom && copiedFrom !== str(record.sessionId)) return null
  const message = rec(record.message)
  const usage = rec(message?.usage)
  if (!message || !usage) return null
  const model = str(message.model) ?? 'unknown'
  if (model === '<synthetic>') return null
  const at = timeOf(record.timestamp)
  if (at === null) return null
  const messageId = str(message.id)
  const requestId = str(record.requestId)
  const speed = claudeSpeed(usage)
  return {
    key: messageId || requestId ? `${messageId ?? ''}|${requestId ?? ''}` : null,
    at,
    model,
    counts: [
      num(usage.input_tokens),
      num(usage.output_tokens),
      num(usage.cache_read_input_tokens),
      num(usage.cache_creation_input_tokens),
      // The part of the cache writes that went to the one-hour cache.
      num(rec(usage.cache_creation)?.ephemeral_1h_input_tokens),
    ],
    ...(speed ? { speed } : {}),
  }
}

/** Count one reply into its bucket, or with `sign` -1 take it back out. */
function countClaudeReply(buckets: Map<string, UsageBucket>, reply: ClaudeReply, sign: 1 | -1 = 1): void {
  const [input, output, cacheRead, cacheWrite, hourLong] = reply.counts as [number, number, number, number, number]
  addUsage(
    buckets,
    reply.at,
    reply.model,
    '',
    [input, output, cacheRead, cacheWrite, 1, 0],
    reply.speed,
    { cacheWrite1h: hourLong, prompt: input + cacheRead + cacheWrite },
    sign,
  )
}

/** Raise a reply's counts to a later block's, where that block's are larger. Says whether any moved. */
function growClaudeReply(known: ClaudeReply, later: ClaudeReply): boolean {
  let grew = false
  for (let index = 0; index < 5; index += 1) {
    if (later.counts[index]! > known.counts[index]!) {
      known.counts[index] = later.counts[index]!
      grew = true
    }
  }
  known.speed ??= later.speed
  return grew
}

const claudeRecentOf = (reply: ClaudeReply): ClaudeRecent => [
  reply.key ?? '',
  reply.at,
  reply.model,
  reply.counts[0]!,
  reply.counts[1]!,
  reply.counts[2]!,
  reply.counts[3]!,
  reply.counts[4]!,
  reply.speed ?? null,
]

/** How many of a log's last replies a resumed read may still raise: a reply's blocks are written one after another. */
const CLAUDE_RECENT = 2

/** A session's title records, read from its main log. `titles.named` is the name a person gave with `/rename`. */
function readClaudeTitle(record: Record<string, unknown>, titles: { cli: string | null; named?: string | null }): void {
  if (record.type === 'custom-title' && typeof record.customTitle === 'string') titles.named = str(record.customTitle)
  if (record.type === 'ai-title') titles.cli = str(record.aiTitle) ?? titles.cli
  if (record.type === 'summary' && !titles.cli) titles.cli = str(record.summary)
}

/**
 * Fold one Claude Code session: its log and its subagents' logs.
 *
 * - One reply streams as several records (one per content block) that share
 *   `message.id` + `requestId`, and only the last carries the final usage; the
 *   earlier ones show partial counts. Each reply is counted once, keeping the
 *   largest value of each field. (Keeping the first undercounts output about
 *   fourfold on subagent-heavy sessions.)
 * - A resumed or forked session copies its parent's records, marked by a
 *   `session_id` other than its own `sessionId`; those are counted where they
 *   were first written, so they are skipped here.
 * - Subagent logs repeat some of the parent's replies; the per-session key
 *   dedupes those too.
 *
 * `known` is the session as the cache has it. When it says where each log was
 * read to, and each log still begins as it did, only what was appended since
 * is read (`resumeClaude`); otherwise every log is read whole.
 */
export async function foldClaude(
  group: Group,
  yieldEveryBytes?: number,
  known?: UsageCacheEntry,
): Promise<UsageCacheEntry> {
  if (known?.resume?.kind === 'claude') {
    const resumed = await resumeClaude(group, known, known.resume, yieldEveryBytes)
    if (resumed) return resumed
  }
  const entry = blankEntry(group, CLAUDE_PROVIDER)
  const sessionId = basename(group.main, '.jsonl')
  const requests = new Map<string, ClaudeReply>()
  let anonymous = 0
  // The name a person gave with `/rename` wins over the CLI's own title, which
  // the CLI writes again after it on every save. An empty one clears it.
  const titles: { cli: string | null; named?: string | null } = { cli: null }
  const files: ClaudeResume['files'] = {}
  for (const file of group.files) {
    const isMain = file === group.main && file.endsWith(`${sep}${sessionId}.jsonl`)
    // The replies first seen in this log, in order: its last few may still grow.
    const order: string[] = []
    const at = await forEachLine(
      file,
      (line) => CLAUDE_REPLY(line) || (isMain && (CLAUDE_TITLE(line) || !entry.cwd)),
      (line) => {
        const record = parseJson(line)
        if (!record) return
        entry.cwd ??= str(record.cwd)
        if (isMain) readClaudeTitle(record, titles)
        const reply = claudeReplyOf(record)
        if (!reply) return
        const key = reply.key ?? `anon:${anonymous++}`
        const seen = requests.get(key)
        // A later block of the same reply: its usage is the more complete one.
        if (seen) growClaudeReply(seen, reply)
        else {
          requests.set(key, reply)
          if (reply.key) order.push(key)
        }
      },
      { yieldEveryBytes, whole: false },
    )
    files[file] = {
      at,
      tail: await tailOf(file, at),
      recent: order.slice(-CLAUDE_RECENT).map((key) => claudeRecentOf(requests.get(key)!)),
    }
  }
  const buckets = new Map<string, UsageBucket>()
  const keys: string[] = []
  for (const reply of requests.values()) {
    countClaudeReply(buckets, reply)
    if (reply.key) keys.push(shortHash(reply.key))
  }
  entry.sessionId = sessionId
  entry.title = titles.named ?? titles.cli
  entry.buckets = [...buckets.values()]
  entry.resume = {
    kind: 'claude',
    files,
    keys: keys.join(''),
    title: titles.cli,
    ...(titles.named ? { named: titles.named } : {}),
  }
  return entry
}

/**
 * Fold what was appended to a Claude Code session's logs since they were last
 * read, onto what was counted then. Null when a log no longer begins as it
 * did (it was rewritten, or replaced by another), and the session is read
 * whole instead.
 *
 * A reply is told from one already counted by a short hash of its key, kept
 * for every reply of the session, so a subagent's log that repeats its
 * parent's replies still counts them once. The last few replies of each log
 * are kept with their counts, since a reply's later blocks may arrive after
 * the read that first saw it, and raise it.
 */
async function resumeClaude(
  group: Group,
  known: UsageCacheEntry,
  resume: ClaudeResume,
  yieldEveryBytes?: number,
): Promise<UsageCacheEntry | null> {
  for (const file of group.files) {
    const mark = resume.files[file]
    if (mark && !(await markHolds(file, mark))) return null
  }
  const entry = blankEntry(group, CLAUDE_PROVIDER)
  const sessionId = basename(group.main, '.jsonl')
  entry.cwd = known.cwd
  const titles: { cli: string | null; named?: string | null } = { cli: resume.title, named: resume.named }
  const buckets = new Map(known.buckets.map((bucket) => [bucketKey(bucket), [...bucket] as UsageBucket]))
  const keys = new Set<string>()
  for (let index = 0; index < resume.keys.length; index += SHORT_HASH_LENGTH)
    keys.add(resume.keys.slice(index, index + SHORT_HASH_LENGTH))
  const files: ClaudeResume['files'] = {}
  for (const file of group.files) {
    const isMain = file === group.main && file.endsWith(`${sep}${sessionId}.jsonl`)
    const mark = resume.files[file]
    const recent = new Map<string, ClaudeReply>()
    for (const [key, at, model, input, output, cacheRead, cacheWrite, hourLong, speed] of mark?.recent ?? [])
      recent.set(key, {
        key,
        at,
        model,
        counts: [input, output, cacheRead, cacheWrite, hourLong],
        ...(speed ? { speed } : {}),
      })
    const at = await forEachLine(
      file,
      (line) => CLAUDE_REPLY(line) || (isMain && (CLAUDE_TITLE(line) || !entry.cwd)),
      (line) => {
        const record = parseJson(line)
        if (!record) return
        entry.cwd ??= str(record.cwd)
        if (isMain) readClaudeTitle(record, titles)
        const reply = claudeReplyOf(record)
        if (!reply) return
        if (!reply.key) return countClaudeReply(buckets, reply)
        const seen = recent.get(reply.key)
        if (seen) {
          // A later block of a reply this log already counted: counted again at its fuller size.
          const before: ClaudeReply = { ...seen, counts: [...seen.counts] }
          if (!growClaudeReply(seen, reply)) return
          countClaudeReply(buckets, before, -1)
          countClaudeReply(buckets, seen)
          return
        }
        const hash = shortHash(reply.key)
        if (keys.has(hash)) return
        keys.add(hash)
        recent.set(reply.key, reply)
        countClaudeReply(buckets, reply)
      },
      { yieldEveryBytes, whole: false, start: mark?.at ?? 0 },
    )
    files[file] = {
      at,
      tail: await tailOf(file, at),
      recent: [...recent.values()].slice(-CLAUDE_RECENT).map(claudeRecentOf),
    }
  }
  entry.sessionId = sessionId
  entry.title = titles.named ?? titles.cli
  entry.buckets = [...buckets.values()].filter((bucket) => bucket[7] > 0)
  entry.resume = {
    kind: 'claude',
    files,
    keys: [...keys].join(''),
    title: titles.cli,
    ...(titles.named ? { named: titles.named } : {}),
  }
  return entry
}

// ── Codex ────────────────────────────────────────────────────────────────────

/**
 * Fold one Codex rollout. Each model response is a `token_usage_record` with
 * its own `response_id`, counted once. An older rollout without them has only
 * `token_count` events, whose running `total_token_usage` is differenced
 * (a total that went down means the count restarted). Codex's `input_tokens`
 * includes the cached part, which is taken out.
 *
 * The service tier a response was billed at comes from the
 * `thread_settings_applied` event Codex writes ahead of a turn, and holds
 * until the next one. Codex writes none ahead of a thread's first turn, so
 * the responses before the first carry the tier it names: settings change
 * between turns far more rarely than they stay put. A rollout with none (an
 * `exec` run, an app-server thread) is read at standard speed.
 *
 * `known` is the rollout as the cache has it. When it says where the rollout
 * was read to, and the rollout still begins as it did, only what was appended
 * since is read, onto what was counted then. Two things an appended part can
 * say change how the part before it was counted, and the rollout is then read
 * whole: its first thread settings, and its first per-response record after
 * only running totals.
 */
export async function foldCodex(
  group: Group,
  yieldEveryBytes?: number,
  known?: UsageCacheEntry,
): Promise<UsageCacheEntry> {
  const resume = known?.resume?.kind === 'codex' ? known.resume : null
  if (known && resume && (await markHolds(group.main, resume))) {
    const resumed = await readCodex(group, yieldEveryBytes, { entry: known, resume })
    if (resumed) return resumed
  }
  return (await readCodex(group, yieldEveryBytes, null))!
}

async function readCodex(
  group: Group,
  yieldEveryBytes: number | undefined,
  from: { entry: UsageCacheEntry; resume: CodexResume } | null,
): Promise<UsageCacheEntry | null> {
  const entry = blankEntry(group, CODEX_PROVIDER)
  if (from) {
    entry.sessionId = from.entry.sessionId
    entry.cwd = from.entry.cwd
    entry.title = from.entry.title
  }
  let model = from?.resume.model ?? 'unknown'
  const responses = new Set<string>()
  for (let index = 0; from && index < from.resume.ids.length; index += SHORT_HASH_LENGTH)
    responses.add(from.resume.ids.slice(index, index + SHORT_HASH_LENGTH))
  const buckets = new Map<string, UsageBucket>(
    (from?.entry.buckets ?? []).map((bucket) => [bucketKey(bucket), [...bucket] as UsageBucket]),
  )
  let hasRecords = from?.resume.records ?? false
  // `null` until the first thread settings say; what came before them is kept
  // aside and given the first tier named.
  let speed: UsageSpeed | undefined | null = from
    ? from.resume.speed === null
      ? null
      : from.resume.speed || undefined
    : null
  let firstSpeed: UsageSpeed | undefined
  // What an appended part says that changes how the part before it was counted.
  let reread = false
  const early: Array<{ at: number; model: string; counts: UsageCounts; prompt: number }> = []
  const fallback: Array<{
    at: number
    model: string
    counts: UsageCounts
    prompt: number
    speed: UsageSpeed | undefined | null
  }> = []
  let previousTotal: number[] | null = from?.resume.total ?? null
  const at = await forEachLine(
    group.main,
    (line) => CODEX_RECORD(line) || (!entry.title && CODEX_USER_MESSAGE(line)),
    (line) => {
      if (reread) return
      const record = parseJson(line)
      if (!record) return
      const payload = rec(record.payload)
      if (record.type === 'session_meta' && payload) {
        entry.sessionId = str(payload.id) ?? str(payload.session_id) ?? entry.sessionId
        entry.cwd = str(payload.cwd) ?? entry.cwd
        return
      }
      if (record.type === 'turn_context' && payload) {
        model = str(payload.model) ?? model
        entry.cwd ??= str(payload.cwd)
        return
      }
      if (payload?.type === 'thread_settings_applied') {
        const settings = rec(payload.thread_settings)
        if (settings && 'service_tier' in settings) {
          const named = codexSpeed(settings.service_tier)
          if (speed === null) {
            if (from) reread = true
            firstSpeed = named
            for (const item of early.splice(0))
              addUsage(buckets, item.at, item.model, '', item.counts, named, { prompt: item.prompt })
          }
          speed = named
        }
        return
      }
      const at = timeOf(record.timestamp)
      if (at === null) return
      if (record.type === 'token_usage_record' && payload) {
        const usage = rec(payload.usage)
        const id = str(payload.response_id)
        const hash = id ? shortHash(id) : null
        if (!usage || (hash && responses.has(hash))) return
        if (hash) responses.add(hash)
        if (from && !hasRecords) reread = true
        hasRecords = true
        const input = num(usage.input_tokens)
        const cached = Math.min(input, num(usage.cached_input_tokens))
        const written = Math.min(input - cached, num(usage.cache_write_input_tokens))
        const counts: UsageCounts = [input - cached - written, num(usage.output_tokens), cached, written, 1, 0]
        if (speed === null) early.push({ at, model: str(payload.model) ?? model, counts, prompt: input })
        else addUsage(buckets, at, str(payload.model) ?? model, '', counts, speed, { prompt: input })
        return
      }
      if (payload?.type === 'token_count') {
        const total = rec(rec(payload.info)?.total_token_usage)
        if (!total) return
        const now = [
          num(total.input_tokens),
          num(total.cached_input_tokens),
          num(total.cache_write_input_tokens),
          num(total.output_tokens),
        ]
        const previous: number[] = previousTotal && now[0]! >= previousTotal[0]! ? previousTotal : [0, 0, 0, 0]
        previousTotal = now
        const delta = now.map((value, index) => Math.max(0, value - (previous[index] ?? 0)))
        if (delta.every((value) => value === 0)) return
        const cached = Math.min(delta[0]!, delta[1]!)
        const written = Math.min(delta[0]! - cached, delta[2]!)
        fallback.push({
          at,
          model,
          counts: [delta[0]! - cached - written, delta[3]!, cached, written, 1, 0],
          // The total moves once for each response, so a step of it is one request's prompt.
          prompt: delta[0]!,
          speed,
        })
        return
      }
      if (record.type === 'event_msg' && payload?.type === 'user_message' && !entry.title) {
        entry.title = str(payload.message)?.split('\n')[0]?.slice(0, 120) ?? null
      }
    },
    { yieldEveryBytes, whole: false, start: from?.resume.at ?? 0 },
  )
  if (reread) return null
  // No thread settings at all: standard speed.
  for (const item of early) addUsage(buckets, item.at, item.model, '', item.counts, undefined, { prompt: item.prompt })
  if (!hasRecords)
    for (const item of fallback)
      addUsage(buckets, item.at, item.model, '', item.counts, item.speed === null ? firstSpeed : item.speed, {
        prompt: item.prompt,
      })
  if (!entry.sessionId) entry.sessionId = basename(group.main, '.jsonl')
  entry.buckets = [...buckets.values()]
  entry.resume = {
    kind: 'codex',
    at,
    tail: await tailOf(group.main, at),
    model,
    speed: speed === null ? null : (speed ?? ''),
    records: hasRecords,
    total: previousTotal,
    ids: [...responses].join(''),
  }
  return entry
}

// ── Studio transcripts ───────────────────────────────────────────────────────

/**
 * Fold one Studio chat transcript: each `turn_completed`'s usage (when the
 * runtime reported it: `payload.usage` with `inputTokens`, `outputTokens`,
 * `cacheReadTokens`, `cacheWriteTokens`, any of which may be absent, and
 * older transcripts carry none), its reported `costUsd`, and the CLI session it
 * ran, kept as the bucket's link so the aggregation can prefer that CLI's own
 * log.
 */
export async function foldStudio(group: Group, dir: UsageStudioDir, db: SqliteDatabase): Promise<UsageCacheEntry> {
  const entry = blankEntry(group, '')
  // A log is named `<store>/<chat>/<agent>`: the agent is its last segment.
  const agentId = decodeSegment(group.main.slice(group.main.lastIndexOf('/') + 1))
  const links = new Set<string>()
  const buckets = new Map<string, UsageBucket>()
  entry.sessionId = agentId
  entry.cwd = dir.root
  entry.title = studioTitle(db, group.main)
  const turns = db
    .prepare("SELECT body FROM chat_events WHERE log_key = ? AND type = 'turn_completed' ORDER BY seq")
    .all(group.main) as Array<{ body: string }>
  for (const turn of turns) {
    const record = parseJson(turn.body)
    if (!record || record.type !== 'turn_completed') continue
    entry.providerId = str(record.providerId) ?? entry.providerId
    const payload = rec(record.payload)
    const at = typeof record.createdAt === 'number' ? record.createdAt : timeOf(record.createdAt)
    if (!payload || at === null) continue
    const link = str(rec(payload.providerCursor)?.sessionId) ?? ''
    if (link) links.add(link)
    const usage = rec(payload.usage)
    const counts: [number, number, number, number, number, number] = [
      num(usage?.inputTokens),
      num(usage?.outputTokens),
      num(usage?.cacheReadTokens),
      num(usage?.cacheWriteTokens),
      usage ? 1 : 0,
      num(payload.costUsd),
    ]
    if (!usage && counts[5] === 0) continue
    addUsage(buckets, at, str(record.modelId) ?? 'default', link, counts)
  }
  entry.studio = { workspaceId: dir.workspaceId, agentId, root: dir.root, links: [...links].slice(0, 500) }
  entry.buckets = [...buckets.values()]
  return entry
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** A chat's title as the chat list has it (`chat_threads`), or null before it has a row. */
function studioTitle(db: SqliteDatabase, log: string): string | null {
  try {
    const row = db.prepare('SELECT thread FROM chat_threads WHERE log_key = ?').get(log) as
      { thread: string | null } | undefined
    const title = str(rec(row?.thread ? JSON.parse(row.thread) : null)?.title)
    return title ? title.slice(0, 160) : null
  } catch {
    return null
  }
}

async function codexTitles(codexHome: string): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  try {
    await forEachLine(join(codexHome, 'session_index.jsonl'), CODEX_THREAD_NAME, (line) => {
      const record = parseJson(line)
      const id = str(record?.id)
      const name = str(record?.thread_name)
      if (id && name) titles.set(id, name.slice(0, 160))
    })
  } catch {
    // No index: a session is titled by its first message.
  }
  return titles
}

// ── OpenCode ─────────────────────────────────────────────────────────────────

type SqliteDatabase = import('node:sqlite').DatabaseSync

/** Every `opencode*.db` in OpenCode's data folder; more than one when a channel keeps its own. */
async function opencodeDatabases(data: string): Promise<string[]> {
  try {
    return (await listDir(data))
      .filter((entry) => !entry.dir && /^opencode(?:-[\w.-]+)?\.db$/.test(entry.name))
      .map((entry) => join(data, entry.name))
  } catch {
    return []
  }
}

/**
 * Open OpenCode's database read only. OpenCode may be writing to it; a reader
 * waits a moment for its lock rather than failing. Null where this runtime has
 * no SQLite (`node:sqlite` arrived in Node 22.5) or the file will not open.
 */
async function openSqlite(path: string): Promise<SqliteDatabase | null> {
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(path, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 250')
    return db
  } catch {
    return null
  }
}

/**
 * OpenCode keeps every session in one database, so a session is a group of
 * its own, fingerprinted by its messages' count and newest update rather than
 * by the file, which changes whenever any session does. The legacy JSON store
 * (one file per message, a folder per session) is grouped by folder.
 */
async function discoverOpencode(
  data: string | undefined,
  status: UsageSourceStatus,
  databases: Map<string, SqliteDatabase>,
): Promise<Group[]> {
  if (!data) return []
  const groups: Group[] = []
  for (const path of await opencodeDatabases(data)) {
    const db = await openSqlite(path)
    if (!db) {
      status.error = copy.main.usage.usageScan.couldNotOpen(path)
      continue
    }
    databases.set(path, db)
    try {
      const rows = db
        .prepare('SELECT session_id AS id, COUNT(*) AS n, MAX(time_updated) AS t FROM message GROUP BY session_id')
        .all() as Array<{ id: string; n: number; t: number }>
      for (const row of rows) {
        groups.push({
          key: `opencode:${basename(path)}/${row.id}`,
          src: 'opencode',
          files: [path],
          main: path,
          fp: `db|${row.n}:${row.t}`,
          newest: Number(row.t) || 0,
          sessionId: row.id,
        })
      }
    } catch (error) {
      status.error = copy.main.usage.usageScan.couldNotRead(path, (error as Error).message)
    }
  }
  const legacy = join(data, 'storage', 'message')
  let sessions: Array<{ name: string; dir: boolean }> = []
  try {
    sessions = await listDir(legacy)
  } catch {
    // No legacy store: OpenCode has only ever kept its database here.
  }
  const inDatabase = new Set(groups.map((group) => group.sessionId))
  for (const session of sessions) {
    // A session the database also holds was migrated into it; its rows win.
    if (!session.dir || inDatabase.has(session.name)) continue
    const dir = join(legacy, session.name)
    let files: string[]
    try {
      files = (await listDir(dir)).filter((e) => !e.dir && e.name.endsWith('.json')).map((e) => join(dir, e.name))
    } catch {
      continue
    }
    if (files.length === 0) continue
    const { fp, newest } = await fingerprint(files)
    groups.push({
      key: `opencode:storage/${session.name}`,
      src: 'opencode',
      files,
      main: dir,
      fp,
      newest,
      sessionId: session.name,
    })
  }
  status.found = groups.length
  return groups
}

/**
 * One OpenCode assistant message: `tokens.input` is fresh input (cache reads
 * and writes are apart from it), reasoning is billed as output, and `cost` is
 * OpenCode's own price for it, kept when it priced one (it writes 0 for a model
 * it has no rate for).
 */
function addOpencodeMessage(
  buckets: Map<string, UsageBucket>,
  entry: UsageCacheEntry,
  data: Record<string, unknown>,
  createdFallback: number | null,
): void {
  if (data.role !== undefined && data.role !== 'assistant') return
  const tokens = rec(data.tokens)
  if (!tokens) return
  const model = rec(data.model)
  const name = str(model?.id) ?? str(model?.modelID) ?? str(data.modelID) ?? 'unknown'
  const at = timeOf(rec(data.time)?.created) ?? createdFallback
  if (at === null) return
  const cache = rec(tokens.cache)
  const counts: [number, number, number, number, number, number] = [
    num(tokens.input),
    num(tokens.output) + num(tokens.reasoning),
    num(cache?.read),
    num(cache?.write),
    1,
    num(data.cost),
  ]
  if (counts[0] + counts[1] + counts[2] + counts[3] === 0 && counts[5] === 0) return
  entry.cwd ??= str(rec(data.path)?.cwd)
  addUsage(buckets, at, name, '', counts, undefined, { prompt: counts[0] + counts[2] + counts[3] })
}

export async function foldOpencode(group: Group, databases: Map<string, SqliteDatabase>): Promise<UsageCacheEntry> {
  const entry = blankEntry(group, OPENCODE_PROVIDER)
  const sessionId = group.sessionId ?? basename(group.main)
  const buckets = new Map<string, UsageBucket>()
  entry.sessionId = sessionId
  const db = databases.get(group.main)
  if (db) {
    const session = db.prepare('SELECT title, directory FROM session WHERE id = ?').get(sessionId) as
      { title?: string; directory?: string } | undefined
    entry.title = str(session?.title)
    entry.cwd = str(session?.directory)
    const rows = db
      .prepare('SELECT data, time_created AS created FROM message WHERE session_id = ?')
      .all(sessionId) as Array<{ data: string; created: number }>
    for (const row of rows) {
      const data = parseJson(row.data)
      if (data) addOpencodeMessage(buckets, entry, data, timeOf(row.created))
    }
  } else {
    for (const file of group.files) {
      const data = parseJson(await readFile(file, 'utf8'))
      if (data) addOpencodeMessage(buckets, entry, data, null)
    }
    // The legacy store keeps each session's title beside its project.
    try {
      // `<data>/storage/message/<session>` → `<data>/storage/session/<project>/<session>.json`
      const sessions = join(dirname(dirname(group.main)), 'session')
      for (const project of await listDir(sessions)) {
        if (!project.dir) continue
        const info = parseJson(
          await readFile(join(sessions, project.name, `${sessionId}.json`), 'utf8').catch(() => ''),
        )
        if (!info) continue
        entry.title = str(info.title)
        entry.cwd = str(info.directory) ?? entry.cwd
        break
      }
    } catch {
      // No session record: the session goes untitled.
    }
  }
  entry.buckets = [...buckets.values()]
  return entry
}

// ── Gemini CLI ───────────────────────────────────────────────────────────────

async function discoverGemini(home: string | undefined, status: UsageSourceStatus): Promise<Group[]> {
  if (!home) return []
  const root = join(home, 'tmp')
  let projects: Array<{ name: string; dir: boolean }>
  try {
    projects = await listDir(root)
  } catch (error) {
    if (!isMissing(error)) status.error = copy.main.usage.usageScan.couldNotRead(root, (error as Error).message)
    return []
  }
  const groups: Group[] = []
  for (const project of projects) {
    if (!project.dir) continue
    const chats = join(root, project.name, 'chats')
    let files: Array<{ name: string; dir: boolean }>
    try {
      files = await listDir(chats)
    } catch {
      continue
    }
    for (const file of files) {
      if (file.dir || !/^session-.*\.jsonl?$/.test(file.name)) continue
      const path = join(chats, file.name)
      const { fp, newest } = await fingerprint([path])
      groups.push({ key: `gemini:${project.name}/${file.name}`, src: 'gemini', files: [path], main: path, fp, newest })
    }
  }
  status.found = groups.length
  return groups
}

/**
 * Fold one Gemini CLI chat recording: a JSON document (`messages`), or the
 * line-per-record form a newer CLI appends to. A reply is a `gemini` message
 * whose `tokens` are `input` (cached part included), `cached`, `output`,
 * `thoughts` (billed as output) and `tool` (prompt tokens a tool's result
 * added). A message rewritten as it streams is counted once, at its largest.
 */
export async function foldGemini(group: Group): Promise<UsageCacheEntry> {
  const entry = blankEntry(group, GEMINI_PROVIDER)
  const replies = new Map<string, { at: number; model: string; counts: number[] }>()
  let anonymous = 0
  const take = (record: Record<string, unknown>): void => {
    entry.sessionId ||= str(record.sessionId) ?? ''
    if (!entry.title && record.type === 'user') {
      const content = record.content
      const text = typeof content === 'string' ? content : Array.isArray(content) ? str(rec(content[0])?.text) : null
      entry.title = text?.split('\n')[0]?.slice(0, 120) || null
    }
    if (record.type !== 'gemini') return
    const tokens = rec(record.tokens)
    const at = timeOf(record.timestamp)
    if (!tokens || at === null) return
    const input = num(tokens.input) + num(tokens.tool)
    const cached = Math.min(input, num(tokens.cached))
    const counts = [input - cached, num(tokens.output) + num(tokens.thoughts), cached, 0, input]
    const key = str(record.id) ?? `anon:${anonymous++}`
    const known = replies.get(key)
    if (known)
      for (let index = 0; index < 5; index += 1) known.counts[index] = Math.max(known.counts[index]!, counts[index]!)
    else replies.set(key, { at, model: str(record.model) ?? 'gemini', counts })
  }
  if (group.main.endsWith('.jsonl')) {
    await forEachLine(
      group.main,
      () => true,
      (line) => {
        const record = parseJson(line)
        if (record) take(record)
      },
    )
  } else {
    const document = parseJson(await readFile(group.main, 'utf8'))
    entry.sessionId = str(document?.sessionId) ?? ''
    for (const message of Array.isArray(document?.messages) ? document.messages : []) {
      const record = rec(message)
      if (record) take(record)
    }
  }
  // Newer CLIs name the project folder and record its root beside the chats.
  entry.cwd = str(await readFile(join(dirname(dirname(group.main)), '.project_root'), 'utf8').catch(() => null))
  const buckets = new Map<string, UsageBucket>()
  for (const { at, model, counts } of replies.values()) {
    addUsage(buckets, at, model, '', [counts[0]!, counts[1]!, counts[2]!, counts[3]!, 1, 0], undefined, {
      prompt: counts[4]!,
    })
  }
  if (!entry.sessionId) entry.sessionId = basename(group.main).replace(/\.jsonl?$/, '')
  entry.buckets = [...buckets.values()]
  return entry
}

// ── Grok ─────────────────────────────────────────────────────────────────────

/** Grok keeps a folder per session under a folder per working directory, `<cwd encoded>/<session>/`. */
async function discoverGrok(home: string | undefined, status: UsageSourceStatus): Promise<Group[]> {
  if (!home) return []
  const root = join(home, 'sessions')
  let folders: Array<{ name: string; dir: boolean }>
  try {
    folders = await listDir(root)
  } catch (error) {
    if (!isMissing(error)) status.error = copy.main.usage.usageScan.couldNotRead(root, (error as Error).message)
    return []
  }
  const groups: Group[] = []
  for (const folder of folders) {
    if (!folder.dir) continue
    let sessions: Array<{ name: string; dir: boolean }>
    try {
      sessions = await listDir(join(root, folder.name))
    } catch {
      continue
    }
    for (const session of sessions) {
      if (!session.dir) continue
      const path = join(root, folder.name, session.name, 'updates.jsonl')
      const { fp, newest } = await fingerprint([path])
      // Only the session summary, no turns: nothing to count.
      if (fp === '0|') continue
      groups.push({ key: `grok:${folder.name}/${session.name}`, src: 'grok', files: [path], main: path, fp, newest })
    }
  }
  status.found = groups.length
  return groups
}

const GROK_TICKS_PER_USD = 1e10

/**
 * Fold one Grok session's `updates.jsonl`: each `turn_completed` update's
 * usage, per model when it breaks the turn down by model (`modelUsage`).
 * `inputTokens` includes the cached part; `costUsdTicks` is Grok's own price
 * in ten-billionths of a dollar.
 */
export async function foldGrok(group: Group): Promise<UsageCacheEntry> {
  const entry = blankEntry(group, GROK_PROVIDER)
  const sessionDir = dirname(group.main)
  entry.sessionId = basename(sessionDir)
  entry.cwd = decodeSegment(basename(dirname(sessionDir)))
  const summary = parseJson(await readFile(join(sessionDir, 'summary.json'), 'utf8').catch(() => ''))
  entry.title = str(summary?.session_summary)?.split('\n')[0]?.slice(0, 120) ?? null
  const fallbackModel = str(summary?.current_model_id) ?? 'grok'
  const buckets = new Map<string, UsageBucket>()
  const seen = new Set<string>()
  const add = (at: number, model: string, usage: Record<string, unknown>): void => {
    const input = num(usage.inputTokens)
    const cached = Math.min(input, num(usage.cachedReadTokens))
    const written = Math.min(input - cached, num(usage.cacheCreationTokens))
    addUsage(buckets, at, model, '', [
      input - cached - written,
      num(usage.outputTokens),
      cached,
      written,
      1,
      num(usage.costUsdTicks) / GROK_TICKS_PER_USD,
    ])
  }
  await forEachLine(group.main, GROK_TURN, (line) => {
    const record = parseJson(line)
    const params = rec(record?.params)
    const update = rec(params?.update)
    const usage = rec(update?.usage)
    if (!record || !update || !usage || update.sessionUpdate !== 'turn_completed') return
    const at = timeOf(rec(params?._meta)?.agentTimestampMs) ?? timeOf(record.timestamp)
    if (at === null) return
    const turn = str(update.promptId) ?? str(params?.promptId) ?? str(record.prompt_id)
    if (turn) {
      if (seen.has(turn)) return
      seen.add(turn)
    }
    const perModel = Object.entries(rec(usage.modelUsage) ?? {})
    if (perModel.length === 0) return add(at, str(usage.model) ?? fallbackModel, usage)
    for (const [model, value] of perModel) {
      const modelUsage = rec(value)
      if (modelUsage) add(at, model, modelUsage)
    }
  })
  entry.buckets = [...buckets.values()]
  return entry
}

// ── Which repository a folder belongs to ─────────────────────────────────────

/**
 * The git root of `start`, with a linked worktree (`.git` is a file naming
 * `<repo>/.git/worktrees/<name>`) followed back to the repository it belongs
 * to, so a session in a worktree is attributed to the project. Null when no
 * repository contains it (or the folder is gone).
 */
export async function repositoryRoot(start: string): Promise<string | null> {
  let dir = start
  for (let depth = 0; depth < 16 && dir; depth += 1) {
    let git: 'dir' | string | null = null
    try {
      const info = await stat(join(dir, '.git'))
      git = info.isDirectory() ? 'dir' : (await readFile(join(dir, '.git'), 'utf8')).slice(0, 1000)
    } catch {
      git = null
    }
    if (git === 'dir') return dir
    if (typeof git === 'string') {
      const gitdir = /gitdir:\s*(.+)/.exec(git)?.[1]?.trim()
      const main = gitdir ? /^(.*)[\\/]\.git[\\/](?:worktrees|modules)[\\/]/.exec(gitdir)?.[1] : undefined
      return main ?? dir
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

// ── The scan ─────────────────────────────────────────────────────────────────

export type UsageScanHooks = {
  onEntry: (entry: UsageCacheEntry) => void
  yieldEveryBytes?: number
  shouldStop?: () => boolean
  /**
   * Fold only one part of the changed groups, `index` of `count`, so several
   * scans can share a first read of everything between them. Each part finds
   * the same groups and answers the same `removed`.
   */
  part?: { index: number; count: number }
  /**
   * The sessions that the cache holds with a note of where their logs were
   * read to, by group key, so that a log which grew is read from there.
   */
  known?: Readonly<Record<string, UsageCacheEntry>>
}

/** Which of `count` parts a group falls in, by its key. */
function partOf(key: string, count: number): number {
  let hash = 5381
  for (let index = 0; index < key.length; index += 1) hash = (hash * 33 + key.charCodeAt(index)) >>> 0
  return hash % count
}

/**
 * Scan everything. `previous` maps each group key to the fingerprint the cache
 * holds; groups whose fingerprint still matches are not read. Changed entries
 * go to `onEntry` as they are folded, newest work first, so the caller keeps
 * its memory flat.
 */
export async function runUsageScan(
  roots: UsageScanRoots,
  previous: Readonly<Record<string, string>>,
  hooks: UsageScanHooks,
): Promise<UsageScanResult> {
  const status: Record<UsageSourceId, UsageSourceStatus> = {
    studio: { id: 'studio', found: 0, error: null },
    'claude-code': { id: 'claude-code', found: 0, error: null },
    codex: { id: 'codex', found: 0, error: null },
    opencode: { id: 'opencode', found: 0, error: null },
    gemini: { id: 'gemini', found: 0, error: null },
    grok: { id: 'grok', found: 0, error: null },
  }
  // OpenCode's databases stay open for the scan, so each session is one query.
  const databases = new Map<string, SqliteDatabase>()
  try {
    return await scanGroups(roots, previous, hooks, status, databases)
  } finally {
    for (const db of databases.values()) {
      try {
        db.close()
      } catch {
        // Already closed.
      }
    }
  }
}

async function scanGroups(
  roots: UsageScanRoots,
  previous: Readonly<Record<string, string>>,
  hooks: UsageScanHooks,
  status: Record<UsageSourceId, UsageSourceStatus>,
  databases: Map<string, SqliteDatabase>,
): Promise<UsageScanResult> {
  const groups = [
    ...(await discoverClaude(roots.claudeProjects, status['claude-code'])),
    ...(await discoverCodex(roots.codexHome, status.codex)),
    ...(await discoverOpencode(roots.opencodeData, status.opencode, databases)),
    ...(await discoverGemini(roots.geminiHome, status.gemini)),
    ...(await discoverGrok(roots.grokHome, status.grok)),
    ...(await discoverStudio(roots.studioDirs, roots.studioDatabase, status.studio, databases)),
  ]
  const present = new Set(groups.map((group) => group.key))
  const removed = Object.keys(previous).filter((key) => !present.has(key))
  const part = hooks.part
  const changed = groups
    .filter((group) => previous[group.key] !== group.fp)
    .filter((group) => !part || partOf(group.key, part.count) === part.index)
    .sort((a, b) => b.newest - a.newest)
  const dirsByChat = new Map(roots.studioDirs.map((dir) => [dir.chatKey, dir]))
  const codexNames = changed.some((group) => group.src === 'codex')
    ? await codexTitles(roots.codexHome)
    : new Map<string, string>()
  const repoRoots = new Map<string, Promise<string | null>>()
  let folded = 0
  for (const group of changed) {
    if (hooks.shouldStop?.()) break
    try {
      let entry: UsageCacheEntry
      const known = hooks.known?.[group.key]
      if (group.src === 'claude-code') entry = await foldClaude(group, hooks.yieldEveryBytes, known)
      else if (group.src === 'codex') {
        entry = await foldCodex(group, hooks.yieldEveryBytes, known)
        entry.title = codexNames.get(entry.sessionId) ?? entry.title
      } else if (group.src === 'opencode') entry = await foldOpencode(group, databases)
      else if (group.src === 'gemini') entry = await foldGemini(group)
      else if (group.src === 'grok') entry = await foldGrok(group)
      else {
        const dir = dirsByChat.get(group.sessionId ?? '')
        const db = roots.studioDatabase ? databases.get(roots.studioDatabase) : undefined
        if (!dir || !db) continue
        entry = await foldStudio(group, dir, db)
      }
      if (entry.cwd && entry.src !== 'studio') {
        let root = repoRoots.get(entry.cwd)
        if (!root) {
          root = repositoryRoot(entry.cwd)
          repoRoots.set(entry.cwd, root)
        }
        entry.repoRoot = await root
      }
      hooks.onEntry(entry)
      folded += 1
    } catch {
      // A file that vanished or could not be read mid-scan is retried next time.
    }
  }
  return { sources: Object.values(status), groups: groups.length, changed: folded, removed }
}
