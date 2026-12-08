import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import type { DiagnosticLogInput } from '../../shared/ipc/diagnostics'
import { writeDiagnosticLog } from '../../main/diagnostics-service'
import type { StudioPlatform } from '../platform/platform'
import {
  acquireDataDirLock,
  displacedServerRunning,
  displacedServerStillRunning,
  recordDisplacedServer,
  readDataDirSecrets,
  recordDataDirSecrets,
  type DataDirHolder,
  type DataDirLock,
  type StudioRole,
  waitForDisplacedServer,
} from './data-dir'
import { errorMessage } from '../../shared/errors'
import { prepareDataFolder, serverKeeps, type PrepareDataFolderOptions } from '../environment/data-format'
import { readKeptStudioEnvironmentId } from '../environment/environment-id'
import { openStudioDatabase, type StudioDatabase } from '../db/database'
import { copy } from '../../shared/copy'

// How a core takes its data directory: the run lock, then the record of whose
// cipher seals it. The two roles answer a problem in opposite ways.
//
// A server refuses: a held directory, one it cannot write, one the desktop's
// keychain sealed while its own cipher could seal into it. It exits and says
// why, since running anyway would make it a second writer.
//
// The desktop's server starts whatever is wrong with the directory's lock or
// record (no permission, a full disk, a file an antivirus holds open): that
// is reported and it runs without them, as builds before either existed did.
// And the desktop wins the directory: it holds Electron's single-instance lock
// for this profile (or is a dev build given a profile of its own), so a lock
// naming a desktop is a previous run's, whatever its process id or its host
// name says (a Mac's host name changes with the network). A lock naming a
// Studio server is taken over too; the server sees it lost its lock and stops,
// and the desktop waits for it to exit before it touches the data: a server
// still writing records after they were moved into the database would lose
// them.
//
// Then the data's format (`data-format.ts`), before the record of the cipher
// is written: data newer than this build reads refuses the start in its own
// words, the lock given back. A folder an older build wrote is set aside
// whole and the start goes on with an empty one: a server moves it itself; the
// desktop's shell moves it before any of its services reads the folder
// (`prepareDesktopDataFolder`), so the desktop's server only checks.

export type TakenDataDir = {
  /** Null only in a desktop that could not take it, and runs without, as builds before the lock did. */
  lock: DataDirLock | null
}

/** Another process holds the data directory. Thrown to a server, which exits rather than run as a second writer. */
export class StudioDataDirBusyError extends Error {
  constructor(
    message: string,
    readonly holder: DataDirHolder,
  ) {
    super(message)
    this.name = 'StudioDataDirBusyError'
  }
}

/** The data directory cannot be used: not creatable, not writable, sealed by a cipher this server would overwrite. */
export class StudioDataDirUnusableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StudioDataDirUnusableError'
  }
}

export type TakeDataDirDeps = {
  acquire?: typeof acquireDataDirLock
  readSecrets?: typeof readDataDirSecrets
  record?: typeof recordDataDirSecrets
  /** Keeps a displaced server's record until its exit is seen (`recordDisplacedServer`). */
  recordDisplaced?: typeof recordDisplacedServer
  /** Brings the data to this build's format, or throws in words (`data-format.ts`). */
  prepareFormat?: (dataDir: string, options: PrepareDataFolderOptions) => void
  log?: (diagnostic: DiagnosticLogInput) => void
  isRunning?: (pid: number) => boolean
  /** How long the desktop waits for a displaced server to exit, and how often it looks; it waits on this thread, before anything is served. */
  waitForServerMs?: number
  pollMs?: number
}

export function takeDataDir(platform: StudioPlatform, role: StudioRole, deps: TakeDataDirDeps = {}): TakenDataDir {
  const log = deps.log ?? ((diagnostic) => void writeDiagnosticLog(diagnostic))
  return role === 'desktop' ? takeForDesktop(platform, deps, log) : takeForServer(platform, deps, log)
}

function takeForDesktop(
  platform: StudioPlatform,
  deps: TakeDataDirDeps,
  log: (diagnostic: DiagnosticLogInput) => void,
): TakenDataDir {
  const dataDir = platform.paths.dataDir()
  const acquire = deps.acquire ?? acquireDataDirLock
  const report = (title: string, message: string, error?: unknown) =>
    log({
      level: 'warning',
      source: 'workspace',
      title,
      message,
      ...(error === undefined ? {} : { details: errorMessage(error) }),
    })

  let lock: DataDirLock | null = null
  try {
    mkdirSync(dataDir, { recursive: true })
    const taken = acquire(dataDir, 'desktop', { takeOver: () => true })
    if (taken.ok) {
      lock = taken.lock
      const server = taken.displaced?.role === 'server' && taken.displaced.pid > 0 ? taken.displaced : null
      if (server) {
        // not-copy: This goes only to the diagnostics log, so no person reads it as copy.
        report(
          'A BuildDog server had this data directory open',
          `A BuildDog server (pid ${server.pid}) was running against this app's data directory. ` +
            'The app has taken it over; the server stops, and the app waits for it before reading the data.',
        )
        // Kept until its exit is seen, by this start or a later one.
        ;(deps.recordDisplaced ?? recordDisplacedServer)(dataDir, server)
      }
    } else {
      // not-copy: This goes only to the diagnostics log, so no person reads it as copy.
      report('Data directory in use', taken.message)
    }
  } catch (error) {
    // not-copy: This goes only to the diagnostics log, so no person reads it as copy.
    report(
      'Data directory lock not taken',
      'The app runs without its data directory lock, so a BuildDog server started against it is not refused.',
      error,
    )
  }
  // This start's displaced server, or one an earlier start gave up waiting
  // for: nothing is read until it has gone.
  const still = waitForDisplacedServer(dataDir, deps)
  if (still) {
    lock?.release()
    throw new StudioDataDirUnusableError(displacedServerStillRunning(dataDir, still))
  }

  try {
    // Set aside by the shell before this process started: here it is only
    // checked, since what the shell has read meanwhile is in the folder.
    prepareFormat(deps, log)(dataDir, {
      version: platform.identity.version(),
      layout: { kind: 'desktop' },
      setAside: false,
    })
  } catch (error) {
    lock?.release()
    // Its own words: "this data was written by Studio X; update this server".
    throw new StudioDataDirUnusableError(errorMessage(error))
  }

  try {
    const sealedBy = (deps.readSecrets ?? readDataDirSecrets)(dataDir)
    if (sealedBy === 'server-key') {
      // not-copy: This goes only to the diagnostics log, so no person reads it as copy.
      report(
        'Secrets sealed by a BuildDog server',
        "This data directory's secrets were sealed by a standalone BuildDog server, which the app's keychain cannot open. Saved keys read as not set here.",
      )
    } else {
      ;(deps.record ?? recordDataDirSecrets)(dataDir, 'desktop-keychain')
    }
  } catch (error) {
    // not-copy: This goes only to the diagnostics log, so no person reads it as copy.
    report(
      'Data directory record not written',
      'The app could not record that its keychain seals this directory.',
      error,
    )
  }

  try {
    // This Studio's id as kept on disk (made on a fresh folder). Windows keep
    // this Studio's chats at their address, which is this id: a run under an
    // id that lasts one run would keep them under keys the next never reads,
    // so a file that is there and does not read refuses the start, naming it.
    readKeptStudioEnvironmentId(dataDir)
  } catch (error) {
    lock?.release()
    throw new StudioDataDirUnusableError(errorMessage(error))
  }
  return { lock }
}

function prepareFormat(
  deps: TakeDataDirDeps,
  log: (diagnostic: DiagnosticLogInput) => void,
): (dataDir: string, options: PrepareDataFolderOptions) => void {
  return (
    deps.prepareFormat ??
    ((dataDir, options) =>
      void prepareDataFolder(dataDir, {
        ...options,
        log: (message) => log({ level: 'warning', source: 'workspace', title: 'Data folder set aside', message }),
      }))
  )
}

function takeForServer(
  platform: StudioPlatform,
  deps: TakeDataDirDeps,
  log: (diagnostic: DiagnosticLogInput) => void,
): TakenDataDir {
  const dataDir = platform.paths.dataDir()
  const unusable = (error: unknown): never => {
    throw new StudioDataDirUnusableError(
      copy.server.core.takeDataDir.theDataDirectoryCannotBe(dataDir, errorMessage(error)),
    )
  }
  let taken: ReturnType<typeof acquireDataDirLock>
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 })
    taken = (deps.acquire ?? acquireDataDirLock)(dataDir, 'server')
  } catch (error) {
    return unusable(error)
  }
  if (!taken.ok) throw new StudioDataDirBusyError(taken.message, taken.holder)
  const lock = taken.lock
  // A server the desktop displaced and has not yet seen exit: it may still be writing.
  const still = displacedServerRunning(dataDir, { isRunning: deps.isRunning })
  if (still) {
    lock.release()
    throw new StudioDataDirBusyError(displacedServerStillRunning(dataDir, still), still)
  }
  try {
    // Before the record of the cipher is written: it goes with the rest of an
    // older folder. A desktop's folder (Chromium's profile in it) moves only
    // what is BuildDog's, as the desktop would.
    prepareFormat(deps, log)(dataDir, {
      version: platform.identity.version(),
      // not-copy: The name of a file that Chromium writes, which code looks for on disk.
      layout: existsSync(join(dataDir, 'Local State'))
        ? { kind: 'desktop' }
        : { kind: 'server', keep: serverKeeps(dataDir, platform.paths.logsDir()) },
    })
  } catch (error) {
    lock.release()
    // Its own words: "this data was written by Studio X; update this server".
    throw new StudioDataDirUnusableError(errorMessage(error))
  }
  try {
    const sealedBy = (deps.readSecrets ?? readDataDirSecrets)(dataDir)
    if (sealedBy === 'desktop-keychain' && platform.secrets.available()) {
      throw new StudioDataDirUnusableError(copy.server.core.takeDataDir.holdsSecretsTheDesktopsKeychain(dataDir))
    }
    if (sealedBy === null && platform.secrets.available()) (deps.record ?? recordDataDirSecrets)(dataDir, 'server-key')
  } catch (error) {
    lock.release()
    if (error instanceof StudioDataDirUnusableError) throw error
    return unusable(error)
  }
  try {
    readKeptStudioEnvironmentId(dataDir)
  } catch (error) {
    lock.release()
    throw new StudioDataDirUnusableError(errorMessage(error))
  }
  return { lock }
}

/**
 * The data folder's database, opened once its format is this build's. One
 * that cannot be opened (damaged, on a file system without WAL, changed by a
 * newer Studio) stops the start in its own words, the lock given back: there
 * is no way to run without it, and none to run on an empty one in its place.
 */
export function openDataDirDatabase(
  dataDir: string,
  lock: DataDirLock | null,
  open: (dataDir: string) => StudioDatabase = openStudioDatabase,
): StudioDatabase {
  try {
    return open(dataDir)
  } catch (error) {
    lock?.release()
    throw new StudioDataDirUnusableError(errorMessage(error))
  }
}
