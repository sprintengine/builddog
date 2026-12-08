import type { StudioPlatform } from '../server/platform/platform'
import { prepareDesktopDataFolder, type DesktopDataFolderDeps } from '../server/core/desktop-data-folder'
import { copy } from '../shared/copy'

// The shell's first act on `userData` (`server/core/desktop-data-folder.ts`):
// a folder an older build wrote is set aside before any service reads it, and
// the diagnostics log says where it went. A folder that could not be set aside,
// or that a newer build wrote, refuses the start: no service is built over it,
// the person is told why, and the app quits.

/** Run by the app's entry, before the app proper is loaded: the refusal in words, or null to go on. */
export function prepareDataFolderAtStart(platform: StudioPlatform, deps: DesktopDataFolderDeps = {}): string | null {
  const result = prepareDesktopDataFolder(platform, deps)
  return result.ok ? null : result.message
}

export type StartRefusalDeps = {
  whenReady: () => Promise<unknown>
  /** A box with the words, and the buttons Open log and Quit; answers the index of the one pressed. */
  ask: (box: { title: string; message: string; detail: string; buttons: string[] }) => Promise<number>
  openLogs: () => Promise<unknown>
  exit: (code: number) => void
}

/** Say why the app cannot start on its data folder, offer the log, and quit. Nothing else is built. */
export async function refuseStartOverDataFolder(message: string, deps: StartRefusalDeps): Promise<void> {
  await deps.whenReady()
  const pressed = await deps.ask({
    title: copy.main.dataFolderSetAside.buildDogCannotStart,
    message: copy.main.dataFolderSetAside.buildDogCannotStartOnIts,
    detail: message,
    buttons: [copy.main.dataFolderSetAside.openLog, copy.main.dataFolderSetAside.quit],
  })
  if (pressed === 0) await deps.openLogs().catch(() => undefined)
  deps.exit(1)
}
