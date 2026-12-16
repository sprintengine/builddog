import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { LEGACY_WINDOWS_LOCAL_DIR_NAME, STUDIO_HOME_DIR, WINDOWS_LOCAL_DIR_NAME } from '../shared/data-folder-names'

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

/** The app's folder in `home`: `<home>/.builddog`. */
export function studioHomeDir(home: string = homedir()): string {
  return join(home, STUDIO_HOME_DIR)
}

/** Windows' local application data folder, where the managed Node lives (`managed-runtime.ts`). */
export function windowsLocalAppData(env: NodeJS.ProcessEnv = process.env): string {
  // not-copy: a folder name on disk, not words that a person reads.
  return env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local')
}

/** The app's folder in Windows' local application data: `BuildDog`, or `SprintEngine` until that has moved. */
export function windowsLocalDir(localAppData: string = windowsLocalAppData()): string {
  return renamedFolder(localAppData, WINDOWS_LOCAL_DIR_NAME, LEGACY_WINDOWS_LOCAL_DIR_NAME)
}

/** Main's answer for Windows' local application data folder, the same way. */
export function settleWindowsLocalDir(localAppData: string, folder: string): void {
  settled.set(join(localAppData, WINDOWS_LOCAL_DIR_NAME), folder)
}

/** For a suite that changes a home's folders between cases. */
export function forgetStudioHomes(): void {
  settled.clear()
}
