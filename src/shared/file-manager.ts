import { copy } from './copy'

/**
 * What this system calls its file manager, for a sentence ("shown in Finder").
 * The name belongs to the system: "Finder" is only true on a Mac.
 */
export function fileManagerName(platform: string): string {
  if (platform === 'darwin') return copy.shared.fileManager.finder
  if (platform === 'win32') return copy.shared.fileManager.explorer
  return copy.shared.fileManager.yourFileManager
}
