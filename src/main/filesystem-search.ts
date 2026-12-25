import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { lstat, opendir, stat } from 'fs/promises'
import { basename, dirname, join, sep } from 'path'
import type { Stats } from 'fs'
import type {
  ContentSearchEntry,
  ContentSearchResult,
  FileSearchEngine,
  FileSearchEntry,
  FileSearchResult,
} from '../shared/electron-api'
import {
  describeRipgrepSpawnFailure,
  markRipgrepUnusable,
  programOnPath,
  ripgrepBinary,
  type RipgrepBinary,
} from './ripgrep-binary'
import { GIT_SAFETY_CONFIG, gitEnv } from './git-run'
import { watchEventPaths } from '../shared/file-watch-event'
import { getWatchHub, type WatchHub, type WatchSubscription } from './workspace-watch-hub'
import ignore, { type Ignore } from 'ignore'
import { mentionMatchTier, rankMentionCandidates, type MentionCandidate } from '../shared/conversation/searchRanking'
import { openConfinedExistingFile, readBoundedConversationFile } from './conversation-file-access'
import { copy } from '../shared/copy'
import { errorMessage } from '../shared/errors'

export type FileSearchRequest = {
  rootPath: string
  query: string
  limit?: number
  purpose?: 'mention'
  channel?: string
  recentAt?: Record<string, number>
}

export type ContentSearchRequest = FileSearchRequest

type ContentSearchEngine = 'ripgrep' | 'git'

type SearchMatches<Match, Engine> = { ok: true; results: Match[]; truncated: boolean; engine: Engine }

type SearchRunResult<Match, Engine> = SearchMatches<Match, Engine> | { ok: false; message: string; engine: Engine }

const SEARCH_DEFAULT_LIMIT = 200
const SEARCH_MAX_LIMIT = 500
const FILE_SEARCH_DEFAULT_EXCLUDES = [
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'out',
  'build',
  '.next',
  '.turbo',
  'coverage',
]

const activeSearches = new Map<string, ChildProcessWithoutNullStreams>()
const cancelledSearches = new WeakSet<ChildProcessWithoutNullStreams>()

function normalizeSearchLimit(limit: unknown): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return SEARCH_DEFAULT_LIMIT
  return Math.min(Math.max(Math.floor(limit), 1), SEARCH_MAX_LIMIT)
}

function normalizeSearchPath(value: string): string {
  return value.replace(/\\/g, '/').toLowerCase()
}

function builtinExcludeArgs(): string[] {
  return FILE_SEARCH_DEFAULT_EXCLUDES.flatMap((pattern) => ['-g', `!**/${pattern}/**`])
}

function searchEntryPaths(
  rootPath: string,
  relativePath: string,
): Pick<FileSearchEntry, 'name' | 'path' | 'parentPath'> {
  const path = join(rootPath, relativePath.replace(/\\/g, sep))
  return { name: basename(path), path, parentPath: dirname(relativePath) === '.' ? rootPath : dirname(path) }
}

type RankedPath = { path: string; score: number }

function compareRankedPaths(a: RankedPath, b: RankedPath): number {
  return a.score - b.score || a.path.length - b.path.length || a.path.localeCompare(b.path)
}

/**
 * The best `limit` of the root-relative paths that matched `query`, as entries.
 * Cut back to `limit` as it goes, so a letter that matches every path of a
 * large repository does not sort them all.
 */
function rankFileMatches(
  rootPath: string,
  matches: readonly string[],
  query: string,
  limit: number,
): { results: FileSearchEntry[]; truncated: boolean } {
  const normalizedQuery = normalizeSearchPath(query)
  let best: RankedPath[] = []
  let cutoff: RankedPath | null = null
  for (const path of matches) {
    const normalized = normalizeSearchPath(path)
    const nameIndex = normalized.slice(normalized.lastIndexOf('/') + 1).indexOf(normalizedQuery)
    const ranked = { path, score: nameIndex === -1 ? 10_000 + normalized.indexOf(normalizedQuery) : nameIndex }
    if (cutoff && compareRankedPaths(ranked, cutoff) > 0) continue
    best.push(ranked)
    if (best.length >= 2 * limit) {
      best = best.sort(compareRankedPaths).slice(0, limit)
      cutoff = best[limit - 1]
    }
  }
  const results = best
    .sort(compareRankedPaths)
    .slice(0, limit)
    .map(({ path }) => ({ ...searchEntryPaths(rootPath, path), isDir: false }))
  return { results, truncated: matches.length > limit }
}

function fileSearchKey(senderId: number, channel?: string): string {
  return `${senderId}:${typeof channel === 'string' && channel.length <= 200 ? channel : ''}`
}

function contentSearchKey(senderId: number): string {
  return `content:${senderId}`
}

export function cancelActiveFileSearch(senderId: number, channel?: string): void {
  cancelFileSearchKey(fileSearchKey(senderId, channel))
}

export function cancelAllFileSearches(senderId: number): void {
  for (const key of new Set([...fileSearchTickets.keys(), ...activeSearches.keys()])) {
    if (key.startsWith(`${senderId}:`)) cancelFileSearchKey(key)
  }
}

function cancelFileSearchKey(key: string): void {
  fileSearchTickets.delete(key)
  cancelSearch(key)
}

export function cancelActiveContentSearch(senderId: number): void {
  cancelSearch(contentSearchKey(senderId))
}

function cancelSearch(key: string): void {
  const child = activeSearches.get(key)
  if (!child) return
  activeSearches.delete(key)
  cancelledSearches.add(child)
  stopChild(child)
}

function stopChild(child: ChildProcessWithoutNullStreams): void {
  try {
    child.kill()
  } catch {
    // Process may already be exiting.
  }
}

/**
 * The message for a ripgrep that failed to start, giving up on the binary
 * when the failure says it cannot run at all.
 */
function ripgrepStartFailed(binaryPath: string, error: unknown): string {
  const failure = describeRipgrepSpawnFailure(binaryPath, error)
  if (failure.unusable) markRipgrepUnusable(failure.message)
  return failure.message
}

/** One program that a search runs, and how a line that it prints reads as a match. */
type SearchRun<Match, Engine> = {
  engine: Engine
  start: () => ChildProcessWithoutNullStreams
  readLine: (line: string) => Match | null
  startFailed: (error: unknown) => string
  exited: (code: number | null) => string
}

/**
 * Run a search program and collect its matches, stopping it past `limit`. With
 * a `key`, the search is the one that a cancel of that key stops; a cancelled
 * search answers with nothing.
 */
function runSearch<Match, Engine>(
  run: SearchRun<Match, Engine>,
  limit: number,
  key?: string,
): Promise<SearchRunResult<Match, Engine>> {
  const { engine } = run
  return new Promise((resolve) => {
    let child: ChildProcessWithoutNullStreams
    try {
      child = run.start()
    } catch (error) {
      // A path that cannot be executed: POSIX throws here, where Windows reports it through `error`.
      resolve({ ok: false, message: run.startFailed(error), engine })
      return
    }
    if (key) activeSearches.set(key, child)
    const results: Match[] = []
    // The unfinished line, as the chunks it came in: a line of many megabytes
    // is put together once, when it ends, not searched again on every chunk.
    let unfinished: string[] = []
    let stderrBuffer = ''
    let settled = false

    const finish = (result: SearchRunResult<Match, Engine>) => {
      if (settled) return
      settled = true
      if (key && activeSearches.get(key) === child) activeSearches.delete(key)
      resolve(result)
    }

    const consumeLine = (line: string) => {
      if (settled || !line) return
      const match = run.readLine(line)
      if (match === null) return
      if (results.length === limit) {
        finish({ ok: true, results, truncated: true, engine })
        stopChild(child)
        return
      }
      results.push(match)
    }

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (settled) return
      const lines = chunk.split('\n')
      const rest = lines.pop() ?? ''
      if (lines.length > 0) {
        lines[0] = unfinished.join('') + lines[0]
        unfinished = []
        for (const line of lines) consumeLine(line.endsWith('\r') ? line.slice(0, -1) : line)
      }
      unfinished.push(rest)
    })

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderrBuffer += chunk
    })

    child.on('error', (error) => {
      // Settled already: a kill after enough results failed, not a start.
      if (settled) return
      if (cancelledSearches.has(child)) finish(noMatches(engine))
      else finish({ ok: false, message: run.startFailed(error), engine })
    })

    child.on('close', (code) => {
      if (cancelledSearches.has(child)) return finish(noMatches(engine))
      consumeLine(unfinished.join(''))
      if (code === 0 || code === 1) finish({ ok: true, results, truncated: false, engine })
      else finish({ ok: false, message: stderrBuffer.trim() || run.exited(code), engine })
    })
  })
}

function noMatches<Engine>(engine: Engine) {
  return { ok: true as const, results: [], truncated: false, engine }
}

function ripgrepRun<Match>(
  binaryPath: string,
  rootPath: string,
  args: string[],
  readLine: (line: string) => Match | null,
): SearchRun<Match, 'ripgrep'> {
  return {
    engine: 'ripgrep',
    start: () => spawn(binaryPath, args, { cwd: rootPath, windowsHide: true }),
    readLine,
    startFailed: (error) => ripgrepStartFailed(binaryPath, error),
    exited: (code) => copy.main.filesystemSearch.ripgrepExitedWithCode(code),
  }
}

/** The files `rg` lists under `rootPath`, root-relative, that `matches` accepts. */
function ripgrepFilesRun(
  binaryPath: string,
  rootPath: string,
  matches: (path: string) => boolean,
): SearchRun<string, 'ripgrep'> {
  return ripgrepRun(
    binaryPath,
    rootPath,
    ['--files', '--color', 'never', '--no-messages', ...builtinExcludeArgs()],
    (path) => (matches(path) ? path : null),
  )
}

function withDiagnostics<Match, Engine>(result: SearchMatches<Match, Engine>, startedAt: number) {
  return { ...result, elapsedMs: Date.now() - startedAt, resultCount: result.results.length }
}

/** Why `rootPath` cannot be searched, or null when it is a folder. */
async function searchRootProblem(rootPath: string): Promise<string | null> {
  try {
    return (await stat(rootPath)).isDirectory() ? null : copy.main.filesystemSearch.searchRootIsNotA
  } catch (error) {
    return errorMessage(error)
  }
}

/** The most of a matching line that is sent: a palette row shows less than this. */
const LINE_TEXT_MAX = 300
/** What is kept before a match that sits too far along its line to show from the start. */
const LINE_TEXT_LEAD = 60

/** A line as a result shows it: whole when it is short, else the part around its first match. */
function lineExcerpt(text: string, matchText: string): string {
  if (text.length <= LINE_TEXT_MAX) return text
  const at = Math.max(0, text.indexOf(matchText))
  const from = at + matchText.length <= LINE_TEXT_MAX ? 0 : Math.max(0, at - LINE_TEXT_LEAD)
  // Without half of a character that the cut went through.
  return text.slice(from, from + LINE_TEXT_MAX).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '')
}

/**
 * A match line of `rg --json` with only its first submatch. ripgrep lists every
 * hit on the line, which on a minified bundle is tens of thousands of objects
 * to parse, and a result uses the first. The two markers cannot be read out of
 * the matched text, where every quote is escaped.
 */
function withFirstSubmatchOnly(line: string): string {
  const submatches = line.indexOf('"submatches":[{')
  if (submatches === -1) return line
  const next = line.indexOf('},{"match":', submatches)
  return next === -1 ? line : `${line.slice(0, next)}}]}}`
}

function toContentSearchEntry(rootPath: string, message: unknown): ContentSearchEntry | null {
  if (!message || typeof message !== 'object') return null
  const envelope = message as {
    type?: unknown
    data?: {
      path?: { text?: unknown }
      lines?: { text?: unknown }
      line_number?: unknown
      submatches?: Array<{
        start?: unknown
        match?: { text?: unknown }
      }>
    }
  }

  if (envelope.type !== 'match') return null
  const relativePath =
    typeof envelope.data?.path?.text === 'string' ? envelope.data.path.text.replace(/^\.[\\/]/u, '') : ''
  const lineText = typeof envelope.data?.lines?.text === 'string' ? envelope.data.lines.text.replace(/\r?\n$/u, '') : ''
  const lineNumber = typeof envelope.data?.line_number === 'number' ? envelope.data.line_number : 0
  const firstMatch = envelope.data?.submatches?.[0]
  const column = typeof firstMatch?.start === 'number' ? firstMatch.start + 1 : 1
  const matchText = typeof firstMatch?.match?.text === 'string' ? firstMatch.match.text : ''

  if (!relativePath || lineNumber < 1) return null

  return {
    ...searchEntryPaths(rootPath, relativePath),
    lineNumber,
    column,
    lineText: lineExcerpt(lineText, matchText),
    matchText,
  }
}

function ripgrepContentRun(
  binaryPath: string,
  rootPath: string,
  query: string,
): SearchRun<ContentSearchEntry, ContentSearchEngine> {
  const args = [
    '--json',
    '--color',
    'never',
    '--no-messages',
    '--line-number',
    '--column',
    '--fixed-strings',
    ...builtinExcludeArgs(),
    '--',
    query,
    '.',
  ]
  return ripgrepRun(binaryPath, rootPath, args, (line) => {
    try {
      return toContentSearchEntry(rootPath, JSON.parse(withFirstSubmatchOnly(line)))
    } catch {
      return null
    }
  })
}

/**
 * Text search on a machine without ripgrep (an SSH machine or a WSL
 * distribution that never installed one). `--no-index` makes git read the
 * folder as ripgrep does: whether or not it is a repository, tracked and
 * untracked files alike, without what the ignore files name. Hidden entries
 * and the built-in excludes are left out by name, and binary files are too.
 */
function gitContentRun(
  gitPath: string,
  rootPath: string,
  query: string,
): SearchRun<ContentSearchEntry, ContentSearchEngine> {
  const args = [
    ...GIT_SAFETY_CONFIG,
    'grep',
    '--no-index',
    '--exclude-standard',
    '--fixed-strings',
    '-I',
    '--line-number',
    '--column',
    '--null',
    '--no-color',
    '--no-full-name',
    '-e',
    query,
    '--',
    '.',
    ':(exclude,glob)**/.*',
    ':(exclude,glob)**/.*/**',
    ...FILE_SEARCH_DEFAULT_EXCLUDES.map((name) => `:(exclude,glob)**/${name}/**`),
  ]
  return {
    engine: 'git',
    start: () => spawn(gitPath, args, { cwd: rootPath, windowsHide: true, env: gitEnv(undefined, 'read') }),
    // `path NUL line NUL column NUL text`, the column counted in bytes from 1 as ripgrep's is.
    readLine: (line) => {
      const [path, lineNumber, column, ...text] = line.split('\0')
      if (!path || text.length === 0) return null
      return {
        ...searchEntryPaths(rootPath, path),
        lineNumber: Number(lineNumber),
        column: Number(column),
        lineText: lineExcerpt(text.join('\0'), query),
        matchText: query,
      }
    },
    startFailed: (error) => copy.main.filesystemSearch.gitCouldNotStart(errorMessage(error)),
    exited: (code) => copy.main.filesystemSearch.gitExitedWithCode(code),
  }
}

export async function searchFiles(senderId: number, input: FileSearchRequest): Promise<FileSearchResult> {
  const startedAt = Date.now()
  const key = fileSearchKey(senderId, input.channel)
  cancelFileSearchKey(key)
  const ticket = Symbol()
  fileSearchTickets.set(key, ticket)
  const superseded = () => fileSearchTickets.get(key) !== ticket
  const rootPath = typeof input.rootPath === 'string' ? input.rootPath : ''
  const query = typeof input.query === 'string' ? input.query.trim() : ''
  const limit = normalizeSearchLimit(input.limit)
  if (!rootPath || !query) {
    return withDiagnostics(noMatches('ripgrep'), startedAt)
  }

  const problem = await searchRootProblem(rootPath)
  if (problem !== null) return { ok: false, message: problem, engine: null }

  if (superseded()) return withDiagnostics(noMatches('ripgrep'), startedAt)

  if (input.purpose === 'mention')
    return withDiagnostics(await searchMentionPaths(rootPath, query, limit, superseded, input.recentAt), startedAt)

  const listing = await fileListCache.list(rootPath)
  // Read after the listing, which is where a binary that will not start is
  // found out and given up on.
  const rg = await ripgrepBinary()
  const engine = fileSearchEngine(rg)
  // A newer query from the same window arrived while the list was being
  // built: answer this one empty, exactly as a cancelled walk used to.
  if (superseded()) return withDiagnostics(noMatches(engine), startedAt)
  if (listing) return withDiagnostics(filterFileList(rootPath, listing, query, limit, engine), startedAt)

  // Too large to hold, or the listing failed: walk for this query alone.
  if (rg.ok) {
    const result = await runSearch(ripgrepFilesRun(rg.path, rootPath, pathMatcher(query)), limit + 1, key)
    // A ripgrep that could not start has just been given up on; walk instead.
    const after = await ripgrepBinary()
    if (result.ok)
      return withDiagnostics({ ...result, ...rankFileMatches(rootPath, result.results, query, limit) }, startedAt)
    if (after.ok) return result
    fileSearchEngine(after) // for its one-time note that the walker took over
  }
  return withDiagnostics(await searchFilesWithWalker(rootPath, query, limit, superseded), startedAt)
}

const fileSearchTickets = new Map<string, symbol>()

let reportedWalkerFallback = false

/**
 * File-name search does not need ripgrep to be useful, so an install whose
 * binary cannot be found, or will not start, lists files with a directory walk
 * instead of finding nothing. Text search has no such fallback and reports
 * the failure.
 */
function fileSearchEngine(rg: RipgrepBinary): FileSearchEngine {
  if (rg.ok) return 'ripgrep'
  if (!reportedWalkerFallback) {
    reportedWalkerFallback = true
    console.warn(`[search] ${rg.message} File-name search is walking directories instead.`)
  }
  return 'walker'
}

/** Whether a path holds `query`, in any case and with either separator. */
function pathMatcher(query: string): (path: string) => boolean {
  const normalizedQuery = normalizeSearchPath(query)
  return (path) => normalizeSearchPath(path).includes(normalizedQuery)
}

/** The best matches in a held list: every match is ranked, not the first `limit` in walk order. */
export function filterFileList(
  rootPath: string,
  files: readonly string[],
  query: string,
  limit: number,
  engine: FileSearchEngine = 'ripgrep',
) {
  return { ok: true as const, ...rankFileMatches(rootPath, files.filter(pathMatcher(query)), query, limit), engine }
}

/**
 * The quick-open file list, per root, held between keystrokes.
 *
 * Quick-open used to start `rg --files` over the whole repository on every
 * query, so typing a twelve-character name walked the tree twelve times. The
 * list is now walked once and filtered in memory, and thrown away when the
 * tree changes shape: the shared watcher (workspace-watch-hub.ts) reports a
 * create, delete or rename, or an edit to an ignore file, which changes what
 * `rg` would list. An edit to a file's contents changes nothing here and keeps
 * the list.
 *
 * Bounds, because the watcher is not the whole story:
 * - an entry is also dropped after `maxAgeMs`, as a backstop for a platform
 *   whose watch is not recursive (Linux) or a root that cannot be watched;
 * - a root nobody has searched for `idleMs` is dropped and its watch closed;
 * - a listing past `maxFiles` paths is not held at all, and that root keeps
 *   the per-query walk, which stops early at the result limit. That verdict is
 *   remembered for the root (until `maxAgeMs`, or an ignore-file edit that may
 *   shrink the list), so a keystroke does not start a 200,000-path listing
 *   only to throw it away before its own walk.
 */
type CachedFileList = {
  files: string[] | null
  building: Promise<string[] | null> | null
  builtAt: number
  /** When the listing last came back too large to hold; null when it did not. */
  tooLargeAt: number | null
  lastUsedAt: number
  generation: number
  watch: WatchSubscription | null
  idleTimer: NodeJS.Timeout | null
}

/** What `listFiles` answers for a root with more than `maxFiles` paths. */
export const FILE_LIST_TOO_LARGE = 'too-large' as const

const FILE_LIST_MAX_FILES = 200_000
const FILE_LIST_MAX_AGE_MS = 5 * 60_000
const FILE_LIST_IDLE_MS = 10 * 60_000
const IGNORE_FILE_NAMES = new Set(['.gitignore', '.ignore', '.rgignore'])

export function createFileListCache(
  deps: {
    listFiles?: (rootPath: string, maxFiles: number) => Promise<string[] | typeof FILE_LIST_TOO_LARGE | null>
    hub?: () => WatchHub
    now?: () => number
    maxAgeMs?: number
    idleMs?: number
  } = {},
) {
  const listFiles = deps.listFiles ?? listFilesWithBestEngine
  const hub = deps.hub ?? getWatchHub
  const now = deps.now ?? Date.now
  const maxAgeMs = deps.maxAgeMs ?? FILE_LIST_MAX_AGE_MS
  const idleMs = deps.idleMs ?? FILE_LIST_IDLE_MS
  const entries = new Map<string, CachedFileList>()

  const drop = (key: string): void => {
    const entry = entries.get(key)
    if (!entry) return
    entry.watch?.close()
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    entries.delete(key)
  }

  const invalidate = (entry: CachedFileList): void => {
    entry.files = null
    entry.generation += 1
  }

  const touch = (key: string, entry: CachedFileList): void => {
    entry.lastUsedAt = now()
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    entry.idleTimer = setTimeout(() => drop(key), idleMs)
    entry.idleTimer.unref?.()
  }

  const open = (rootPath: string): CachedFileList => {
    const entry: CachedFileList = {
      files: null,
      building: null,
      builtAt: 0,
      tooLargeAt: null,
      lastUsedAt: now(),
      generation: 0,
      watch: null,
      idleTimer: null,
    }
    try {
      entry.watch = hub().subscribe(rootPath, (event) => {
        const paths = watchEventPaths(event)
        const ignoreFileEdited = paths !== null && paths.some((path) => IGNORE_FILE_NAMES.has(basename(path)))
        const reshaped = paths === null || event.eventType === 'rename' || ignoreFileEdited
        if (reshaped) invalidate(entry)
        // A file created or removed hardly moves a count past 200,000; an
        // ignore file can halve it.
        if (ignoreFileEdited) entry.tooLargeAt = null
      })
    } catch {
      // Unwatchable (a network mount): the age bound alone keeps it honest.
    }
    return entry
  }

  return {
    async list(rootPath: string): Promise<string[] | null> {
      const key = normalizeSearchPath(rootPath).replace(/\/+$/u, '')
      let entry = entries.get(key)
      if (!entry) {
        entry = open(rootPath)
        entries.set(key, entry)
      }
      touch(key, entry)
      if (entry.files && now() - entry.builtAt < maxAgeMs) return entry.files
      if (entry.tooLargeAt !== null && now() - entry.tooLargeAt < maxAgeMs) return null
      if (entry.building) return entry.building

      const generation = entry.generation
      const current = entry
      current.building = listFiles(rootPath, FILE_LIST_MAX_FILES)
        .catch(() => null)
        .then((listed) => {
          current.building = null
          if (listed === FILE_LIST_TOO_LARGE) {
            current.tooLargeAt = now()
            return null
          }
          const files = listed
          current.tooLargeAt = null
          // The tree changed shape while it was being walked: answer this
          // query from the walk, but do not keep it.
          if (files && current.generation === generation) {
            current.files = files
            current.builtAt = now()
          }
          return files
        })
      return current.building
    },
    size: () => entries.size,
    clear(): void {
      for (const key of [...entries.keys()]) drop(key)
    },
  }
}

const fileListCache = createFileListCache()

async function listFilesWithBestEngine(
  rootPath: string,
  maxFiles: number,
): Promise<string[] | typeof FILE_LIST_TOO_LARGE | null> {
  const rg = await ripgrepBinary()
  if (rg.ok) {
    const listed = await runSearch(
      ripgrepFilesRun(rg.path, rootPath, () => true),
      maxFiles,
    )
    if (listed.ok) return listed.truncated ? FILE_LIST_TOO_LARGE : listed.results
    // A ripgrep that ran and failed is reported by the per-query search; one
    // that could not start at all is walked around.
    if ((await ripgrepBinary()).ok) return null
  }
  return listFilesWithWalker(rootPath, maxFiles)
}

const WALKER_EXCLUDED_NAMES = new Set(FILE_SEARCH_DEFAULT_EXCLUDES)

type MentionIgnoreLayer = { prefix: string; rules: Ignore; priority: number }

/** One folder as the mention walk last read it, and what tells that it still reads so. */
type MentionFolder = {
  stamp: string
  /** The rules it was read under. A parent read again hands down new ones, and this folder is read again too. */
  inherited: readonly MentionIgnoreLayer[]
  layers: readonly MentionIgnoreLayer[]
  ruleFiles: Array<{ path: string; stamp: string }>
  ruleBytes: number
  /** Every entry on disk, the ones left out included. */
  visited: number
  entries: Array<{ path: string; isDir: boolean }>
}

const MENTION_RULE_FILES = ['.gitignore', '.ignore', '.rgignore']
const NO_MENTION_RULES: readonly MentionIgnoreLayer[] = []
/** The coarsest clock of a file system that a project is likely to be on (FAT's). */
const STAMP_SETTLES_MS = 2_000

/**
 * What changes when a folder gains, loses or renames an entry, or a file is
 * written. Null while the last change is so recent that another could leave
 * the same times behind: what was read then is not kept.
 */
function diskStamp({ dev, ino, size, mtimeMs, ctimeMs }: Stats): string | null {
  if (Date.now() - Math.max(mtimeMs, ctimeMs) < STAMP_SETTLES_MS) return null
  return `${dev}:${ino}:${size}:${mtimeMs}:${ctimeMs}`
}

/**
 * The folders that the mention walk has read, per root. Every search still
 * walks the project, so a file that an agent has just made is found, but a
 * folder that has not changed costs one look at its times instead of a read of
 * its entries and a match of each against the ignore rules. No watcher is
 * asked, because on Linux it sees the root folder alone.
 */
const mentionFolders = new Map<string, { folders: Map<string, MentionFolder>; idleTimer: NodeJS.Timeout }>()

function mentionFoldersOf(rootPath: string): Map<string, MentionFolder> {
  const held = mentionFolders.get(rootPath)
  if (held) clearTimeout(held.idleTimer)
  const folders = held?.folders ?? new Map<string, MentionFolder>()
  const idleTimer = setTimeout(() => mentionFolders.delete(rootPath), FILE_LIST_IDLE_MS)
  idleTimer.unref?.()
  mentionFolders.set(rootPath, { folders, idleTimer })
  return folders
}

async function mentionFolderIsCurrent(
  rootPath: string,
  path: string,
  held: MentionFolder,
  inherited: readonly MentionIgnoreLayer[],
): Promise<boolean> {
  if (held.inherited !== inherited) return false
  try {
    if (diskStamp(await stat(join(rootPath, path))) !== held.stamp) return false
    for (const rule of held.ruleFiles)
      if (diskStamp(await lstat(join(rootPath, rule.path))) !== rule.stamp) return false
    return true
  } catch {
    return false
  }
}

/** Mention search ranks the whole bounded walk, not an arbitrary first page.
 * Each ignore file stays relative to its own directory. Later/deeper rules
 * override matching ancestors; ignore-file precedence follows the search engine.
 * Ignored directories are pruned, so a child cannot resurrect an excluded parent.
 */
async function searchMentionPaths(
  rootPath: string,
  query: string,
  limit: number,
  superseded: () => boolean,
  recentAt?: Record<string, number>,
): Promise<SearchMatches<FileSearchEntry, FileSearchEngine>> {
  const visits = new Map(
    Object.entries(recentAt && typeof recentAt === 'object' ? recentAt : {})
      .slice(0, 1000)
      .filter(([, stamp]) => typeof stamp === 'number' && Number.isFinite(stamp)),
  )
  const folders = mentionFoldersOf(rootPath)
  const pending: Array<{ path: string; layers: readonly MentionIgnoreLayer[] }> = [
    { path: '', layers: NO_MENTION_RULES },
  ]
  const matches: MentionCandidate[] = []
  let visited = 0,
    ruleBytes = 0,
    truncated = false
  const deadline = Date.now() + 5000
  const take = ({ path, isDir }: { path: string; isDir: boolean }, layers: readonly MentionIgnoreLayer[]) => {
    if (isDir) pending.push({ path, layers })
    if (mentionMatchTier(path, query) > 0)
      matches.push({ path, kind: isDir ? 'folder' : 'file', recentAt: visits.get(path) })
  }
  while (pending.length) {
    if (superseded()) return noMatches('walker')
    if (visited >= 50_000 || Date.now() > deadline) {
      truncated = true
      break
    }
    const directory = pending.pop()!
    const held = folders.get(directory.path)
    if (held && (await mentionFolderIsCurrent(rootPath, directory.path, held, directory.layers))) {
      visited += held.visited
      ruleBytes += held.ruleBytes
      if (ruleBytes > 1024 * 1024) truncated = true
      else for (const entry of held.entries) take(entry, held.layers)
      continue
    }
    folders.delete(directory.path)
    // Taken before the folder is read, so that a change made meanwhile shows.
    const stamp = await stat(join(rootPath, directory.path)).then(diskStamp, () => null)
    const own: MentionIgnoreLayer[] = []
    const ruleFiles: Array<{ path: string; stamp: string | null }> = []
    const ruleBytesBefore = ruleBytes
    let readableRules = true
    for (const [priority, name] of MENTION_RULE_FILES.entries()) {
      const path = join(directory.path, name)
      let file
      try {
        const ruleStamp = diskStamp(await lstat(join(rootPath, path)))
        file = await openConfinedExistingFile(rootPath, path)
        const body = await readBoundedConversationFile(file, 64 * 1024)
        ruleBytes += body.length
        if (ruleBytes > 1024 * 1024) {
          readableRules = false
          break
        }
        ruleFiles.push({ path, stamp: ruleStamp })
        own.push({
          prefix: directory.path ? `${directory.path}/` : '',
          rules: ignore({ ignorecase: false }).add(body.toString('utf8')),
          priority,
        })
      } catch (error) {
        // An unreadable/oversized rule file must not expose paths it may exclude.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') readableRules = false
      } finally {
        await file?.close()
      }
    }
    if (!readableRules) {
      truncated = true
      continue
    }
    // A folder with no rules of its own hands on the very ones it was given, so
    // that a change in it does not have every folder below it read again.
    const layers =
      own.length === 0 ? directory.layers : [...directory.layers, ...own].sort((a, b) => a.priority - b.priority)
    let dir
    try {
      dir = await opendir(join(rootPath, directory.path))
    } catch {
      continue
    }
    const visitedBefore = visited
    const entries: MentionFolder['entries'] = []
    let whole = true
    try {
      for await (const entry of dir) {
        if (superseded()) return noMatches('walker')
        if (++visited > 50_000 || Date.now() > deadline) {
          truncated = true
          whole = false
          break
        }
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
        const isDir = entry.isDirectory()
        if ((!isDir && !entry.isFile()) || (isDir && WALKER_EXCLUDED_NAMES.has(entry.name))) continue
        const path = directory.path ? `${directory.path}/${entry.name}` : entry.name
        let ignored = false
        for (const layer of layers) {
          const match = layer.rules.test(path.slice(layer.prefix.length) + (isDir ? '/' : ''))
          if (match.ignored) ignored = true
          else if (match.unignored) ignored = false
        }
        if (ignored) continue
        entries.push({ path, isDir })
        take({ path, isDir }, layers)
      }
    } catch {
      truncated = true
      whole = false
    }
    const settled = ruleFiles.filter((rule): rule is { path: string; stamp: string } => rule.stamp !== null)
    if (whole && stamp !== null && settled.length === ruleFiles.length)
      folders.set(directory.path, {
        stamp,
        inherited: directory.layers,
        layers,
        ruleFiles: settled,
        ruleBytes: ruleBytes - ruleBytesBefore,
        visited: visited - visitedBefore,
        entries,
      })
  }
  return {
    ok: true,
    engine: 'walker',
    truncated: truncated || matches.length > limit,
    results: rankMentionCandidates(matches, query, limit).map((entry) => ({
      ...searchEntryPaths(rootPath, entry.path),
      isDir: entry.kind === 'folder',
    })),
  }
}

/**
 * The files under `rootPath`, root-relative, as close to `rg --files` as a
 * walk without ignore-file parsing gets: hidden entries and the built-in
 * excludes are skipped, and symlinks are not followed. What it cannot skip is
 * a directory only a `.gitignore` names, which is why it is the fallback and
 * not the engine.
 */
async function* walkFiles(rootPath: string): AsyncGenerator<string> {
  const pending = ['']
  while (pending.length > 0) {
    const relativeDir = pending.pop()!
    let dir
    try {
      dir = await opendir(join(rootPath, relativeDir))
    } catch {
      continue
    }
    const found: string[] = []
    try {
      for await (const entry of dir) {
        if (entry.name.startsWith('.')) continue
        const relativePath = relativeDir ? join(relativeDir, entry.name) : entry.name
        // The excludes name directories, as ripgrep's `!**/build/**` does: a
        // file called `build` is still listed.
        if (entry.isDirectory()) {
          if (!WALKER_EXCLUDED_NAMES.has(entry.name)) pending.push(relativePath)
        } else if (entry.isFile()) found.push(relativePath)
      }
    } catch {
      // A directory that fails mid-read keeps what it gave.
    }
    yield* found
  }
}

async function listFilesWithWalker(rootPath: string, maxFiles: number): Promise<string[] | typeof FILE_LIST_TOO_LARGE> {
  const files: string[] = []
  for await (const relativePath of walkFiles(rootPath)) {
    files.push(relativePath)
    if (files.length > maxFiles) return FILE_LIST_TOO_LARGE
  }
  return files
}

async function searchFilesWithWalker(
  rootPath: string,
  query: string,
  limit: number,
  superseded: () => boolean,
): Promise<SearchMatches<FileSearchEntry, FileSearchEngine>> {
  const matchesQuery = pathMatcher(query)
  const matches: string[] = []
  for await (const relativePath of walkFiles(rootPath)) {
    if (superseded()) return noMatches('walker')
    if (matchesQuery(relativePath) && matches.push(relativePath) > limit) break
  }
  return { ok: true, ...rankFileMatches(rootPath, matches, query, limit), engine: 'walker' }
}

export async function searchContent(senderId: number, input: ContentSearchRequest): Promise<ContentSearchResult> {
  const startedAt = Date.now()
  const rootPath = typeof input.rootPath === 'string' ? input.rootPath : ''
  const query = typeof input.query === 'string' ? input.query.trim() : ''
  const limit = normalizeSearchLimit(input.limit)
  if (!rootPath || !query) {
    return withDiagnostics(noMatches('ripgrep'), startedAt)
  }

  const problem = await searchRootProblem(rootPath)
  if (problem !== null) return { ok: false, message: problem, engine: null }

  cancelActiveContentSearch(senderId)
  const rg = await ripgrepBinary()
  const git = rg.ok ? null : await programOnPath('git')
  if (!rg.ok && !git) return { ok: false, message: rg.message, engine: 'ripgrep' }
  const run = rg.ok ? ripgrepContentRun(rg.path, rootPath, query) : gitContentRun(git!, rootPath, query)
  const result = await runSearch(run, limit, contentSearchKey(senderId))
  return result.ok ? withDiagnostics(result, startedAt) : result
}
