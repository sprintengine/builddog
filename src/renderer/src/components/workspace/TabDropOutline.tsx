import { useEffect, useRef, useState } from 'react'

import { windowTakesDrag, type DropWindow } from './tabDragSignal'

// An outline around the whole edge of this window while a tab that is dragged
// out of another window of the app is over it, and would land here when it is
// let go (`tabDragSignal.ts`). Every window that can take a tab mounts it once
// at its root: a workspace window, the editor window and a pane's pop-out.
//
// While the outline shows, this window tells main that it is where the tab
// will land, so that main need not guess which window is in front where two
// overlap (`window-at-point.ts`). The source window still makes the move when
// its drag ends. A drop here only takes the outline away, and leaves main's
// note in place, because the source asks main where the tab went after the
// drop has landed here. Main forgets the note once the source has asked.
//
// The listeners are on the document, in the capture phase, so that an element
// that stops a drag event on its way up cannot hide it from this window.

export function TabDropOutline({ window: self }: { window: DropWindow }) {
  const [shown, setShown] = useState(false)
  const selfRef = useRef(self)
  useEffect(() => {
    selfRef.current = self
  })

  useEffect(() => {
    // A drag that crosses from one element to the next enters the new one
    // before it leaves the old one, so the drag has left the window only when
    // every enter has been matched by a leave.
    let depth = 0
    let lit = false
    const show = (next: boolean, tellMain: boolean): void => {
      if (next === lit) return
      lit = next
      setShown(next)
      if (tellMain) window.api.reportTabDropTarget?.(next)
    }
    const onOver = (event: DragEvent): void => {
      const transfer = event.dataTransfer
      const takes = transfer !== null && windowTakesDrag(transfer.types, selfRef.current)
      if (takes) {
        // The OS shows a move cursor only over a window that accepts the drop.
        event.preventDefault()
        transfer.dropEffect = 'move'
      }
      show(takes, true)
    }
    const onEnter = (event: DragEvent): void => {
      depth += 1
      onOver(event)
    }
    const onLeave = (): void => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) show(false, true)
    }
    const onDrop = (): void => {
      depth = 0
      show(false, false)
    }
    document.addEventListener('dragenter', onEnter, true)
    document.addEventListener('dragover', onOver, true)
    document.addEventListener('dragleave', onLeave, true)
    document.addEventListener('drop', onDrop, true)
    return () => {
      document.removeEventListener('dragenter', onEnter, true)
      document.removeEventListener('dragover', onOver, true)
      document.removeEventListener('dragleave', onLeave, true)
      document.removeEventListener('drop', onDrop, true)
      if (lit) window.api.reportTabDropTarget?.(false)
    }
  }, [])

  if (!shown) return null
  // Drawn like the outline that shows where a tab will dock inside a window
  // (FlexLayout's `flexlayout__outline_rect`): a 2px border in the accent over
  // the accent's soft fill. Those colours reach FlexLayout as `--fl-color-drag1`
  // and `--fl-color-drag1-background`, which are set on the layout only, so the
  // outline reads the two colours that they stand for. It sits a little inside
  // the window's edge, so that the rounded corners of the window do not cut it.
  return (
    <div
      aria-hidden="true"
      data-testid="tab-drop-outline"
      className="pointer-events-none fixed inset-[var(--sem-space-2xs)] z-[var(--z-toast)] rounded-[var(--sem-radius-control)] border-2 border-[color:var(--accent-primary)] bg-[color:var(--accent-primary-soft)]"
    />
  )
}
