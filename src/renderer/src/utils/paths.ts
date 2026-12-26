/**
 * Renderer shim over the shared canonical path helpers.
 *
 * The implementations relocated to `src/shared/paths.ts`
 * (the main process shares the pure
 * Engine corpus, which reads these helpers), following the established shim
 * path resolution). Existing renderer import
 * sites and tests keep working unchanged.
 */
import { isPathOrChild, trimPath } from '../../../shared/paths'

export * from '../../../shared/paths'

/**
 * Where a path is after `fromPath` was renamed or moved to `toPath`: the new
 * path for it or anything under it, the path itself otherwise.
 */
export function movedTreePath(path: string, fromPath: string, toPath: string): string {
  return isPathOrChild(path, fromPath) ? `${toPath}${path.slice(fromPath.length)}` : path
}

/** A file's path from its workspace's folder, or null for one outside it. */
export function workspaceRelativePath(folderPath: string | null, path: string | null): string | null {
  if (!folderPath || !path) return null
  const root = trimPath(folderPath)
  if (!isPathOrChild(path, root) || path.length <= root.length + 1) return null
  return path.slice(root.length + 1).replaceAll('\\', '/')
}
