import type { ConversationJsonValue, ConversationToolKind } from './tool-types.js'
import { commandReadFiles } from './commandLabel.js'
import { presentedToolKind } from './presentation.js'

// The steps of a chat that used its project's knowledge base (owner ruling
// 2026-12-03): a read of a file inside the knowledge folder, or a call to the
// knowledge base's MCP server. The machine that runs the chat marks them as
// each step starts (`knowledge` on `tool_started`), because only it knows
// where the knowledge base is for that chat, the folder the agent works in and
// its home folder. Each runtime names a path its own way (absolute, relative to
// the agent's folder, from `~`), so it is resolved there, once. Every view
// then reads the mark as it is: a run of reads is one row, "Read 3 files from
// the knowledge base", that opens to the files; a search is the question it
// asked and the sources it got back.

/** A file a step read from the knowledge base. */
export type ConversationKnowledgeFile = {
  /** The file, absolute, on the machine that ran the chat. */
  path: string
  /** Where it is inside the knowledge base, `/`-separated: what a row lists. */
  name: string
}

/** A step marked as the knowledge base's, as `tool_started` carries it in `knowledge`. */
export type ConversationKnowledgeStep =
  | { kind: 'read'; files: ConversationKnowledgeFile[] }
  /** A call to the knowledge base's MCP server: its question and sources are read off the call itself. */
  | { kind: 'search' }

/** A chat's knowledge base, as its steps are matched against it. */
export type KnowledgeStepMatch = {
  /** The folder it is in, absolute: a folder, or a repository's local copy. */
  folder?: string
  /** Its MCP server: the id a chat starts it under, and the name it is shown by. */
  server?: { id: string; name: string }
}

/** A step as it starts: what `tool_started` says of it. */
export type KnowledgeStepTool = {
  name: string
  kind?: ConversationToolKind
  input?: ConversationJsonValue
  serverName?: string
}

/** Where the agent runs: what a path it names is read against. */
export type KnowledgeStepPlace = { cwd: string; home?: string }

const MAX_FILES = 50

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

// ── Paths, by how they are written ──────────────────────────────────────────
// No Node `path`: the chat's machine may be Windows while this runs anywhere,
// and the phone reads these modules too.

function isAbsolute(path: string): boolean {
  return path.startsWith('/') || path.startsWith('\\\\') || /^[A-Za-z]:[\\/]/u.test(path)
}

/** `path` with its `.` and `..` taken and its separators made `/`, or null when it climbs out of its root. */
function normalize(path: string): string | null {
  const unified = path.replace(/\\/gu, '/')
  const root = /^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/?|\/)/u.exec(unified)?.[0] ?? ''
  const parts: string[] = []
  for (const part of unified.slice(root.length).split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(part)
  }
  return `${root.endsWith('/') || !root ? root : `${root}/`}${parts.join('/')}`
}

/** A path a step named, absolute: `~` from `home`, a relative one from `cwd`, a `file:` URI as its path. */
export function resolveStepPath(raw: string, place: KnowledgeStepPlace): string | null {
  let path = raw.trim()
  if (!path || path.includes('\0')) return null
  if (/^file:\/\//iu.test(path)) {
    try {
      path = decodeURIComponent(path.replace(/^file:\/\/(?:localhost)?/iu, ''))
    } catch {
      return null
    }
    // `file:///C:/notes` names `C:/notes`.
    if (/^\/[A-Za-z]:\//u.test(path)) path = path.slice(1)
  }
  if (path === '~' || path.startsWith('~/') || path.startsWith('~\\')) {
    if (!place.home) return null
    path = `${place.home.replace(/[\\/]+$/u, '')}${path.slice(1)}`
  } else if (!isAbsolute(path)) {
    if (!place.cwd) return null
    path = `${place.cwd.replace(/[\\/]+$/u, '')}/${path}`
  }
  return normalize(path)
}

/** Where `path` is inside `folder`, `/`-separated, or null when it is not inside it. */
export function pathInsideFolder(folder: string, path: string): string | null {
  const root = normalize(folder)
  const file = normalize(path)
  if (!root || !file) return null
  // Windows paths name one file in any case; elsewhere `Notes` and `notes`
  // may be two folders, so case is told apart there.
  const windows = /^(?:[A-Za-z]:\/|\/\/)/u.test(root)
  const key = (value: string) => (windows ? value.toLowerCase() : value)
  const rootKey = key(root.replace(/\/+$/u, ''))
  if (!key(file).startsWith(`${rootKey}/`)) return null
  return file.slice(rootKey.length + 1) || null
}

// ── Which steps are the knowledge base's ────────────────────────────────────

// The names a file-reading step's input gives its file under, across the
// runtimes: Claude Code's `file_path`, Codex's `path`, and ACP agents' own
// (`absolute_path`, `filePath`, `target_file`), with ACP's `locations`.
const PATH_KEYS = ['file_path', 'path', 'filePath', 'absolute_path', 'absolutePath', 'target_file', 'file', 'uri']

function readPaths(input: Record<string, unknown>): string[] {
  for (const key of PATH_KEYS) {
    const value = text(input[key])
    if (value) return [value]
  }
  const locations = Array.isArray(input.locations) ? input.locations : []
  return locations.map((location) => text(record(location).path)).filter(Boolean)
}

// An MCP server's name as a runtime spells it inside a tool's name: Claude
// Code replaces what is not a letter, digit, `_` or `-` with `_`.
function spelled(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/gu, '_').toLowerCase()
}

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * Whether a step is a call to `server`, under any runtime's spelling of it:
 * the server name the provider reported beside it, `mcp__<id>__<tool>`
 * (Claude Code, Codex), `<id>_<tool>` or `<id>.<tool>` (ACP agents that name
 * a server's tools after it), or a title that names the server in brackets,
 * `search (docs MCP Server)`.
 */
export function isKnowledgeServerStep(
  tool: Pick<KnowledgeStepTool, 'name' | 'serverName'>,
  server: { id: string; name: string },
): boolean {
  const names = [server.id, server.name].map((value) => value.trim()).filter(Boolean)
  if (!names.length) return false
  // The server the provider named beside the call decides it alone.
  const reported = text(tool.serverName).toLowerCase()
  if (reported) return names.some((name) => name.toLowerCase() === reported || spelled(name) === spelled(reported))
  const name = text(tool.name)
  // `mcp__<server>__<tool>`, the server as written: an id may hold a dot.
  const wire = /^mcp__(.+?)__./iu.exec(name)?.[1]
  if (wire) return names.some((candidate) => spelled(candidate) === spelled(wire))
  return names.some((candidate) => {
    const id = escape(candidate)
    return new RegExp(`^${id}[_.:/]\\S`, 'iu').test(name) || new RegExp(`\\(${id}(?: MCP Server)?\\)`, 'iu').test(name)
  })
}

/**
 * Whether a step that is starting is the knowledge base's, and what of it a
 * view lists: the files a read took from the knowledge folder, every one of
 * them inside it (a command that also reads a file outside it is an ordinary
 * step), or a call to its MCP server. Null for any other step.
 */
export function classifyKnowledgeStep(
  tool: KnowledgeStepTool,
  knowledge: KnowledgeStepMatch,
  place: KnowledgeStepPlace,
): ConversationKnowledgeStep | null {
  if (knowledge.server && isKnowledgeServerStep(tool, knowledge.server)) return { kind: 'search' }
  const folder = knowledge.folder
  if (!folder) return null
  const kind = presentedToolKind(tool)
  const input = record(tool.input)
  let named: string[] = []
  let cwd = place.cwd
  if (kind === 'file_read') named = readPaths(input)
  else if (kind === 'command') {
    // Only a command that does nothing but read: one that also writes, or
    // runs something after the read, is a command, whose row opens to it.
    const command = text(input.command) || text(input.cmd)
    named = (command ? commandReadFiles(command) : null) ?? []
    // Codex says where the command ran.
    cwd = text(input.cwd) || place.cwd
  }
  if (!named.length || named.length > MAX_FILES) return null
  const files: ConversationKnowledgeFile[] = []
  for (const raw of named) {
    const path = resolveStepPath(raw, { ...place, cwd })
    const name = path ? pathInsideFolder(folder, path) : null
    if (!path || !name) return null
    if (!files.some((file) => file.path === path)) files.push({ path, name })
  }
  return { kind: 'read', files }
}

/** The mark a `tool_started` payload carries, when it is well formed. */
export function readKnowledgeStep(value: unknown): ConversationKnowledgeStep | undefined {
  const step = record(value)
  if (step.kind === 'search') return { kind: 'search' }
  if (step.kind !== 'read' || !Array.isArray(step.files)) return undefined
  const files = step.files.flatMap((entry): ConversationKnowledgeFile[] => {
    const file = record(entry)
    const path = text(file.path)
    const name = text(file.name)
    return path && name ? [{ path, name }] : []
  })
  return files.length ? { kind: 'read', files: files.slice(0, MAX_FILES) } : undefined
}

// ── What a search asked and what it found ───────────────────────────────────

const QUESTION_KEYS = ['question', 'query', 'q', 'search', 'prompt', 'text', 'input', 'term', 'keywords']

/**
 * What a call to the knowledge base's server asked: its question, under the
 * name the server's tool gives it, else the only words it was sent.
 */
export function knowledgeSearchQuestion(input: ConversationJsonValue | undefined): string {
  if (typeof input === 'string') return input.replace(/\s+/gu, ' ').trim()
  const fields = record(input)
  for (const key of QUESTION_KEYS) {
    const value = fields[key]
    if (typeof value === 'string' && value.trim()) return value.replace(/\s+/gu, ' ').trim()
    if (Array.isArray(value) && value.every((item) => typeof item === 'string') && value.length)
      return value.join(' ').trim()
  }
  const words = Object.values(fields).filter((value): value is string => typeof value === 'string' && !!value.trim())
  return words.length === 1 ? words[0]!.replace(/\s+/gu, ' ').trim() : ''
}

const MAX_SOURCES = 100
const MAX_SOURCE_LENGTH = 300
// What a source is called in a server's answer, most telling first: a file's
// path reads better than its title, a title better than a bare id.
const SOURCE_KEYS = ['path', 'filePath', 'file_path', 'file', 'source', 'document', 'uri', 'url', 'title', 'name']
// Where an answer keeps its list of sources.
const LIST_KEYS = [
  'sources',
  'results',
  'documents',
  'hits',
  'matches',
  'items',
  'chunks',
  'references',
  'citations',
  'data',
  'content',
  'structuredContent',
]

function sourceName(value: string): string {
  let name = value.trim()
  if (/^file:\/\//iu.test(name)) {
    try {
      name = decodeURIComponent(name.replace(/^file:\/\/(?:localhost)?/iu, ''))
    } catch {
      /* Shown as written. */
    }
  }
  return name.length > MAX_SOURCE_LENGTH ? `${name.slice(0, MAX_SOURCE_LENGTH - 1)}…` : name
}

/**
 * The sources a call to the knowledge base's server returned, as it named
 * them, in order and once each. MCP's own shapes are read first (a
 * `resource_link`, an embedded `resource`, a text block holding JSON), then a
 * JSON answer's list of results by the names servers give them, then, for an
 * answer cut short or written as prose, the `"path": "…"` pairs, the
 * `Source: …` lines and the links in its text. Empty when it names none.
 */
export function knowledgeSearchSources(output: unknown): string[] {
  const found: string[] = []
  const add = (value: unknown) => {
    const name = typeof value === 'string' ? sourceName(value) : ''
    if (name && !found.includes(name) && found.length < MAX_SOURCES) found.push(name)
  }
  const fromText = (value: string, depth: number) => {
    const trimmed = value.trim()
    if (/^[[{]/u.test(trimmed)) {
      try {
        walk(JSON.parse(trimmed), depth + 1, false)
        return
      } catch {
        /* Cut short, or not JSON after all: read as text. */
      }
    }
    for (const match of trimmed.matchAll(/"(?:path|filePath|file_path|file|source|uri|url)"\s*:\s*"([^"\n]+)"/giu))
      add(match[1])
    for (const match of trimmed.matchAll(
      /^[ \t]*(?:[-*][ \t]*)?(?:sources?|path|file|url|uri)[ \t]*[:=][ \t]*(\S.*)$/gimu,
    ))
      add(match[1])
    for (const match of trimmed.matchAll(/\[[^\]\n]*\]\(([^)\s]+)\)/gu)) add(match[1])
  }
  const walk = (value: unknown, depth: number, listed: boolean) => {
    if (depth > 6 || found.length >= MAX_SOURCES) return
    if (typeof value === 'string') {
      if (listed && !/\s/u.test(value.trim())) add(value)
      else fromText(value, depth)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1, true)
      return
    }
    const fields = record(value)
    if (!Object.keys(fields).length) return
    if (fields.type === 'text' && typeof fields.text === 'string') return fromText(fields.text, depth)
    if (fields.type === 'resource_link') return add(text(fields.uri) || text(fields.name))
    if (fields.type === 'resource') return add(text(record(fields.resource).uri))
    if (listed) {
      const named = SOURCE_KEYS.map((key) => fields[key]).find((field) => typeof field === 'string' && field.trim())
      if (named) return add(named)
      const nested = SOURCE_KEYS.map((key) => record(fields[key])).find((field) => Object.keys(field).length)
      if (nested) return walk(nested, depth + 1, true)
    }
    for (const key of LIST_KEYS) if (fields[key] !== undefined) walk(fields[key], depth + 1, key !== 'content')
  }
  walk(output, 0, false)
  return found
}
