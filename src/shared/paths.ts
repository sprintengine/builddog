/**
 * Canonical path helpers, shared by the renderer and the main process. No
 * Node `path` dependency — all functions work on user-visible workspace and
 * file paths that mix `/` and `\` separators.
 *
 * Relocated verbatim from `src/renderer/src/utils/paths.ts` when the main
 * process began needing the same normalisation; the renderer file remains as a
 * re-export shim, so every existing import site and test keeps working
 * unchanged.
 */

import { distroOfUncPath } from './host-paths'

export function trimPath(pathValue: string): string {
  return pathValue.replace(/[\\/]+$/, '')
}

export function basename(pathValue: string): string {
  const parts = trimPath(pathValue)
    .split(/[\\/]+/)
    .filter(Boolean)
  return parts.at(-1) ?? pathValue
}

/**
 * What a person calls each of some folders that are named side by side: its
 * last name, with as many of the folders above as it takes to tell two of the
 * same name apart (`shop/api` and `admin/api`).
 */
export function folderNamesApart(folders: readonly string[]): string[] {
  const parts = folders.map((folder) => folder.split(/[\\/]+/u).filter(Boolean))
  const tail = (index: number, length: number): string => parts[index]!.slice(-length).join('/')
  return folders.map((folder, index) => {
    const deepest = parts[index]!.length
    const others = folders.flatMap((other, at) => (trimPath(other) === trimPath(folder) ? [] : at))
    for (let length = 1; length < deepest; length += 1)
      if (!others.some((at) => tail(at, length) === tail(index, length))) return tail(index, length)
    return deepest === 0 ? folder : tail(index, deepest)
  })
}

/** The same for one folder, as it is called among `all` of them. */
export function folderNameAmong(all: readonly string[], folder: string): string {
  const names = folderNamesApart(all)
  return names[all.indexOf(folder)] ?? basename(folder)
}

export function parentPath(pathValue: string): string {
  const trimmed = trimPath(pathValue)
  const index = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (index <= 0) return trimmed
  return trimmed.slice(0, index)
}

export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return trimPath(a).toLowerCase() === trimPath(b).toLowerCase()
}

export function pathSeparatorFor(pathValue: string): '/' | '\\' {
  return pathValue.includes('\\') && !pathValue.includes('/') ? '\\' : '/'
}

/**
 * True when `pathValue` IS `parentPath`, or sits under it.
 *
 * The one containment check for user-visible paths: separator inferred from
 * the parent (so a Windows path compares on `\\` and a posix one on `/`), and
 * case-SENSITIVE — these are paths the app was handed, compared against paths
 * the app was handed, not paths it resolved. Four byte-identical copies of it
 * lived in `modelRegistry`, `editorBuffers`, `FileExplorer` and `agentsSlice`.
 *
 * Not the same predicate as the main process's `isPathInsideOrEqual`, which
 * resolves both sides through Node's `path` first; this one never touches the
 * filesystem or the cwd.
 */
export function isPathOrChild(pathValue: string, parentPath: string): boolean {
  if (pathValue === parentPath) return true
  return pathValue.startsWith(`${parentPath}${pathSeparatorFor(parentPath)}`)
}

export function pathJoin(basePath: string, ...segments: string[]): string {
  const separator = pathSeparatorFor(basePath)
  return [trimPath(basePath), ...segments.map((segment) => segment.replace(/^[\\/]+|[\\/]+$/g, ''))]
    .filter(Boolean)
    .join(separator)
}

export function joinFilePath(basePath: string, childPath: string): string {
  const separator = pathSeparatorFor(basePath)
  return `${trimPath(basePath)}${separator}${childPath.replace(/^[\\/]+/, '')}`
}

export function isAbsoluteFilePath(pathValue: string): boolean {
  return pathValue.startsWith('/') || pathValue.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(pathValue)
}

/**
 * A path as it should land on the clipboard: a Windows path (`C:\…`, `C:/…`,
 * `\\server\share\…`) with its own backslashes, anything else untouched. The
 * app keeps Windows paths with `/` in places (a join onto a relative path, git's
 * own output), and `C:/repo/src/a.ts` pasted into Explorer or a `cmd` prompt is
 * not a path there.
 */
export function clipboardPath(pathValue: string): string {
  if (!/^[A-Za-z]:[\\/]/.test(pathValue) && !pathValue.startsWith('\\\\')) return pathValue
  return pathValue.replace(/\//g, '\\')
}

/**
 * Collapses `.`, `..` and repeated separators, keeping the root (a leading
 * separator, or a `C:` drive) so `..` can never climb out of it.
 *
 * Exported because `terminalOscLinks.ts` needs the SAME answer: a path that
 * arrives as an OSC 8 `file:` URI and one the heuristic provider matched in the
 * output are both judged by their prefix, so two normalisations would mean a
 * `..` that reads as inside the workspace through one route and outside it
 * through the other.
 */
export function normalizePath(pathValue: string): string {
  const separator = pathSeparatorFor(pathValue)
  const normalized = pathValue.replace(/[\\/]+/gu, separator)
  const drive = /^[A-Za-z]:[\\/]/u.exec(normalized)?.[0]?.slice(0, 2) ?? ''
  const absoluteRoot = !drive && normalized.startsWith(separator) ? separator : ''
  const root = drive ? `${drive}${separator}` : absoluteRoot
  const rest = root ? normalized.slice(root.length) : normalized
  const segments: string[] = []

  for (const segment of rest.split(separator)) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length > 0 && segments.at(-1) !== '..') {
        segments.pop()
      } else if (!root) {
        segments.push(segment)
      }
      continue
    }
    segments.push(segment)
  }

  return `${root}${segments.join(separator)}` || root || '.'
}

/**
 * `normalizePath`, keeping a UNC path's `\\server\share` whole. The normaliser
 * collapses every run of separators, so `\\wsl.localhost\Ubuntu\…` handed to it
 * as it is would come back as a path on the current drive; and a `..` has to
 * stop at the share, as it stops at a drive. A posix `//x` is not a share and
 * is collapsed as it always was.
 */
export function normalizeResolvedPath(pathValue: string): string {
  const unc = /^\\\\[^\\/]/u.test(pathValue) || distroOfUncPath(pathValue) !== null
  if (!unc) return normalizePath(pathValue)
  const [server = '', share = '', ...rest] = pathValue.slice(2).split(/[\\/]+/u)
  const root = `\\\\${server}\\${share}`
  const tail = normalizePath(`\\${rest.join('\\')}`)
  return tail === '\\' ? root : `${root}${tail}`
}

/**
 * An absolute path in the one spelling that its own machine writes: no `.`,
 * `..` or doubled separator, and only backslashes on Windows. Another
 * machine's Studio refuses any other spelling from a client that it holds to
 * its known folders (`isPlainAbsolutePath`), and a relative path that a reply
 * names is joined onto the chat's folder with `/`.
 */
export function plainFilePath(pathValue: string): string {
  return normalizeResolvedPath(clipboardPath(pathValue))
}

/**
 * Lowercase alphanumeric slug with `-` separators and stripped boundary hyphens.
 * Returns an empty string if the value yields no slug content; callers add a fallback.
 */
export function slugify(value: string | null | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}
