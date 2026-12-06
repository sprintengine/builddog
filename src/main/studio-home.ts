import { existsSync, lstatSync, readlinkSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'

import {
  LEGACY_STUDIO_HOME_DIR,
  LEGACY_WINDOWS_LOCAL_DIR_NAME,
  STUDIO_HOME_DIR,
  WINDOWS_LOCAL_DIR_NAME,
} from '../shared/data-folder-names'

// Which folder in a home is the app's own: `~/.builddog`, or `~/.sprintengine`
// while that one has not been moved yet.
//
// Every process answers the same way from what is on disk, so a hook script,
// the desktop's server and main agree without being told: the new folder when
// it exists, else the old one when that exists, else the new one, made by
// whoever writes there first. Main moves the old folder at start
// (`data-folders/data-folders-at-start.ts`) and says what it settled on here,
// so a move that failed keeps this whole run on the old folder.
//
// A home on another machine (a WSL distribution, as this process reaches it
// over `\\wsl.localhost`) is answered by the same rule, read through that
// path: the server inside the distribution answers it the same way from its
// side, and nothing moves a remote home's folder yet.

const settled = new Map<string, string>()

/** The renamed folder in `parent`: `next` when it exists, else `legacy` when that exists, else `next`. */
function renamedFolder(parent: string, next: string, legacy: string): string {
  const key = join(parent, next)
  const known = settled.get(key)
  if (known) return known
  if (existsSync(key)) {
    settled.set(key, key)
    return key
  }
  const old = join(parent, legacy)
  if (existsSync(old)) {
    settled.set(key, old)
    return old
  }
  // Neither yet: not remembered, so the folder whoever writes first makes is found next time.
  return key
}

/** The app's folder in `home`: `<home>/.builddog`, or `<home>/.sprintengine` until that has moved. */
export function studioHomeDir(home: string = homedir()): string {
  return renamedFolder(home, STUDIO_HOME_DIR, LEGACY_STUDIO_HOME_DIR)
}

/** Windows' local application data folder, where the managed Node lives (`managed-runtime.ts`). */
export function windowsLocalAppData(env: NodeJS.ProcessEnv = process.env): string {
  return env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local')
}

/** The app's folder in Windows' local application data: `BuildDog`, or `SprintEngine` until that has moved. */
export function windowsLocalDir(localAppData: string = windowsLocalAppData()): string {
  return renamedFolder(localAppData, WINDOWS_LOCAL_DIR_NAME, LEGACY_WINDOWS_LOCAL_DIR_NAME)
}

/** The app's folder's name in `home`, for a path spelled for another machine's shell. */
export function studioHomeDirName(home: string = homedir()): string {
  return basename(studioHomeDir(home))
}

/** Main's answer once it has moved, or failed to move, the folder at start. */
export function settleStudioHome(home: string, folder: string): void {
  settled.set(join(home, STUDIO_HOME_DIR), folder)
}

/** Main's answer for Windows' local application data folder, the same way. */
export function settleWindowsLocalDir(localAppData: string, folder: string): void {
  settled.set(join(localAppData, WINDOWS_LOCAL_DIR_NAME), folder)
}

/** For a suite that changes a home's folders between cases. */
export function forgetStudioHomes(): void {
  settled.clear()
}

/**
 * Remove the link an earlier move left at the old path, once the folder it led
 * to is gone: the uninstall took the last of the app's files out. A link that
 * still leads somewhere, or anything that is not a link, is left alone.
 */
export function removeDanglingLegacyHomeLink(home: string): boolean {
  const legacy = join(home, LEGACY_STUDIO_HOME_DIR)
  try {
    if (!lstatSync(legacy).isSymbolicLink()) return false
    const target = resolve(home, readlinkSync(legacy))
    if (existsSync(target)) return false
    if (basename(target) !== STUDIO_HOME_DIR) return false
    unlinkSync(legacy)
    return true
  } catch {
    return false
  }
}
