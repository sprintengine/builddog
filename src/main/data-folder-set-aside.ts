import type { StudioPlatform } from '../server/platform/platform'
import { prepareDesktopDataFolder, type DesktopDataFolderDeps } from '../server/core/desktop-data-folder'

// The shell's first act on `userData` (`server/core/desktop-data-folder.ts`):
// a folder an older build wrote is set aside before any service reads it. The
// first window to ask is told where it went, once.

let setAsideTo: string | null = null

/** Run by the app's entry, before the app proper is loaded. */
export function prepareDataFolderAtStart(platform: StudioPlatform, deps: DesktopDataFolderDeps = {}): void {
  const result = prepareDesktopDataFolder(platform, deps)
  if (result.ok) setAsideTo = result.prepared.setAsideTo
}

/** Where this start set an older folder aside, to the first window that asks; null after, and when it did not. */
export function takeDataFolderSetAside(): string | null {
  const path = setAsideTo
  setAsideTo = null
  return path
}
