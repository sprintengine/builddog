import { copy } from '../../../shared/copy'

/** What "show this file where it lives" is called on this platform. */
export function revealLabel(platform: string): string {
  if (platform === 'darwin') return copy.utils.revealLabel.revealInFinder
  if (platform === 'win32') return copy.utils.revealLabel.showInExplorer
  return copy.utils.revealLabel.showInFileManager
}
