import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import type { App } from 'electron'

import {
  LEGACY_STUDIO_HOME_DIR,
  LEGACY_USER_DATA_DIR_NAME,
  LEGACY_WINDOWS_LOCAL_DIR_NAME,
  legacyDevProfileName,
  STUDIO_HOME_DIR,
  userDataDirName,
  WINDOWS_LOCAL_DIR_NAME,
} from '../../shared/data-folder-names'
import { runningDataDirUser } from '../../server/core/data-dir'
import { configureDevUserData } from '../app-instance'
import { liveInstanceInFolderSync } from '../integrations/live-instances'
import { settleStudioHome, settleWindowsLocalDir, windowsLocalAppData } from '../studio-home'
import { keepProjectlessStoreKey } from '../workspace-store'
import {
  describeDataFolderMove,
  moveDataFolder,
  type DataFolderMove,
  type MoveDataFolderOptions,
} from './move-data-folder'

// The app's folders took its new name: `~/.builddog` for the one in the home,
// `BuildDog` (macOS, Windows) or `builddog` (Linux) for Electron's `userData`,
// `builddog-dev-<port>` for a parallel development profile, and, on Windows,
// `%LOCALAPPDATA%\BuildDog` for the managed Node. The entry runs this first,
// before anything opens a file in any of them: before `userData` is read,
// before the single-instance lock (which Electron keys on `userData`), and
// before any service starts. Each old folder is moved to its new name once,
// with a link left behind (`move-data-folder.ts`), and this run uses whichever
// folder the move settled on.
//
// A folder a running BuildDog has open is not moved under it. That is how an
// older build still running beside a newer one (a stable build beside a
// nightly) keeps working: the move waits for a start when it is not running.

type StartApp = Pick<App, 'isPackaged' | 'getPath' | 'setPath' | 'setAppLogsPath'>

export type DataFolderMoveNote = { what: string; move: DataFolderMove }

export type DataFoldersAtStartDeps = {
  platform?: NodeJS.Platform
  home?: string
  /** The from-source profile the build was pinned to (`app-instance.ts`), or null. */
  pinnedUserData?: string | null
  localAppData?: string
  /** Whether a running process has the old `userData` open. */
  userDataInUse?: (dir: string) => boolean
  /** Whether a running BuildDog keeps its entry in the old home folder. */
  homeInUse?: (dir: string) => boolean
  fs?: MoveDataFolderOptions['fs']
}

/** Move each old folder to its new name, point the app at the folders to use, and say what moved. */
export function settleDataFoldersAtStart(app: StartApp, deps: DataFoldersAtStartDeps = {}): DataFolderMoveNote[] {
  const platform = deps.platform ?? process.platform
  const home = deps.home ?? homedir()
  const notes: DataFolderMoveNote[] = []
  const move = (what: string, options: MoveDataFolderOptions): DataFolderMove => {
    const done = moveDataFolder({ platform, ...(deps.fs ? { fs: deps.fs } : {}), ...options })
    notes.push({ what, move: done })
    return done
  }
  const userDataInUse = deps.userDataInUse ?? ((dir: string) => runningDataDirUser(dir) !== null)

  // `userData`: a pinned development profile moves from its old name too. The
  // profile, and its logs folder, are set only once the move has picked it:
  // setting the logs path makes that folder, and a profile that already has
  // one would look like a second copy and never be moved.
  const pinned = deps.pinnedUserData ?? null
  if (pinned) {
    const legacy = legacyDevProfileName(basename(pinned))
    // not-copy: The folder's name only goes into the sentences that the diagnostics log records about the move.
    const profile = legacy
      ? move('the development profile', {
          from: join(dirname(pinned), legacy),
          to: pinned,
          inUse: () => userDataInUse(join(dirname(pinned), legacy)),
        }).folder
      : pinned
    configureDevUserData(app, profile)
  } else {
    const appData = app.getPath('appData')
    const from = join(appData, LEGACY_USER_DATA_DIR_NAME)
    // not-copy: The folder's name only goes into the sentences that the diagnostics log records about the move.
    const moved = move('the app data folder', {
      from,
      to: join(appData, userDataDirName(platform)),
      inUse: () => userDataInUse(from),
    })
    app.setPath('userData', moved.folder)
  }

  // The home folder.
  const legacyHome = join(home, LEGACY_STUDIO_HOME_DIR)
  // Something outside the app can make `~/.builddog` before the app first
  // starts (an extension's key, made with the extension template's `keygen`),
  // so the two home folders are joined rather than the new one used alone.
  // The key that the chats without a project keep their history under, when
  // the move would change it (`workspace-store.ts`).
  keepProjectlessStoreKey(home)
  // not-copy: The folder's name only goes into the sentences that the diagnostics log records about the move.
  const studioHome = move('the home folder', {
    from: legacyHome,
    to: join(home, STUDIO_HOME_DIR),
    join: true,
    inUse: () => (deps.homeInUse ?? ((dir: string) => liveInstanceInFolderSync(dir)))(legacyHome),
  })
  settleStudioHome(home, studioHome.folder)

  // The managed Node on Windows.
  if (platform === 'win32') {
    const localAppData = deps.localAppData ?? windowsLocalAppData()
    // not-copy: The folder's name only goes into the sentences that the diagnostics log records about the move.
    const local = move('the managed Node folder', {
      from: join(localAppData, LEGACY_WINDOWS_LOCAL_DIR_NAME),
      to: join(localAppData, WINDOWS_LOCAL_DIR_NAME),
    })
    settleWindowsLocalDir(localAppData, local.folder)
  }
  return notes
}

/** The sentences worth a line in the diagnostics log: what moved, and what could not. */
export function dataFolderMoveLines(notes: readonly DataFolderMoveNote[]): Array<{ warning: boolean; text: string }> {
  const lines: Array<{ warning: boolean; text: string }> = []
  for (const { what, move } of notes) {
    const text = describeDataFolderMove(move, what)
    if (text) lines.push({ warning: (move.outcome !== 'moved' && move.outcome !== 'joined') || !move.linked, text })
  }
  return lines
}
