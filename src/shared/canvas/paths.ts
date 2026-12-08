// Where a board may live, and how a caller's spelling of a board path is turned
// into the one form the service stores and compares by.
//
// Two places, told apart by the path's shape alone:
//
//   `arch.excalidraw`           no folder: a board in the app's own store, which
//                               lives in the app's data folder, keyed by
//                               project, and never inside the project's
//                               working tree. Main resolves it; nothing else
//                               ever sees where that is.
//   `diagrams/arch.excalidraw`  a folder: that file in the project. Boards made
//                               before the store existed live here, and a
//                               person may name any project folder.
//
// Everything downstream — the board registry, the fs watcher, the tab's "one
// tab per path" rule — keys off the normalized string, so normalization has to
// be total and idempotent: the same board named three ways has to collapse to
// one key, and anything that could escape its root has to be refused here
// rather than at the fs call.

import type { CanvasResult } from './types'
import { canvasFail, canvasOk } from './types'
import { copy } from '../copy'

/**
 * Where a bare name used to land, before boards moved into the app's store.
 * Boards already there are the person's files: they keep opening, listing and
 * saving in place, and a bare name still finds one when the store has no board
 * of that name. Nothing is moved out of it.
 */
export const CANVAS_LEGACY_FOLDER = 'diagrams'

export const CANVAS_FILE_EXTENSION = '.excalidraw'

/**
 * How many boards a listing carries.
 *
 * One number, read by the service (which caps what it returns) and by the tool
 * (which says so when the cap is what the caller is looking at). Two numbers
 * would make "and there may be more" either a lie or impossible to say.
 */
export const CANVAS_LIST_MAX_BOARDS = 200

/** The board a tool targets when the workspace has no recently opened one: `canvas` in the store. */
export const DEFAULT_CANVAS_BOARD_PATH = `canvas${CANVAS_FILE_EXTENSION}`

// Refused wholesale: git's own store, and a dependency tree that is not the
// person's work. A board written into either is either invisible to the project
// or destroyed by the next install. Compared with the case dropped on every
// platform: on two of the three, `.GIT` and `.git` are the same folder, and a
// guard that only catches one spelling is a guard a caller walks around.
const FORBIDDEN_SEGMENTS = new Set(['.git', 'node_modules'])

/**
 * Whether this platform's filesystem reads two spellings of one name as one
 * file. Darwin and Windows do; Linux does not, and there `Arch.excalidraw` and
 * `arch.excalidraw` really are two boards.
 */
export function canvasPathIsCaseInsensitive(platform: string): boolean {
  return platform === 'darwin' || platform === 'win32'
}

/**
 * The key a board is registered and deduplicated under.
 *
 * Two spellings of one path have to collapse to one key wherever the
 * filesystem collapses them to one file — otherwise main holds two board
 * entries, two watchers and two revisions over a single file, and the pane
 * holds two tabs each convinced it owns it. The DISPLAY path keeps whatever
 * spelling it was given; only the key is folded.
 */
export function canvasBoardKeyPath(path: string, platform: string): string {
  return canvasPathIsCaseInsensitive(platform) ? String(path).toLowerCase() : String(path)
}

const NUL = String.fromCharCode(0)

/** How a global board id starts. */
export const CANVAS_BOARD_ID_SCHEME = 'canvas://'

/** A store's key: `ws_` and the first 24 hex of the hash of its folder (`deriveWorkspaceId`). */
const CANVAS_STORE_KEY = /^ws_[0-9a-f]{24}$/

/** Whether a string is a board store's key, the only spelling `store` may take. */
export function isCanvasStoreKey(value: unknown): value is string {
  return typeof value === 'string' && CANVAS_STORE_KEY.test(value)
}

/**
 * The one name a board has that means the same from every chat on a machine:
 * the store it is kept under and its path there. `canvas://ws_…/arch.excalidraw`
 * is a board in that project's store; `canvas://ws_…/diagrams/arch.excalidraw`
 * is that file in the project the store is kept for.
 *
 * A board's file carries no identity of its own (only its elements have ids),
 * and `canvas.excalidraw` is in every store, so a bare name means nothing
 * outside its own project.
 */
export function canvasBoardId(store: string, path: string): string {
  return `${CANVAS_BOARD_ID_SCHEME}${store}/${path}`
}

/**
 * The first message of a chat started to keep working on a board. The same
 * words wherever the chat runs: a chat on a paired machine is started there, and
 * its agent reads this with that machine's tools. It names the board by id so
 * the agent cannot land on a board of the same name of its own. `board` is a
 * path only on a paired machine too old to name its boards, where the chat
 * starts in the board's own project.
 */
export function canvasContinuePrompt(name: string, board: string): string {
  // not-copy: this is the prompt that starts the new chat, which the agent reads as its input.
  return `I want to keep working on the Canvas board "${name}". Pass ${board} as \`board\` to every canvas tool, because a bare name could mean another board. Open it with canvas.open, read it with canvas.describe, then ask me what to change.`
}

/**
 * A caller's board as a global id, when it is spelled as one: null for an
 * ordinary name or path, which `normalizeCanvasPath` then reads. The bare form
 * without the scheme is read too, because the alternative is worse: `ws_…/arch`
 * is a perfectly good project path, and would write a board into the repository.
 * Anything else that starts like an id is refused here, for the same reason.
 */
export function parseCanvasBoardId(input: string): CanvasResult<{ store: string; path: string }> | null {
  if (typeof input !== 'string') return null
  const raw = input.trim().replace(/\\/g, '/')
  const hasScheme = raw.toLowerCase().startsWith(CANVAS_BOARD_ID_SCHEME)
  const body = hasScheme ? raw.slice(CANVAS_BOARD_ID_SCHEME.length) : raw
  const cut = body.indexOf('/')
  const head = cut < 0 ? body : body.slice(0, cut)
  if (!hasScheme && !isCanvasStoreKey(head)) return null
  if (!isCanvasStoreKey(head) || cut < 0) {
    return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardIdIsCanvas(input))
  }
  const path = normalizeCanvasPath(body.slice(cut + 1))
  if (!path.ok) return path
  return canvasOk({ store: head, path: path.value })
}

/**
 * Normalize a caller's board path to a posix `.excalidraw` path: a bare file
 * name for a store board, project-relative otherwise. Accepts a bare name (`arch`), a name with the extension, and any depth
 * of folder. Refuses anything absolute, anything with a drive letter, any `..`
 * segment, any other extension, and the two folders above.
 */
export function normalizeCanvasPath(input: string): CanvasResult<string> {
  if (typeof input !== 'string') return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustBe)
  const raw = input.trim()
  if (!raw) return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustNot)
  if (raw.includes(NUL)) return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustNot2)
  // A Windows caller (or a path pasted out of one) spells the separator the
  // other way; the stored form is posix whatever we were handed.
  const slashed = raw.replace(/\\/g, '/')
  if (/^[A-Za-z]:/.test(slashed)) {
    return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustBe2(input))
  }
  if (slashed.startsWith('/')) {
    return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustBe3(input))
  }

  const segments: string[] = []
  for (const segment of slashed.split('/')) {
    // `a//b` and `a/./b` are the same place as `a/b`, so they normalize rather
    // than fail — `..` cannot, because there is nowhere above the root to go.
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustNot3(input))
    }
    if (FORBIDDEN_SEGMENTS.has(segment.toLowerCase())) {
      return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustNot4(segment, input))
    }
    segments.push(segment)
  }
  if (segments.length === 0) return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustName)

  const last = segments[segments.length - 1]
  // The extension on its own is not a name; without this it would become
  // `.excalidraw.excalidraw` by the dotfile branch below.
  if (last.toLowerCase() === CANVAS_FILE_EXTENSION)
    return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardPathMustName)
  const dot = last.lastIndexOf('.')
  let fileName: string
  if (dot <= 0) {
    // No extension (or a leading dot, which is a hidden file rather than an
    // extension): the caller gave a name, so we give it the one extension.
    fileName = `${last}${CANVAS_FILE_EXTENSION}`
  } else if (last.slice(dot).toLowerCase() === CANVAS_FILE_EXTENSION) {
    // Accepted however it is spelled, and kept exactly as given: a file already
    // on disk as `Arch.EXCALIDRAW` is that person's file, and normalizing its
    // name here would rename it on the next write.
    fileName = last
  } else {
    return canvasFail('invalid_path', copy.shared.canvas.paths.aBoardMustBeA(CANVAS_FILE_EXTENSION, input))
  }

  // A bare name is the common case, and it names a board in the app's store; a
  // caller who named a folder means that folder in the project.
  return canvasOk([...segments.slice(0, -1), fileName].join('/'))
}

/**
 * Whether a normalized board path names a board in the app's store rather than
 * a file in the project: the store is flat, so a path with no folder is one of
 * its boards and a path with a folder never is.
 */
export function canvasBoardIsInStore(path: string): boolean {
  return !String(path).replace(/\\/g, '/').includes('/')
}

/**
 * The legacy spelling of a bare board name, or null when the caller named a
 * folder. `arch` is `diagrams/arch.excalidraw` here; `docs/arch` has none,
 * because a caller who named a folder meant that folder.
 */
export function canvasLegacyPathFor(input: string): string | null {
  if (typeof input !== 'string') return null
  const segments = input
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
  if (segments.length !== 1) return null
  const normalized = normalizeCanvasPath(segments[0])
  if (!normalized.ok) return null
  return `${CANVAS_LEGACY_FOLDER}/${normalized.value.slice(normalized.value.lastIndexOf('/') + 1)}`
}

/** The board's display name: its basename without the extension. */
export function canvasBoardName(path: string): string {
  const slashed = String(path).replace(/\\/g, '/')
  const last = slashed.slice(slashed.lastIndexOf('/') + 1)
  return last.endsWith(CANVAS_FILE_EXTENSION) ? last.slice(0, -CANVAS_FILE_EXTENSION.length) : last
}
