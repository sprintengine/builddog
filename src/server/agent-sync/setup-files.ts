import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { lstat, mkdir, readdir, readFile, realpath, rm, rmdir, stat } from 'node:fs/promises'
import { dirname, sep } from 'node:path'

import {
  AGENT_SYNC_MAX_SETUP_BYTES,
  AGENT_SYNC_MAX_SETUP_FILES,
  isAgentSyncSetupPath,
  type AgentSyncHolds,
  type AgentSyncSetupFile,
} from '../../../packages/studio-protocol/src/agent-sync'
import {
  AGENT_STATE_TOML_END,
  AGENT_STATE_TOML_START,
  keepAgentStateRegistration,
  withoutAgentStateRegistration,
} from '../../main/agent-state'
import { MANAGED_SKILL_MANIFEST_FILE } from '../../main/builtin-skills'
import { MANAGED_END, MANAGED_START } from '../../main/mcp-config-service'
import {
  STUDIO_PLUGIN_MARKETPLACE_NAME,
  STUDIO_PLUGIN_SOURCE_ID,
  studioClaudePluginKey,
} from '../../main/skills/studio-plugin'
import { copy } from '../../shared/copy'
import { STUDIO_MCP_SERVER_ID } from '../../shared/product-identity'
import type { AgentConfigContext } from '../platform/agent-config-dirs'
import { writeFileAtomic } from '../platform/atomic-file'
import { onDisk, partOf, type SetupFileShape, type SetupPart, type SyncRuntime } from './runtime-setups'
import { errorMessage } from '../../shared/errors'
import { isRecord } from '../../shared/records'

// A runtime's setup as files: read from its folder in BuildDog's setup,
// offered to another machine or to a chat's container, and written back.
//
// Offering takes BuildDog's own entries out, because each machine writes its
// own: the hooks and status line that report an agent's state, the MCP server
// that reaches this BuildDog (its address is this machine's), the plugin and
// marketplace of BuildDog's own, and the skills that a launch copies in.
// Applying puts this machine's own back beside what arrived, so a running
// agent keeps them, and keeps the parts of a file that belong to this machine
// alone: the rest of Claude's `.claude.json`, and the trusted projects in
// Codex's `config.toml`.
//
// A full path that names the sending machine's home folder is written with
// this machine's home folder when it is applied, in either slash style. The
// checksum reads the machine's own home folder as one token, so the same
// setup on two homes has the same checksum, and a setup taken from another
// machine does not come back as a change of its own.

/** One file of a setup on this machine, as it is offered. */
export type SetupFile = { path: string; bytes: Buffer; executable: boolean }

/** A runtime's setup as this machine holds it now. */
export type SetupRead =
  | {
      ok: true
      files: SetupFile[]
      holds: AgentSyncHolds
      ownSkills: Set<string>
      /**
       * The paths in the setup that say nothing about what is there: symbolic
       * links, which are not followed, and what could not be read just now. A
       * file that is only unreadable must never pass for a deleted one.
       */
      links: string[]
    }
  | { ok: false; tooLarge: true }

const SKIPPED_NAMES = new Set(['.DS_Store', 'Thumbs.db', '.git'])
/** How deep a folder of a setup is walked: deeper than any skill needs, and a stop for a link back up. */
const MAX_DEPTH = 16
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function textOf(bytes: Uint8Array): string | null {
  try {
    return UTF8.decode(bytes)
  } catch {
    return null
  }
}

/** The JSON object a file's text holds, or null for anything else. */
export function parseObject(text: string | null): Record<string, unknown> | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

// ── Home folders ─────────────────────────────────────────────────────────────

type Style = 'forward' | 'back' | 'json'

function looksWindows(home: string): boolean {
  return /^[A-Za-z]:[\\/]/u.test(home) || home.includes('\\')
}

function inStyle(home: string, style: Style): string {
  if (!looksWindows(home)) return home
  const back = home.replace(/\//gu, '\\')
  if (style === 'forward') return home.replace(/\\/gu, '/')
  return style === 'back' ? back : back.replace(/\\/gu, '\\\\')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * Each way a home folder is written in a file: as itself, and for a Windows
 * home with forward slashes and with the backslashes a JSON string doubles.
 * Longest first, so a doubled form is not read as two single ones.
 */
function homeForms(home: string): Array<{ form: string; style: Style }> {
  const styles: Style[] = looksWindows(home) ? ['json', 'back', 'forward'] : ['forward']
  const seen = new Set<string>()
  return styles
    .map((style) => ({ form: inStyle(home, style), style }))
    .filter(({ form }) => form.length > 1 && !seen.has(form) && Boolean(seen.add(form)))
    .sort((a, b) => b.form.length - a.form.length)
}

/** Every place that a text names `home` as a whole folder, swapped for what `swap` gives for its style. */
function swapHome(text: string, home: string, swap: (style: Style) => string): string {
  let out = text
  for (const { form, style } of homeForms(home)) {
    const pattern = new RegExp(`(?<![A-Za-z0-9_.\\-/\\\\])${escapeRegExp(form)}(?![A-Za-z0-9_.\\-])`, 'gu')
    out = out.replace(pattern, () => swap(style))
  }
  return out
}

/** A file's bytes with the sending machine's home folder written as this machine's. Bytes that are not text stay as they are. */
export function rewriteHome(bytes: Buffer, from: string, to: string): Buffer {
  if (from === to) return bytes
  const text = textOf(bytes)
  if (text === null) return bytes
  const next = swapHome(text, from, (style) => inStyle(to, style))
  return next === text ? bytes : Buffer.from(next, 'utf8')
}

/**
 * The checksum of a setup: over its files in order of path, each with its
 * path and its bytes, where text reads this machine's home folder as one
 * token. Whether a file may be run is left out, so a change of that alone does
 * not sync.
 */
export function setupChecksum(files: readonly SetupFile[], home: string): string {
  const hash = createHash('sha256')
  for (const entry of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const text = textOf(entry.bytes)
    const body =
      text === null
        ? entry.bytes
        : Buffer.from(
            swapHome(text, home, () => '\u0000~\u0000'),
            'utf8',
          )
    // The executable bit is left out: Windows has none to report, and a Mac that took a setup from it would
    // otherwise read back another setup than the one it took.
    hash.update(`${entry.path}\u0000${body.length}\u0000`)
    hash.update(body)
  }
  return hash.digest('hex')
}

// ── Shapes ───────────────────────────────────────────────────────────────────

// BuildDog's own blocks in a TOML config: its MCP server, and the hooks that
// report an agent's state.
const OWN_BLOCKS = [
  { start: MANAGED_START, end: MANAGED_END },
  { start: AGENT_STATE_TOML_START, end: AGENT_STATE_TOML_END },
]

/** The blocks that BuildDog manages in a TOML file, found by their markers. */
function managedBlocks(text: string): string[] {
  const found: string[] = []
  for (const pair of OWN_BLOCKS) {
    const pattern = new RegExp(`${escapeRegExp(pair.start)}[\\s\\S]*?${escapeRegExp(pair.end)}`, 'gu')
    for (const match of text.matchAll(pattern)) found.push(match[0])
  }
  return found
}

const TABLE = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/u

/** A TOML text cut at its table headers: what comes before the first, then each table with its lines. */
function tomlSections(text: string): { preamble: string; tables: Array<{ name: string; text: string }> } {
  const lines = text.split('\n')
  const preamble: string[] = []
  const tables: Array<{ name: string; lines: string[] }> = []
  for (const line of lines) {
    const header = TABLE.exec(line)
    if (header) tables.push({ name: header[1]!, lines: [line] })
    else if (tables.length > 0) tables[tables.length - 1]!.lines.push(line)
    else preamble.push(line)
  }
  return {
    preamble: preamble.join('\n'),
    tables: tables.map((table) => ({ name: table.name, text: table.lines.join('\n') })),
  }
}

function isProjectsTable(name: string): boolean {
  return name === 'projects' || name.startsWith('projects.')
}

/** A text with no run of blank lines longer than one, and one newline at its end. */
function tidy(text: string): string {
  const trimmed = text
    .replace(/\n{3,}/gu, '\n\n')
    .replace(/^\n+/u, '')
    .trimEnd()
  return trimmed ? `${trimmed}\n` : ''
}

/** A TOML config without BuildDog's blocks and the trusted projects: what is offered. */
function tomlOffered(text: string): string {
  let rest = text
  for (const block of managedBlocks(text)) rest = rest.replace(block, '')
  const { preamble, tables } = tomlSections(rest)
  return tidy([preamble, ...tables.filter((table) => !isProjectsTable(table.name)).map((t) => t.text)].join('\n'))
}

/** The parts of this machine's TOML config that stay on it: the trusted projects, and BuildDog's blocks. */
function tomlKept(text: string): string[] {
  const blocks = managedBlocks(text)
  let rest = text
  for (const block of blocks) rest = rest.replace(block, '')
  const projects = tomlSections(rest).tables.filter((table) => isProjectsTable(table.name))
  return [...projects.map((table) => table.text.trimEnd()), ...blocks.map((block) => block.trimEnd())]
}

/** Take `key` out of the record at `record[at]`, and that record too when this left it empty. */
function dropFrom(record: Record<string, unknown>, at: string, key: string): void {
  const inner = record[at]
  if (!isRecord(inner) || !(key in inner)) return
  delete inner[key]
  if (Object.keys(inner).length === 0) delete record[at]
}

/** Put this machine's `local[at][key]` into `record[at]`, when this machine has one. */
function keepFrom(
  record: Record<string, unknown>,
  local: Record<string, unknown> | null,
  at: string,
  key: string,
): void {
  const value = local && isRecord(local[at]) ? (local[at] as Record<string, unknown>)[key] : undefined
  if (value === undefined) return
  const inner = isRecord(record[at]) ? (record[at] as Record<string, unknown>) : {}
  inner[key] = value
  record[at] = inner
}

/**
 * A shaped file's text as it is offered, or null when nothing of it is
 * offered (it is all BuildDog's, or this machine's alone).
 */
export function offeredText(shape: SetupFileShape, text: string): string | null {
  switch (shape) {
    case 'toml-config': {
      const offered = tomlOffered(text)
      return offered || null
    }
    case 'claude-state': {
      const servers = parseObject(text)?.mcpServers
      if (!isRecord(servers)) return null
      const { [STUDIO_MCP_SERVER_ID]: _own, ...rest } = servers
      return Object.keys(rest).length > 0 ? json({ mcpServers: rest }) : null
    }
    default: {
      const parsed = parseObject(
        shape === 'claude-settings' ? withoutAgentStateRegistration(text, 'settings-json') : text,
      )
      // A file that does not read as JSON is the person's as it is.
      if (!parsed) return text
      const before = JSON.stringify(parsed)
      if (shape === 'claude-settings') {
        dropFrom(parsed, 'enabledPlugins', studioClaudePluginKey())
        dropFrom(parsed, 'extraKnownMarketplaces', STUDIO_PLUGIN_MARKETPLACE_NAME)
      } else dropFrom(parsed, 'mcp', STUDIO_MCP_SERVER_ID)
      if (Object.keys(parsed).length === 0) return null
      const unchanged = JSON.stringify(parsed) === before
      if (shape === 'claude-settings')
        return unchanged ? withoutAgentStateRegistration(text, 'settings-json') : json(parsed)
      return unchanged ? text : json(parsed)
    }
  }
}

/**
 * A shaped file as this machine writes it once a setup is applied: what
 * arrived (null when the other machine has none), with this machine's own
 * parts kept from `local`. Null when nothing is left to write.
 */
export function appliedText(shape: SetupFileShape, incoming: string | null, local: string | null): string | null {
  // What arrived is read as an offer again, so another machine can never set
  // what stays on each machine, such as which folders are trusted here.
  const offered = incoming === null ? null : offeredText(shape, incoming)
  switch (shape) {
    case 'toml-config': {
      const kept = local === null ? [] : tomlKept(local)
      const joined = [offered?.trimEnd() ?? '', ...kept].filter(Boolean).join('\n\n')
      return joined ? `${joined}\n` : null
    }
    case 'claude-state': {
      const state = parseObject(local) ?? {}
      const own = isRecord(state.mcpServers) ? state.mcpServers[STUDIO_MCP_SERVER_ID] : undefined
      const theirs = parseObject(offered)?.mcpServers
      const servers: Record<string, unknown> = isRecord(theirs) ? { ...theirs } : {}
      if (own !== undefined) servers[STUDIO_MCP_SERVER_ID] = own
      if (Object.keys(servers).length > 0) state.mcpServers = servers
      else delete state.mcpServers
      if (local === null && Object.keys(state).length === 0) return null
      return json(state)
    }
    default: {
      const localParsed = parseObject(local)
      const parsed = parseObject(offered)
      if (offered !== null && !parsed) return offered
      const next = parsed ?? {}
      // What arrived, before this machine's own parts are put into it.
      const arrived = JSON.stringify(parsed)
      if (shape === 'claude-settings') {
        keepFrom(next, localParsed, 'enabledPlugins', studioClaudePluginKey())
        keepFrom(next, localParsed, 'extraKnownMarketplaces', STUDIO_PLUGIN_MARKETPLACE_NAME)
        keepAgentStateRegistration(next, localParsed)
      } else keepFrom(next, localParsed, 'mcp', STUDIO_MCP_SERVER_ID)
      if (Object.keys(next).length === 0) return null
      // A file whose own parts were nothing to keep is written as it arrived, byte for byte.
      return offered !== null && JSON.stringify(next) === arrived ? offered : json(next)
    }
  }
}

/** A shaped file of the person's global folder without BuildDog's own entries, as the one-time import takes it. */
function importedGlobal(shape: SetupFileShape, global: string): string {
  switch (shape) {
    case 'toml-config': {
      let rest = global
      for (const block of managedBlocks(global)) rest = rest.replace(block, '')
      return tidy(rest)
    }
    case 'claude-state': {
      const state = parseObject(global)
      // A file that does not read as JSON is the person's as it is.
      if (!state || !isRecord(state.mcpServers)) return global
      dropFrom(state, 'mcpServers', STUDIO_MCP_SERVER_ID)
      return json(state)
    }
    default:
      return offeredText(shape, global) ?? ''
  }
}

/** `under`'s values with `over`'s on top: records are merged key by key, and anything else in `over` wins whole. */
function mergedUnder(under: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...under }
  for (const [key, value] of Object.entries(over)) {
    const below = out[key]
    out[key] = isRecord(below) && isRecord(value) ? mergedUnder(below, value) : value
  }
  return out
}

/**
 * A JSON file of the global folder merged under the one that BuildDog's
 * folder holds already, so that a value already there wins. A local file that
 * does not read as JSON is kept as it is.
 */
export function jsonMergedUnder(global: string, local: string): string {
  const over = parseObject(local)
  if (!over) return local
  const under = parseObject(global)
  return under ? json(mergedUnder(under, over)) : local
}

/**
 * A TOML config of the global folder merged under the one that BuildDog's
 * folder holds already: the local file stays whole, and the global file's
 * top-level keys and tables that it lacks are added. A table of an array
 * (`[[hooks]]`) is added unless the local file has the same one already.
 */
function tomlMergedUnder(global: string, local: string): string {
  const theirs = tomlSections(global)
  const ours = tomlSections(local)
  const ourKeys = new Set(tomlEntries(ours.preamble).map((entry) => entry.key))
  const keys = tomlEntries(theirs.preamble)
    .filter((entry) => !ourKeys.has(entry.key))
    .map((entry) => entry.text)
  const ourNames = new Set(ours.tables.map((table) => table.name))
  const ourTexts = new Set(ours.tables.map((table) => table.text.trim()))
  const tables = theirs.tables.filter((table) =>
    /^\s*\[\[/u.test(table.text) ? !ourTexts.has(table.text.trim()) : !ourNames.has(table.name),
  )
  return tidy([...keys, local.trimEnd(), ...tables.map((table) => table.text.trimEnd())].join('\n\n'))
}

/**
 * The top-level keys of a TOML preamble, each with every line of its value,
 * because a string in triple quotes, an array or an inline table may span
 * several lines.
 */
function tomlEntries(preamble: string): Array<{ key: string; text: string }> {
  const entries: Array<{ key: string; text: string }> = []
  const lines = preamble.split('\n')
  let at = 0
  while (at < lines.length) {
    const key = /^\s*([A-Za-z0-9_.\-"']+)\s*=/u.exec(lines[at]!)?.[1]
    if (!key) {
      at += 1
      continue
    }
    const start = at
    const open = { depth: 0, quote: '' }
    do scanTomlLine(lines[at]!, open)
    while (++at < lines.length && (open.depth > 0 || open.quote.length === 3))
    entries.push({ key, text: lines.slice(start, at).join('\n') })
  }
  return entries
}

/** Follow one line of TOML: which string is still open at its end, and how deep the brackets are. */
function scanTomlLine(line: string, open: { depth: number; quote: string }): void {
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at]!
    if (open.quote) {
      if (open.quote.startsWith('"') && char === '\\') at += 1
      else if (line.startsWith(open.quote, at)) {
        at += open.quote.length - 1
        open.quote = ''
      }
      continue
    }
    if (char === '#') return
    if (char === '"' || char === "'") {
      open.quote = line.startsWith(char.repeat(3), at) ? char.repeat(3) : char
      at += open.quote.length - 1
    } else if (char === '[' || char === '{') open.depth += 1
    else if (char === ']' || char === '}') open.depth -= 1
  }
  // A string in single quotes ends with its line.
  if (open.quote.length === 1) open.quote = ''
}

/**
 * A shaped file as the one-time import writes it into BuildDog's folder: the
 * person's global file without BuildDog's own entries, merged under what
 * BuildDog's folder holds already (`local`), so that nothing already there is
 * lost or changed. Unlike sync, the parts that stay on one machine come too,
 * because the import stays on this machine: all of Claude's `.claude.json`
 * and Codex's trusted projects.
 */
export function importedText(shape: SetupFileShape, global: string, local: string | null): string {
  const theirs = importedGlobal(shape, global)
  if (local === null || !theirs.trim()) return local ?? theirs
  return shape === 'toml-config' ? tomlMergedUnder(theirs, local) : jsonMergedUnder(theirs, local)
}

// ── Reading ──────────────────────────────────────────────────────────────────

/**
 * What the last read of one runtime's setup kept of each file that it read:
 * its size, its times and its inode as it found them, and its bytes. The next
 * read of the setup reads again only the files whose size, times or inode
 * differ, as git's index does, so a check where nothing changed costs one
 * listing and one stat of each file. Held in memory by whoever reads the same
 * setup again and again.
 */
export type SetupFileCache = {
  files: Map<string, CachedFile>
  /** The clock that a file's times are compared with; the real one unless a test says. */
  now: () => number
}

type CachedFile = { size: number; mtimeMs: number; ctimeMs: number; ino: number; bytes: Buffer }

/**
 * A file whose times are this close to the moment that it was read, or later,
 * may change again without its times showing it, so it is read again next
 * time. The bytes of one that has been still for longer are trusted while its
 * size, times and inode are the same.
 */
const UNSETTLED_MS = 2_000

/** A file larger than this is read again at each check rather than held: most of such a file is the machine's own. */
const MAX_CACHED_FILE_BYTES = 1024 * 1024

export function createSetupFileCache(now: () => number = Date.now): SetupFileCache {
  return { files: new Map(), now }
}

/** The files that one read kept: those it reads now, to replace what the cache held. */
type CacheRound = { cache: SetupFileCache; kept: Map<string, CachedFile> }

/**
 * Whether a file may be run. Windows keeps no such bit, so there a file that
 * starts with `#!` is taken for a script that may, and a script that goes
 * through a Windows desktop can still be run on a Mac.
 */
function mayRun(info: Stats, bytes: Buffer): boolean {
  return process.platform === 'win32' ? bytes.subarray(0, 2).toString('latin1') === '#!' : (info.mode & 0o111) !== 0
}

/**
 * A regular file's bytes. For sync a symbolic link is never followed, so sync
 * never reads outside the folder. `follow` reads what a link leads to. With a
 * cache, the bytes that the last read kept are used while the file is the same.
 */
async function readIfFile(
  path: string,
  follow = false,
  round?: CacheRound,
  /** What a stat of the path (or of what its link leads to, with `follow`) just found, so it is not asked twice. */
  found?: Stats,
  /** Told when something is there and could not be read. */
  unreadable?: () => void,
): Promise<{ bytes: Buffer; executable: boolean } | null> {
  try {
    const info = found ?? (await (follow ? stat(path) : lstat(path)))
    if (!info.isFile()) return null
    if (!round) {
      const bytes = await readFile(path)
      return { bytes, executable: mayRun(info, bytes) }
    }
    const known = round.cache.files.get(path)
    if (
      known &&
      known.size === info.size &&
      known.mtimeMs === info.mtimeMs &&
      known.ctimeMs === info.ctimeMs &&
      known.ino === info.ino
    ) {
      round.kept.set(path, known)
      return { bytes: known.bytes, executable: mayRun(info, known.bytes) }
    }
    const bytes = await readFile(path)
    const settled = round.cache.now() - Math.max(info.mtimeMs, info.ctimeMs) > UNSETTLED_MS
    if (settled && bytes.length === info.size && info.size <= MAX_CACHED_FILE_BYTES)
      round.kept.set(path, {
        size: info.size,
        mtimeMs: info.mtimeMs,
        ctimeMs: info.ctimeMs,
        ino: info.ino,
        bytes,
      })
    return { bytes, executable: mayRun(info, bytes) }
  } catch (error) {
    if (!isMissing(error)) unreadable?.()
    return null
  }
}

/** Whether a read failed because nothing is there. */
function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** Whether a skill's folder is one that BuildDog copied in: a launch's copy, or one of BuildDog's own skills. */
async function isOwnSkill(path: string): Promise<boolean> {
  const marker = parseObject(
    await readFile(onDisk(path, MANAGED_SKILL_MANIFEST_FILE, process.platform), 'utf8').catch(() => null),
  )
  if (!marker) return false
  return marker.source === 'builddog-builtin' || marker.sourceId === STUDIO_PLUGIN_SOURCE_ID
}

/** A skill folder's name for a path in a setup's skills folder, or null for a file at its top. */
function skillOf(part: SetupPart, path: string): string | null {
  if (part.kind !== 'folder' || !part.skills) return null
  const parts = path.split('/')
  return parts.length > 2 ? parts[1]! : null
}

class TooLarge extends Error {}

/**
 * A runtime's setup on this machine as it is offered: each listed file that
 * is there, with BuildDog's own entries taken out, and every file in each
 * listed folder but the skills that BuildDog copied in. Past the limits, it is
 * not offered at all.
 *
 * Sync never follows a symbolic link, since the other machine has its own
 * dotfiles to link to. `followLinks` reads what each link leads to when that
 * is a regular file or folder, for a chat's container, which has none of the
 * person's dotfiles. Only a link that leads nowhere is then listed in `links`.
 *
 * With `cache`, a file that is the same as when the last read with that cache
 * read it is not read again (`SetupFileCache`).
 */
export async function readSetup(
  entry: SyncRuntime,
  root: string,
  platform: NodeJS.Platform,
  options: { followLinks?: boolean; cache?: SetupFileCache } = {},
): Promise<SetupRead> {
  const follow = options.followLinks === true
  const round: CacheRound | undefined = options.cache ? { cache: options.cache, kept: new Map() } : undefined
  const files: SetupFile[] = []
  const ownSkills = new Set<string>()
  const links: string[] = []
  let bytes = 0
  const add = (file: SetupFile): void => {
    bytes += file.bytes.length
    if (files.length >= AGENT_SYNC_MAX_SETUP_FILES || bytes > AGENT_SYNC_MAX_SETUP_BYTES) throw new TooLarge()
    files.push(file)
  }

  async function walk(path: string, relative: string, depth: number, seen: Set<string>): Promise<void> {
    if (depth > MAX_DEPTH) return
    // A folder that is a symbolic link is not walked for sync: what it points at is outside the setup.
    const self = await lstat(path).catch(() => null)
    const info = follow && self?.isSymbolicLink() ? await stat(path).catch(() => null) : self
    if (self?.isSymbolicLink() && !info?.isDirectory()) links.push(relative)
    if (!info?.isDirectory()) return
    const real = await realpath(path).catch(() => null)
    if (!real || seen.has(real)) return
    const inner = new Set(seen).add(real)
    const names = await readdir(path).catch((error: unknown) => {
      if (!isMissing(error)) links.push(relative)
      return [] as string[]
    })
    for (const name of names.sort()) {
      if (SKIPPED_NAMES.has(name) || name.includes('.staging-')) continue
      const child = onDisk(path, name, platform)
      const rel = `${relative}/${name}`
      if (!isAgentSyncSetupPath(rel) || !partOf(entry, rel)) continue
      let info = await lstat(child).catch(() => null)
      if (!info) continue
      if (info.isSymbolicLink()) {
        const target = follow ? await stat(child).catch(() => null) : null
        if (!target || !(target.isFile() || target.isDirectory())) {
          links.push(rel)
          continue
        }
        info = target
      }
      if (info.isDirectory()) {
        if (depth === 0 && relative === 'skills' && (await isOwnSkill(child))) {
          ownSkills.add(name)
          continue
        }
        await walk(child, rel, depth + 1, inner)
      } else if (info.isFile()) {
        const read = await readIfFile(child, follow, round, info, () => links.push(rel))
        if (read) add({ path: rel, ...read })
      }
    }
  }

  try {
    for (const part of entry.parts) {
      const path = onDisk(root, part.path, platform)
      if (part.kind === 'folder') {
        await walk(path, part.path, 0, new Set())
        continue
      }
      const read = await readIfFile(path, follow, round, undefined, () => links.push(part.path))
      if (!read) {
        if ((await lstat(path).catch(() => null))?.isSymbolicLink()) links.push(part.path)
        continue
      }
      if (!part.shape) {
        add({ path: part.path, ...read })
        continue
      }
      const text = textOf(read.bytes)
      // A file that does not read, as one that is half written, says nothing about what is in it.
      if (text === null || (part.shape === 'claude-state' && text.trim() && !parseObject(text))) {
        links.push(part.path)
        continue
      }
      const offered = offeredText(part.shape, text)
      if (offered !== null) add({ path: part.path, bytes: Buffer.from(offered, 'utf8'), executable: read.executable })
    }
  } catch (error) {
    if (round) round.cache.files = new Map()
    if (error instanceof TooLarge) return { ok: false, tooLarge: true }
    throw error
  }
  // The files that are no longer there, and those that changed too lately to trust, are dropped.
  if (round) round.cache.files = round.kept
  return { ok: true, files, holds: holdsOf(entry, files), ownSkills, links }
}

/** What a setup holds, counted for its row in Settings. */
function holdsOf(entry: SyncRuntime, files: readonly SetupFile[]): AgentSyncHolds {
  const has = (path: string) => files.find((file) => file.path === path)
  const skills = new Set(
    files
      .filter((file) => file.path.startsWith('skills/') && file.path.split('/').length > 2)
      .map((file) => file.path.split('/')[1]),
  )
  const instructions = has(entry.instructions) ? entry.instructions : null
  // The plugins that `settings.json` turns on, BuildDog's own already left out.
  const enabled = parseObject(textOf(has('settings.json')?.bytes ?? Buffer.alloc(0)))?.enabledPlugins
  const plugins = isRecord(enabled) ? Object.values(enabled).filter((on) => on === true).length : 0
  let mcpServers = 0
  const state = parseObject(textOf(has('.claude.json')?.bytes ?? Buffer.alloc(0)))?.mcpServers // agent-config-dir-allow: the file inside Claude's own folder.
  if (isRecord(state)) mcpServers += Object.keys(state).length
  const opencode = parseObject(textOf(has('opencode.json')?.bytes ?? Buffer.alloc(0)))?.mcp
  if (isRecord(opencode)) mcpServers += Object.keys(opencode).length
  const toml = textOf(has('config.toml')?.bytes ?? Buffer.alloc(0))
  if (toml) mcpServers += tomlMcpServerCount(toml)
  return { instructions, skills: skills.size, plugins, mcpServers }
}

/** How many MCP servers a TOML config (Codex's, Grok's) names, one `[mcp_servers.<name>]` table each. */
export function tomlMcpServerCount(text: string): number {
  return tomlSections(text).tables.filter((table) => /^mcp_servers\.[^.]+$/u.test(table.name)).length
}

// ── Writing ──────────────────────────────────────────────────────────────────

/**
 * Whether the folder that holds `path` is inside the folder `root`, which is
 * already a real path, once every symbolic link on the way is followed. A
 * folder that is not there yet is judged by the nearest one above it that is.
 */
async function parentInside(root: string, path: string): Promise<boolean> {
  const prefix = root.endsWith(sep) ? root : root + sep
  let folder = dirname(path)
  for (;;) {
    const real = await realpath(folder).catch(() => null)
    if (real !== null) return real === root || real.startsWith(prefix)
    const up = dirname(folder)
    if (up === folder) return false
    folder = up
  }
}

/** Refuse a write or a removal whose folder leads out of the setup's own folder through a symbolic link. */
async function mustStayInside(root: string, path: string): Promise<void> {
  if (!(await parentInside(root, path))) throw new Error(copy.server.agentSync.leadsOutside(path))
}

/**
 * Write a file. The executable bit is set when it arrives set, and a bit that
 * the file here already has is kept, since a Windows desktop knows only of the
 * scripts that start with `#!`.
 */
async function writeBytes(path: string, bytes: Buffer | string, executable: boolean): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  // Only a regular file's mode is kept. A symbolic link reports 0777, which would make the new file world-writable.
  const info = await lstat(path).catch(() => null)
  let mode = info?.isFile() ? info.mode & 0o777 : undefined
  if (executable) mode = (mode ?? 0o644) | 0o111
  await writeFileAtomic(path, bytes, mode === undefined ? {} : { mode, exactMode: true })
}

/** Remove the folders under `root` that writing left empty, from `path` up to the part's own folder. */
async function pruneUp(root: string, real: string, path: string, platform: NodeJS.Platform): Promise<void> {
  const parts = path.split('/')
  for (let depth = parts.length - 1; depth > 1; depth -= 1) {
    const folder = onDisk(root, parts.slice(0, depth).join('/'), platform)
    if (!(await parentInside(real, folder))) return
    if (
      !(await rmdir(folder).then(
        () => true,
        () => false,
      ))
    )
      return
  }
}

/** Where a file of a setup is written: the runtime's folder, and that folder as a real path. */
type SetupTarget = { entry: SyncRuntime; root: string; real: string; context: AgentConfigContext }

/** A file as it arrived, its paths already written for this machine. Null removes the file here. */
type ArrivedFile = { bytes: Buffer; executable: boolean } | null

/**
 * Write or remove one file of a setup. A shaped file keeps this machine's own
 * parts, so removing one leaves those. Answers whether the file here was
 * written and changed.
 */
async function applyFile(to: SetupTarget, path: string, arrived: ArrivedFile): Promise<boolean> {
  const { entry, root, real, context } = to
  const part = partOf(entry, path)
  if (!part || !isAgentSyncSetupPath(path)) return false
  const target = onDisk(root, path, context.platform)
  await mustStayInside(real, target)
  const before = await readIfFile(target)
  if (part.kind === 'file' && part.shape) {
    const localText = before ? textOf(before.bytes) : null
    const next = appliedText(part.shape, arrived ? textOf(arrived.bytes) : null, localText)
    if (next === null) {
      if (localText !== null && (arrived !== null || offeredText(part.shape, localText) !== null))
        await rm(target, { force: true })
      return false
    }
    if (next === localText) return false
    await writeBytes(target, next, false)
    return true
  }
  if (arrived) {
    await writeBytes(target, arrived.bytes, arrived.executable)
    return !before?.bytes.equals(arrived.bytes)
  }
  await rm(target, { force: true })
  await pruneUp(root, real, path, context.platform)
  return false
}

async function setupTarget(entry: SyncRuntime, root: string, context: AgentConfigContext): Promise<SetupTarget> {
  await mkdir(root, { recursive: true })
  return { entry, root, real: await realpath(root), context }
}

/** Whether a path is one that a setup lists as a link, or is under one. */
export function isUnder(path: string, folders: readonly string[]): boolean {
  return folders.some((folder) => path === folder || path.startsWith(`${folder}/`))
}

/**
 * Write or remove some files of a runtime's setup, each on its own: a file
 * that cannot be written stops none of the others. Removals go first, so that
 * a folder can take the place of a file. Answers why each file that failed did.
 */
export async function applySetupFiles(input: {
  entry: SyncRuntime
  root: string
  context: AgentConfigContext
  /** The home folder of the machine that sent the files. */
  from: string
  files: ReadonlyMap<string, Omit<AgentSyncSetupFile, 'path'> | null>
}): Promise<Map<string, string>> {
  const failed = new Map<string, string>()
  const target = await setupTarget(input.entry, input.root, input.context)
  const removalsFirst = [...input.files].sort(([, a], [, b]) => Number(a !== null) - Number(b !== null))
  for (const [path, file] of removalsFirst)
    try {
      await applyFile(
        target,
        path,
        file && {
          bytes: rewriteHome(Buffer.from(file.data, 'base64'), input.from, input.context.home),
          executable: file.executable === true,
        },
      )
    } catch (error) {
      failed.set(path, errorMessage(error))
    }
  return failed
}

/**
 * Make this machine's setup of a runtime the one that arrived: write each of
 * its files, with the sending machine's home folder written as this
 * machine's, and remove each file that this machine has and it does not. A
 * shaped file keeps this machine's own parts. A skill that BuildDog copied in
 * here is never touched. Answers the paths in the setup of the files whose
 * contents it changed or created, in the order they were written; a file that
 * it removed is not among them.
 */
export async function applySetup(input: {
  entry: SyncRuntime
  root: string
  context: AgentConfigContext
  /** The home folder of the machine that sent it. */
  from: string
  files: readonly AgentSyncSetupFile[]
  /** The paths that are symbolic links on the machine that sent it: what is under them here stays as it is. */
  links?: readonly string[]
}): Promise<string[]> {
  const { entry, root, context } = input
  const written: string[] = []
  const target = await setupTarget(entry, root, context)
  const linked = input.links ?? []
  const local = await readSetup(entry, root, context.platform)
  const ownSkills = local.ok ? local.ownSkills : new Set<string>()
  const arrived = new Map<string, NonNullable<ArrivedFile>>()
  for (const file of input.files) {
    const part = partOf(entry, file.path)
    if (!part || !isAgentSyncSetupPath(file.path)) continue
    const skill = skillOf(part, file.path)
    if (skill !== null && ownSkills.has(skill)) continue
    arrived.set(file.path, {
      bytes: rewriteHome(Buffer.from(file.data, 'base64'), input.from, context.home),
      executable: file.executable === true,
    })
  }

  for (const part of entry.parts)
    if (part.kind === 'file' && part.shape && !isUnder(part.path, linked)) {
      if (await applyFile(target, part.path, arrived.get(part.path) ?? null)) written.push(part.path)
      arrived.delete(part.path)
    }

  for (const [path, file] of arrived) if (await applyFile(target, path, file)) written.push(path)

  if (!local.ok) return written
  const sent = new Set(input.files.map((file) => file.path))
  for (const file of local.files) {
    const part = partOf(entry, file.path)
    if (!part || (part.kind === 'file' && part.shape) || sent.has(file.path)) continue
    // The sender sent nothing under a link of its own, which says nothing about the files here.
    if (isUnder(file.path, linked)) continue
    await applyFile(target, file.path, null)
  }
  return written
}
