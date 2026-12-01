import { randomUUID } from 'node:crypto'
import { chmodSync, linkSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// The id a Studio's data directory is known by (its environment id): minted
// the first time it is asked for, and kept for good. Every client keys what it
// knows about a Studio on it (its saved routes, its caches, the address of a
// chat there), so a client that reaches one Studio by two routes recognises it
// as one, and a machine that is renamed or moves address keeps its chats.
//
// So the id must not change by accident, which three rules see to:
//
//   - It is created whole or not at all: written to a file of its own, then
//     linked into place, which fails if the file is already there. Two
//     processes on one data directory (the desktop and its server, both
//     starting for the first time) cannot both win; the loser reads the
//     winner's id.
//   - A file that is there but cannot be read (held by a scanner, a
//     permission) is never written over. The run uses an id of its own, says
//     so, and the next run reads the kept one.
//   - A file that reads but holds no id is moved aside, not deleted, before a
//     new id is minted, so whatever it held can be recovered.

export const STUDIO_ENVIRONMENT_FILENAME = 'studio-environment.json'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

type Read =
  { kind: 'id'; id: string } | { kind: 'absent' } | { kind: 'malformed' } | { kind: 'unreadable'; error: unknown }

function read(path: string): Read {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' }
    return { kind: 'unreadable', error }
  }
  try {
    const stored = JSON.parse(text) as { id?: unknown }
    if (typeof stored?.id === 'string' && UUID.test(stored.id)) return { kind: 'id', id: stored.id }
  } catch {
    // Not JSON: malformed, below.
  }
  return { kind: 'malformed' }
}

/** Create `path` holding `text`, only if it does not exist. False when another writer got there first. */
function createExclusive(path: string, text: string): boolean {
  const staging = `${path}.${process.pid}.${randomUUID()}.tmp`
  writeFileSync(staging, text, { mode: 0o600 })
  try {
    if (process.platform !== 'win32') chmodSync(staging, 0o600)
    try {
      linkSync(staging, path)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
      // A file system without hard links (FAT, some network and FUSE mounts)
      // refuses in words of its own: an exclusive create, which a reader could
      // catch empty for a moment, is the best left.
    }
    try {
      writeFileSync(path, text, { mode: 0o600, flag: 'wx' })
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw error
    }
  } finally {
    try {
      unlinkSync(staging)
    } catch {
      // Already gone.
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The environment id of the Studio whose data directory this is. Never
 * throws for a file it cannot use: at worst the run gets an id of its own,
 * logged, and the file on disk is left as it was. That temporary id is this
 * process's: another process on the same directory that could read the file
 * goes by the kept one meanwhile.
 */
export function readStudioEnvironmentId(dataDir: string, options: { log?: (message: string) => void } = {}): string {
  const path = join(dataDir, STUDIO_ENVIRONMENT_FILENAME)
  const id = idOfRun(path, options.log)
  // Given out: from now on this run goes by it, kept or not.
  if (runOnly.has(path)) handedOut.add(path)
  return id
}

// One answer per run, whoever asks (the RPC, the web door, the tailnet): a
// temporary id must not differ between them.
function idOfRun(path: string, log?: (message: string) => void): string {
  const known = idsThisRun.get(path)
  if (known) return known
  const id = resolve(path, log)
  idsThisRun.set(path, id)
  const kept = read(path)
  if (kept.kind !== 'id' || kept.id !== id) runOnly.add(path)
  return id
}

const idsThisRun = new Map<string, string>()
/** The paths whose id this run holds is its own, not the kept one. */
const runOnly = new Set<string>()
/** The paths whose run-only id was given to a caller: the run is bound to it. */
const handedOut = new Set<string>()

/** How long the strict read waits before each try after the first: five reads over about 1.5 s. */
const KEPT_ID_RETRY_DELAYS_MS: readonly number[] = [100, 200, 400, 800]

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * This Studio's id as kept on disk, for a step that writes it into the data
 * and for the start that refuses without it: the id `readStudioEnvironmentId`
 * gives, but never a temporary one. A file held for a moment (a scanner) is
 * read again a few times before the start is refused; a temporary id of its
 * own tries never answers it, and once the kept id reads, the run goes by
 * it. Throws when the file cannot be read or kept after every try, and when
 * this run already gave a caller a temporary id (one process never goes by
 * two ids), so nothing is written under an id the next run would not have.
 */
export function readKeptStudioEnvironmentId(
  dataDir: string,
  options: { retryDelaysMs?: readonly number[]; beforeRetry?: () => void } = {},
): string {
  const path = join(dataDir, STUDIO_ENVIRONMENT_FILENAME)
  if (handedOut.has(path))
    throw new Error(
      `This BuildDog already went by a temporary id (${idsThisRun.get(path)}) because ${path} could not be read, so its id is not known for good. Nothing was changed: start BuildDog again.`,
    )
  const delays = options.retryDelaysMs ?? KEPT_ID_RETRY_DELAYS_MS
  let kept: Read = { kind: 'absent' }
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    if (attempt > 0) {
      options.beforeRetry?.()
      sleepSync(delays[attempt - 1]!)
    }
    // A run-only id is forgotten, so the lenient read below tries the file
    // again (and makes it, in a fresh folder).
    if (runOnly.has(path)) {
      idsThisRun.delete(path)
      runOnly.delete(path)
    }
    const id = idOfRun(path)
    kept = read(path)
    if (kept.kind === 'id' && kept.id === id && !runOnly.has(path)) return id
  }
  throw new Error(
    `${path} could not be read or kept${kept.kind === 'unreadable' ? ` (${describe(kept.error)})` : ''}, so this BuildDog's id is not known for good. Nothing was changed: make the file readable and start BuildDog again.`,
  )
}

function resolve(path: string, log: ((message: string) => void) | undefined): string {
  // A malformed file is moved aside once, and a lost race is read again once.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const found = read(path)
    if (found.kind === 'id') return found.id
    if (found.kind === 'unreadable') {
      log?.(
        `This BuildDog's id could not be read (${describe(found.error)}); this run goes by a temporary one, and the next reads it again.`,
      )
      return randomUUID()
    }
    if (found.kind === 'malformed') {
      const aside = `${path}.malformed-${Date.now()}-${process.pid}-${randomUUID().slice(0, 8)}`
      try {
        renameSync(path, aside)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          log?.(`This BuildDog's id file held no id and could not be moved aside (${describe(error)}).`)
          return randomUUID()
        }
      }
      // Another process that met the same file may have moved it aside and
      // minted first, so what was just moved can be its new id: put that back.
      const moved = read(aside)
      if (moved.kind === 'id') {
        try {
          linkSync(aside, path)
          unlinkSync(aside)
          return moved.id
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
            // A third process holds the name now: read its id below.
            log?.(`A BuildDog id another process minted was left at ${aside}; this run reads the one in place.`)
            continue
          }
          // No hard links here: a rename puts it back, over nothing, since
          // the name was just found free.
          try {
            renameSync(aside, path)
            return moved.id
          } catch {
            continue
          }
        }
      }
      if (moved.kind === 'malformed')
        log?.(`This BuildDog's id file held no id; it was moved to ${aside} and a new id minted.`)
    }
    const id = randomUUID()
    try {
      if (createExclusive(path, `${JSON.stringify({ id }, null, 2)}\n`)) return id
    } catch (error) {
      log?.(`This BuildDog's id could not be saved (${describe(error)}); this run goes by a temporary one.`)
      return id
    }
    // Another process minted one first: read it on the next pass.
  }
  const last = read(path)
  return last.kind === 'id' ? last.id : randomUUID()
}
