import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'

import { flushFileSync, flushFolderSync, writeFileAtomicSync } from '../platform/atomic-file'

import { STUDIO_DATABASE_FILENAME } from './database'
import { SyncConnection } from './sqlite'

// The one copy of the database Studio keeps: the one taken before the first
// step of the latest upgrade, which an older build can still read, since it
// is taken with `VACUUM INTO` before that step opens (and so migrates) the
// database. Every step of an upgrade takes a copy before it runs, the way back
// should that step fail; once the upgrade has finished, all but the first go.
// An upgrade a crash cut short names its first copy in `upgrade.json`, so the
// start that finishes it keeps that copy rather than its own first. Before
// the first step there is no database, and the files the builds before it
// wrote are the way back. There is no daily copy (owner decision 2026-11-25).

export const DATABASE_COPIES_DIRNAME = 'database-copies'

/** The copy taken before the step to `format`, relative to the data folder. */
export function databaseCopyName(format: number): string {
  return join(DATABASE_COPIES_DIRNAME, `studio-before-format-${format}.sqlite`)
}

/**
 * Copy the folder's database to `relative` (one consistent file, the WAL's
 * commits included: `VACUUM INTO`), flushed to the disk before it is named.
 * Only while nothing else has the database open: at start, before the server
 * opens it.
 */
export function copyStudioDatabase(dataDir: string, relative: string): void {
  mkdirSync(join(dataDir, DATABASE_COPIES_DIRNAME), { recursive: true, mode: 0o700 })
  const target = join(dataDir, relative)
  const partial = `${target}.partial`
  rmSync(partial, { force: true })
  const connection = new SyncConnection(join(dataDir, STUDIO_DATABASE_FILENAME))
  try {
    connection.run('VACUUM INTO ?', [partial])
  } finally {
    connection.close()
  }
  if (process.platform !== 'win32') chmodSync(partial, 0o600)
  flushFileSync(partial)
  renameSync(partial, target)
}

/** Where an upgrade in progress names the copy it keeps once it has finished. */
const UPGRADE_FILENAME = 'upgrade.json'

const COPY_NAME = /^studio-before-format-(\d+)\.sqlite$/u

/**
 * The copy the upgrade in progress keeps: the one its first step took, as
 * `upgrade.json` names it. Null when no upgrade is in progress. A note that
 * names a copy no longer there (its step was undone, and its copy with it)
 * names nothing, and goes. A note that does not read (a power cut as it was
 * written) is never read as "no upgrade": the oldest copy in the folder is
 * kept instead, which is at least as old as the one the note named, the note
 * is written again naming it, and `log` says so. Without that, a later copy
 * would be kept and the one the build before reads deleted.
 */
export function upgradeDatabaseCopy(dataDir: string, log: (message: string) => void = () => undefined): string | null {
  const folder = join(dataDir, DATABASE_COPIES_DIRNAME)
  const note = join(folder, UPGRADE_FILENAME)
  let text: string
  try {
    text = readFileSync(note, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    text = ''
  }
  let keep: unknown = null
  try {
    keep = (JSON.parse(text) as { keep?: unknown } | null)?.keep
  } catch {
    // Said below.
  }
  // A bare copy's name in the copies folder, never a path out of it.
  if (typeof keep === 'string' && COPY_NAME.test(keep)) {
    const name = join(DATABASE_COPIES_DIRNAME, keep)
    if (existsSync(join(dataDir, name))) return name
    rmSync(note, { force: true })
    flushFolderSync(folder)
    return null
  }
  const oldest = oldestDatabaseCopy(folder)
  if (!oldest) {
    rmSync(note, { force: true })
    flushFolderSync(folder)
    log(`${note} did not read, and there is no database copy to keep; it was removed.`)
    return null
  }
  markUpgradeDatabaseCopy(dataDir, join(DATABASE_COPIES_DIRNAME, oldest))
  log(
    `${note} did not read, so the oldest database copy, ${oldest}, is kept as the way back to the build before this upgrade.`,
  )
  return join(DATABASE_COPIES_DIRNAME, oldest)
}

/** The lowest-numbered `studio-before-format-<n>.sqlite` in the copies folder, by name. */
function oldestDatabaseCopy(folder: string): string | null {
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return null
  }
  let oldest: { name: string; format: number } | null = null
  for (const name of names) {
    const format = Number(COPY_NAME.exec(name)?.[1] ?? NaN)
    if (Number.isSafeInteger(format) && (!oldest || format < oldest.format)) oldest = { name, format }
  }
  return oldest?.name ?? null
}

/**
 * Name `copy` (relative to the data folder) as the one this upgrade keeps,
 * durably (its contents and its name both on the disk) before the step it
 * was taken for changes anything: a crash or power cut before the upgrade
 * finishes leaves it named for the start that finishes it.
 */
export function markUpgradeDatabaseCopy(dataDir: string, copy: string): void {
  const folder = join(dataDir, DATABASE_COPIES_DIRNAME)
  writeFileAtomicSync(join(folder, UPGRADE_FILENAME), `${JSON.stringify({ keep: basename(copy) })}\n`, {
    mode: 0o600,
    durable: true,
  })
}

/**
 * The upgrade has finished: remove every copy but `keep` (relative to the data
 * folder), and any copy a stop cut short, then the note naming it last, so a
 * crash partway leaves the note for the next start to finish this from.
 */
export function keepOnlyDatabaseCopy(dataDir: string, keep: string): void {
  const folder = join(dataDir, DATABASE_COPIES_DIRNAME)
  let names: string[]
  try {
    names = readdirSync(folder)
  } catch {
    return
  }
  for (const name of names) {
    if (join(DATABASE_COPIES_DIRNAME, name) === keep || name === UPGRADE_FILENAME) continue
    rmSync(join(folder, name), { force: true, recursive: true })
  }
  flushFolderSync(folder)
  rmSync(join(folder, UPGRADE_FILENAME), { force: true })
  flushFolderSync(folder)
}
