import { isMachinePath } from '../../../shared/machine-paths'
import type { FileDropPayload } from './terminalDrop'

// Files dragged out of the window through the operating system's own drag, so
// that Finder, the desktop or a web page such as a cloud drive's upload area
// receives the files themselves (main's `file-drag.ts`). A drag that the page
// starts carries only what the page wrote into it, which no other app reads as
// a file.
//
// The system's drag carries files and nothing else, so a drop back inside the
// window would lose what the page's drag used to say: that these are rows of
// the Files tree, to be moved within it, typed as paths into a terminal, or
// referenced by path in a message. What was being dragged is therefore held
// here until the drag is over, and the window's drop targets read it from
// here when a drop of files arrives while it is held.

let current: FileDropPayload | null = null
let finish: (() => void) | null = null

/**
 * Hands the drag that `event` began to the operating system with the files of
 * `payload`, and cancels the page's own. False, with the page's drag left as it
 * was, where that cannot be done: in a browser tab, or for files that are not
 * on this computer's disk.
 */
export function dragFilesOutOfWindow(
  event: { preventDefault(): void },
  payload: FileDropPayload,
  onEnd: () => void,
): boolean {
  const start = typeof window !== 'undefined' ? window.api?.startFileDrag : undefined
  const paths = payload.files.map((file) => file.path)
  if (!start || paths.length === 0 || paths.some((path) => isMachinePath(path))) return false
  endOutgoingFileDrag()
  event.preventDefault()
  current = payload
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    window.removeEventListener('drop', onDrop, true)
    window.removeEventListener('mousemove', onMove, true)
    if (finish === end) finish = null
    if (current === payload) current = null
    onEnd()
  }
  // A drop in this window ends the drag once its targets have read it.
  const onDrop = () => window.setTimeout(end, 0)
  // Where the system does not say when its drag ends, the pointer moving with
  // no button held does: no drag is in progress then.
  const onMove = (move: MouseEvent) => {
    if (move.buttons === 0) end()
  }
  finish = end
  window.addEventListener('drop', onDrop, true)
  window.addEventListener('mousemove', onMove, true)
  // Main answers when the system's drag is over (at once if it could not start one).
  start(paths).then(end, end)
  return true
}

/** What a drop of files in this window is, when it is the files this window is dragging out. */
export function outgoingFileDragPayload(dataTransfer: Pick<DataTransfer, 'types'>): FileDropPayload | null {
  if (!current) return null
  return Array.from(dataTransfer.types ?? []).includes('Files') ? current : null
}

/** Forgets the drag out of the window, if one is held. */
export function endOutgoingFileDrag(): void {
  finish?.()
}

/**
 * The drop effect that a move within the window asks for. The system's drag
 * may offer only a copy, and a drop asking for an effect its drag does not
 * offer never arrives, so such a drag is accepted as a copy; what the drop does
 * is decided by what is being dragged, not by the effect.
 */
export function moveDropEffect(dataTransfer: Pick<DataTransfer, 'effectAllowed'>): 'move' | 'copy' {
  const allowed = dataTransfer.effectAllowed
  return allowed === 'copy' || allowed === 'copyLink' || allowed === 'link' ? 'copy' : 'move'
}
