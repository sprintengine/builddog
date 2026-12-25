// What a Claude Code session file has to hold for a resume to bring the whole
// conversation back.
//
// The CLI rebuilds a resumed session by walking `parentUuid` back from the
// newest entry. An entry whose parent was never written (a child that outlived
// Studio, and crashed mid-turn before its assistant message reached the file)
// ends that walk early: the resume loads only what came after the gap, reports
// success, and the agent carries on with no memory of everything before it.
// `/compact` then answers "Not enough messages to compact." on a conversation
// the transcript shows as hundreds of thousands of tokens long.
//
// So before a child resumes a session, its file is read through: a broken link is
// relinked to the entry written just before it (the turn the lost message
// answered), with the original kept beside it. The same read finds the saved
// cost total the CLI restores on resume, so that total is not booked again as
// the first turn's cost.

import { createReadStream } from 'node:fs'
import { copyFile, cp, mkdir, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { copy } from '../../shared/copy'

// Entries the CLI links into the conversation chain.
const CHAIN_TYPES = new Set(['user', 'assistant', 'system', 'attachment'])
// Larger than any real session; a file past it is left to the CLI unread.
const MAX_TRANSCRIPT_BYTES = 512 * 1024 * 1024

type TranscriptCheck =
  | { kind: 'ok'; savedCostUsd: number | null }
  | { kind: 'repaired'; links: number; backupPath: string; savedCostUsd: number | null }
  | { kind: 'missing' }
  | { kind: 'unreadable' }

/** The CLI's folder for a cwd: every character outside [A-Za-z0-9] becomes `-`. */
export function claudeProjectDirName(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/gu, '-')
}

// The longest folder name the CLI keeps a cwd's sessions under as spelled;
// past it the name is shortened and hashed, and only the CLI knows how.
const CLI_DIR_NAME_LIMIT = 200

async function findTranscript(configDir: string, cwd: string, sessionId: string): Promise<string | null> {
  const projects = join(configDir, 'projects')
  // The CLI keeps a session in the folder named after its cwd as the system
  // resolves it, so that spelling is looked in first.
  const resolved = claudeProjectDirName(await realpath(cwd).catch(() => cwd))
  const asGiven = claudeProjectDirName(cwd)
  const inResolved = join(projects, resolved, `${sessionId}.jsonl`)
  if (await isFile(inResolved)) return inResolved
  // A session kept under the cwd as given, when that differs from how the
  // system resolves it now: the cwd passed through a folder that has since
  // become a link. The CLI looks only in the resolved spelling's folder, so
  // the session is copied there.
  if (asGiven !== resolved) {
    const inGiven = join(projects, asGiven, `${sessionId}.jsonl`)
    if (await isFile(inGiven)) return (await bringAlong(projects, asGiven, resolved, sessionId)) ?? inGiven
  }
  // A long cwd is shortened and hashed by the CLI, so the folder name above is
  // not always its own; the session id is unique across every project.
  const dirs = await readdir(projects).catch(() => [] as string[])
  for (const dir of dirs) {
    const candidate = join(projects, dir, `${sessionId}.jsonl`)
    if (await isFile(candidate)) return (await bringAlong(projects, dir, resolved, sessionId)) ?? candidate
  }
  return null
}

/**
 * A session found under another folder than its cwd's: the chat was moved to
 * another folder (conversation-move.ts), or its cwd now resolves through a
 * link to another spelling. The CLI, which resumes a session
 * only from the folder kept for the cwd it runs in, would not find it. The
 * session's file, and its folder of sub-agent transcripts beside it, are
 * copied to the cwd's folder; the originals stay where they were. Null when
 * the copy was not made, and the file is left where it was found.
 */
async function bringAlong(projects: string, from: string, home: string, sessionId: string): Promise<string | null> {
  if (home.length > CLI_DIR_NAME_LIMIT) return null
  try {
    const target = join(projects, home)
    await mkdir(target, { recursive: true })
    const file = join(target, `${sessionId}.jsonl`)
    await copyFile(join(projects, from, `${sessionId}.jsonl`), file)
    const companion = join(projects, from, sessionId)
    if (
      await stat(companion).then(
        (info) => info.isDirectory(),
        () => false,
      )
    )
      await cp(companion, join(target, sessionId), { recursive: true, force: false })
    return file
  } catch {
    return null
  }
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isFile(),
    () => false,
  )
}

type Row = { uuid?: unknown; parentUuid?: unknown; type?: unknown; isSidechain?: unknown; totalCostUSD?: unknown }

/** Whether the CLI links this row into the conversation, so that a resume walks through it. */
function inChain(row: Row): row is Row & { uuid: string } {
  return (
    typeof row.uuid === 'string' &&
    row.isSidechain !== true &&
    typeof row.type === 'string' &&
    CHAIN_TYPES.has(row.type)
  )
}

function parseRow(line: string): Row | null {
  if (!line.trim()) return null
  try {
    const parsed: unknown = JSON.parse(line)
    return parsed && typeof parsed === 'object' ? (parsed as Row) : null
  } catch {
    return null
  }
}

function savedCost(row: Row): number | null {
  return row.type === 'cost-state' && typeof row.totalCostUSD === 'number' && Number.isFinite(row.totalCostUSD)
    ? row.totalCostUSD
    : null
}

/**
 * Reads the file a piece at a time, keeping no line of it: almost every chain
 * is whole, a long chat's file is hundreds of megabytes, and the server that
 * reads it is serving every other chat meanwhile.
 */
async function readChain(path: string): Promise<{ broken: boolean; savedCostUsd: number | null }> {
  const uuids = new Set<string>()
  // Parents named before a line of their own: gone, unless one comes later.
  const awaited = new Set<string>()
  let chainStarted = false
  let savedCostUsd: number | null = null
  const read = (line: string): void => {
    const row = parseRow(line)
    if (!row) return
    if (typeof row.uuid === 'string') uuids.add(row.uuid)
    savedCostUsd = savedCost(row) ?? savedCostUsd
    if (!inChain(row)) return
    if (chainStarted && typeof row.parentUuid === 'string' && !uuids.has(row.parentUuid)) awaited.add(row.parentUuid)
    chainStarted = true
  }
  let unfinished: string[] = []
  for await (const chunk of createReadStream(path, 'utf8') as AsyncIterable<string>) {
    const lines = chunk.split('\n')
    const rest = lines.pop() ?? ''
    if (lines.length > 0) {
      lines[0] = unfinished.join('') + lines[0]
      unfinished = []
      lines.forEach(read)
    }
    unfinished.push(rest)
  }
  read(unfinished.join(''))
  return { broken: [...awaited].some((parent) => !uuids.has(parent)), savedCostUsd }
}

/**
 * Reads the session's file, relinks any entry whose parent is missing, and
 * returns the saved cost total. Never throws: a file it cannot read is the
 * CLI's to report.
 */
export async function ensureResumableTranscript(
  configDir: string,
  cwd: string,
  sessionId: string,
  clock: () => number = Date.now,
): Promise<TranscriptCheck> {
  try {
    const path = await findTranscript(configDir, cwd, sessionId)
    if (!path) return { kind: 'missing' }
    if ((await stat(path)).size > MAX_TRANSCRIPT_BYTES) return { kind: 'unreadable' }
    const { broken, savedCostUsd } = await readChain(path)
    if (!broken) return { kind: 'ok', savedCostUsd }
    const lines = (await readFile(path, 'utf8')).split('\n')
    const rows = lines.map(parseRow)
    const uuids = new Set<unknown>(rows.map((row) => row?.uuid))
    let previous: string | null = null
    let links = 0
    rows.forEach((row, index) => {
      if (!row || !inChain(row)) return
      if (typeof row.parentUuid === 'string' && !uuids.has(row.parentUuid) && previous) {
        row.parentUuid = previous
        lines[index] = JSON.stringify(row)
        links += 1
      }
      previous = row.uuid
    })
    if (links === 0) return { kind: 'ok', savedCostUsd }
    const backupPath = `${path}.before-repair-${clock()}`
    await copyFile(path, backupPath)
    const temp = `${path}.repair-${clock()}.tmp`
    await writeFile(temp, lines.join('\n'))
    await rename(temp, path)
    return { kind: 'repaired', links, backupPath, savedCostUsd }
  } catch {
    return { kind: 'unreadable' }
  }
}

/** The line the conversation shows about a check that changed something, or null. */
export function transcriptCheckNote(check: TranscriptCheck): string | null {
  if (check.kind === 'repaired') return copy.main.providers.claudeTranscriptIntegrity.claudeCodesSavedHistoryFor
  // A missing file is the CLI's to report: its resume fails on an id it has
  // no session for, and that failure ends the turn in its own words.
  return null
}
