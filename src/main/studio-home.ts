import { homedir } from 'node:os'
import { join } from 'node:path'

import { STUDIO_HOME_DIR, WINDOWS_LOCAL_DIR_NAME } from '../shared/data-folder-names'

/** The app's folder in `home`: `<home>/.builddog`. */
export function studioHomeDir(home: string = homedir()): string {
  return join(home, STUDIO_HOME_DIR)
}

/** Windows' local application data folder, where the managed Node lives (`managed-runtime.ts`). */
export function windowsLocalAppData(env: NodeJS.ProcessEnv = process.env): string {
  // not-copy: a folder name on disk, not words that a person reads.
  return env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local')
}

/** The app's folder in Windows' local application data: `BuildDog`. */
export function windowsLocalDir(localAppData: string = windowsLocalAppData()): string {
  return join(localAppData, WINDOWS_LOCAL_DIR_NAME)
}
