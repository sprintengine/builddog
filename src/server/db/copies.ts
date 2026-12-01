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

/**
 * The copy the upgrade in progress keeps: the one its first step took, as
 * `upgrade.json` names it. Null when no upgrade is in progress; a note whose
 * copy is gone (its step was undone, and its copy with it) names nothing, and
 * goes.
 */
export function upgradeDatabaseCopy(dataDir: string): string | null {
  const note = join(dataDir, DATABASE_COPIES_DIRNAME, UPGRADE_FILENAME)
  let keep: unknown
  try {
    keep = (JSON.parse(readFileSync(note, 'utf8')) as { keep?: unknown }).keep
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    keep = null
  }
  // A bare file name in the copies folder, never a path out of it.
  const name = typeof keep === 'string' && keep === basename(keep) ? join(DATABASE_COPIES_DIRNAME, keep) : null
  if (name && existsSync(join(dataDir, name))) return name
  rmSync(note, { force: true })
  return null
}

/**
 * Name `copy` (relative to the data folder) as the one this upgrade keeps,
 * durably, before the step it was taken for changes anything: a crash before
 * the upgrade finishes leaves it named for the start that finishes it.
 */
export function markUpgradeDatabaseCopy(dataDir: string, copy: string): void {
  const folder = join(dataDir, DATABASE_COPIES_DIRNAME)
  writeFileAtomicSync(join(folder, UPGRADE_FILENAME), `${JSON.stringify({ keep: basename(copy) })}\n`, { mode: 0o600 })
  flushFolderSync(folder)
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
}
