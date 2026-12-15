import { relative, resolve } from 'node:path'
import { copy } from '../../shared/copy'

// Shared safety rules for serving an extension's code. Every entry (its
// worker's `main`, its surfaces' `entry`) must resolve strictly inside its folder —
// `..` traversal, absolute paths, and NUL bytes are rejected — and any message
// that might reach the renderer must not leak absolute filesystem paths.

export function resolveContainedEntry(moduleRoot: string, entryRelative: string, field: string): string {
  return resolveContainedPath(moduleRoot, entryRelative, field)
}

/**
 * The containment rule itself: `candidate` resolved against `moduleRoot` must
 * name something strictly inside it. Shared by the entry bundles and by the
 * skill directories a module registers — a module pointing `sourceDir` at
 * `../../.ssh` is the same escape as an entry doing it.
 */
export function resolveContainedPath(moduleRoot: string, candidate: string, field: string): string {
  const root = resolve(moduleRoot)
  const resolved = resolve(root, candidate)
  const rootRelative = relative(root, resolved)
  if (
    rootRelative.length === 0 ||
    rootRelative.startsWith('..') ||
    rootRelative.includes('\0') ||
    resolve(root, rootRelative) !== resolved
  ) {
    throw new Error(copy.main.modules.entryContainment.mustResolveInsideTheModule(field))
  }
  return resolved
}

// The message-sanitation half lives in shared code (the renderer-side loader
// applies the same rule to its own load errors); re-exported here so main-side
// callers keep one import for both containment rules.
export { sanitizeEntryMessage } from '../../shared/modules/entry-messages'
