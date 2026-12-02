import { mkdirSync } from 'node:fs'

import type { DiagnosticLogInput } from '../../shared/ipc/diagnostics'
import { errorMessage } from '../../shared/errors'
import { writeDiagnosticLog } from '../../main/diagnostics-service'
import type { StudioPlatform } from '../platform/platform'
import {
  acquireDataDirLock,
  displacedServerStillRunning,
  recordDisplacedServer,
  waitForDisplacedServer,
  type DataDirLock,
} from './data-dir'
import { prepareDataFolder, type PreparedDataFolder } from '../environment/data-format'

// The desktop's data folder is Electron's `userData`, which the shell's own
// services read as they are built, before the desktop's server is started.
// So the shell sets aside a folder an older build wrote (`data-format.ts`)
// first thing, before any of them reads it; the desktop's server then only
// checks the format (`take-data-dir.ts`). Kept apart from `take-data-dir.ts`
// so the app's entry does not load the database to run it.

export type DesktopDataFolder = { ok: true; prepared: PreparedDataFolder } | { ok: false; message: string }

export type DesktopDataFolderDeps = {
  acquire?: typeof acquireDataDirLock
  recordDisplaced?: typeof recordDisplacedServer
  isRunning?: (pid: number) => boolean
  waitForServerMs?: number
  pollMs?: number
  now?: () => Date
  log?: (diagnostic: DiagnosticLogInput) => void
}

/**
 * Take the run lock as the desktop does (a BuildDog server on the folder is
 * displaced and waited for), set aside a folder an older build wrote, and
 * give the lock back for the desktop's server to take. A failure is returned
 * in words, never thrown: the desktop's server then refuses the start, and
 * every window shows why.
 */
export function prepareDesktopDataFolder(
  platform: StudioPlatform,
  deps: DesktopDataFolderDeps = {},
): DesktopDataFolder {
  const dataDir = platform.paths.dataDir()
  const log = deps.log ?? ((diagnostic) => void writeDiagnosticLog(diagnostic))
  let lock: DataDirLock | null = null
  try {
    mkdirSync(dataDir, { recursive: true })
    const taken = (deps.acquire ?? acquireDataDirLock)(dataDir, 'desktop', { takeOver: () => true })
    if (taken.ok) {
      lock = taken.lock
      const server = taken.displaced?.role === 'server' && taken.displaced.pid > 0 ? taken.displaced : null
      if (server) (deps.recordDisplaced ?? recordDisplacedServer)(dataDir, server)
    }
  } catch {
    // Run without it, as the desktop's server does: this app's single-instance
    // lock already keeps a second desktop off the folder.
  }
  try {
    const still = waitForDisplacedServer(dataDir, deps)
    if (still) return { ok: false, message: displacedServerStillRunning(dataDir, still) }
    const prepared = prepareDataFolder(dataDir, {
      version: platform.identity.version(),
      layout: { kind: 'desktop' },
      ...(deps.now ? { now: deps.now } : {}),
      log: (message) => log({ level: 'warning', source: 'workspace', title: 'Data folder set aside', message }),
    })
    return { ok: true, prepared }
  } catch (error) {
    const message = errorMessage(error)
    log({ level: 'error', source: 'workspace', title: 'Data folder not prepared', message })
    return { ok: false, message }
  } finally {
    lock?.release()
  }
}
