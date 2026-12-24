import { STUDIO_HOME_DIR } from './data-folder-names'

/**
 * The folder that Dog, the app's former orchestrator, ran in:
 * `<home>/.builddog/dog`. He was removed on 2026-12-23, and his settled chat is
 * still in that folder on every machine where he was used. It was the app's own
 * folder and never a project, so no list of projects offers it.
 */
export function isDogFolder(path: string): boolean {
  const segments = path
    .trim()
    .split(/[\\/]+/u)
    .filter(Boolean)
  // Something must stand above `.builddog`, which is the home folder.
  return segments.length >= 3 && segments.at(-1) === 'dog' && segments.at(-2) === STUDIO_HOME_DIR
}
