import { join } from 'node:path'

import type { App } from 'electron'

import { userDataDirName } from '../shared/data-folder-names'
import { configureDevUserData } from './app-instance'

// Where Electron's `userData` is. The entry runs this first, before anything
// opens a file there: before `userData` is read, before the single-instance
// lock (which Electron keys on `userData`), and before any service starts.

type StartApp = Pick<App, 'isPackaged' | 'getPath' | 'setPath' | 'setAppLogsPath'>

/**
 * Point `userData` at the folder this run uses: the profile that a from-source
 * build was pinned to (with its logs beside it), else `BuildDog` (macOS,
 * Windows) or `builddog` (Linux) in the platform's application data folder.
 */
export function settleUserDataAtStart(
  app: StartApp,
  pinnedUserData: string | null = null,
  platform: NodeJS.Platform = process.platform,
): void {
  if (pinnedUserData) {
    configureDevUserData(app, pinnedUserData)
    return
  }
  app.setPath('userData', join(app.getPath('appData'), userDataDirName(platform)))
}
