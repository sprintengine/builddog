import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { nativeImage, type NativeImage, type WebContents } from 'electron'

import { isMachinePath } from '../shared/machine-paths'
import { resolveTrayIconPath } from './background-tray-electron'

// Dragging files out of a window: a row of the Files tree dropped on Finder, the
// desktop, or a web page such as a cloud drive's upload area. A drag that the
// page starts by itself carries only what the page wrote into it, which no other
// app reads as a file. The operating system's own drag, which this starts,
// carries the files themselves, so whatever takes a file from Finder takes it
// from here too.
//
// It must start while the mouse button is still down, so it is started at once
// with the app's icon beside the pointer: an icon read for each file would come
// back after the pointer had already moved on.

/** At most this many files in one drag, as a sanity bound on what a window may ask for. */
export const MAX_DRAGGED_FILES = 500

const DRAG_ICON_SIZE = 64
let dragIcon: NativeImage | null = null

function appDragIcon(): NativeImage {
  if (dragIcon && !dragIcon.isEmpty()) return dragIcon
  const path = resolveTrayIconPath()
  dragIcon = path
    ? nativeImage.createFromPath(path).resize({ width: DRAG_ICON_SIZE, height: DRAG_ICON_SIZE })
    : nativeImage.createEmpty()
  return dragIcon
}

/**
 * The paths a drag may carry: absolute paths on this computer's disk that are
 * there now. Anything else (an SSH machine's path, a relative one, one that has
 * gone) is left out, and a drag with nothing left is not started.
 */
export function draggableFilePaths(paths: unknown, exists: (path: string) => boolean = existsSync): string[] {
  if (!Array.isArray(paths)) return []
  const kept: string[] = []
  for (const path of paths.slice(0, MAX_DRAGGED_FILES)) {
    if (typeof path !== 'string' || !path || path.includes('\0')) continue
    if (isMachinePath(path) || !isAbsolute(path)) continue
    if (!exists(path)) continue
    kept.push(path)
  }
  return kept
}

/** Starts the operating system's drag of `paths` from `contents`; false when there was nothing to drag. */
export function startFileDrag(contents: WebContents, paths: unknown): boolean {
  const files = draggableFilePaths(paths)
  if (files.length === 0 || contents.isDestroyed()) return false
  const icon = appDragIcon()
  // An empty icon makes the drag throw on macOS, so the drag goes without one
  // only where the system allows that.
  if (icon.isEmpty() && process.platform === 'darwin') return false
  contents.startDrag({ file: files[0]!, files, icon })
  return true
}
