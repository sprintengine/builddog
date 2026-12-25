import type React from 'react'
import { useRef, useState } from 'react'
import { startColumnResizeDrag } from '../columnResizeDrag'
import {
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  resolveSidebarResize,
} from '../sidebarWidth'

/**
 * Dragging the sidebar's right edge, and its keyboard: the width it has now,
 * whether a drag is under way, and what the edge's handle listens to.
 */
export function useSidebarResize({
  sidebarRef,
  sidebarCollapsed,
  canCollapse,
  sidebarWidth,
  onSetSidebarCollapsed,
  onSetSidebarWidth,
}: {
  sidebarRef: React.RefObject<HTMLElement | null>
  sidebarCollapsed: boolean
  canCollapse: boolean
  sidebarWidth: number
  onSetSidebarCollapsed: (collapsed: boolean) => void
  onSetSidebarWidth: (width: number) => void
}) {
  // True while the user is dragging the resize handle — suppresses the width
  // glide so the rail tracks the pointer instead of lagging behind a 150ms
  // transition.
  const [isResizingSidebar, setIsResizingSidebar] = useState(false)
  // Live width during an active drag. The drag writes width straight to the
  // sidebar element's style (see apply()) instead of the store, so no frame
  // pays for a store mutation — which in this app means re-serializing the whole
  // persisted workspace registry (~3× per frame in the persist adapter) plus a
  // full WorkspaceManager re-render. This ref is the drag's source of truth so a
  // stray re-render mid-drag (e.g. a workspace status tick) re-reads the live
  // width instead of snapping back to the stale store value. Committed to the
  // store once on pointer-up.
  const dragWidthRef = useRef<number | null>(null)

  // Drag the right-edge handle to resize the expanded sidebar; drag it close to
  // the left and the rail collapses to the icon strip. Pointer math is shared
  // with the store via resolveSidebarResize so the snap threshold is single-
  // sourced. rAF-coalesced so a fast drag does at most one update per frame, and
  // each frame is a pure DOM width write — the store is touched only on
  // pointer-up (final width) and when crossing the collapse/expand boundary.
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const startX = event.clientX
    const startWidth = sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : sidebarWidth
    let collapsed = sidebarCollapsed
    dragWidthRef.current = startWidth
    setIsResizingSidebar(true)
    // The gesture is startColumnResizeDrag's, not this component's: a
    // maximised workspace pane covers the row this drag crosses, and a
    // browser tab in it is a `<webview>` guest that would swallow every
    // pointer event from the moment the pointer entered it.
    startColumnResizeDrag(event, {
      onDrag: (clientX) => {
        const outcome = resolveSidebarResize(startWidth + (clientX - startX))
        if (outcome.kind === 'collapse' && canCollapse) {
          if (!collapsed) {
            collapsed = true
            dragWidthRef.current = null
            onSetSidebarCollapsed(true)
          }
          return
        }
        if (collapsed) {
          collapsed = false
          onSetSidebarCollapsed(false)
        }
        // Per-frame update stays in the DOM: no store mutation, so no registry
        // re-serialization and no app-wide re-render while dragging.
        const width = outcome.kind === 'width' ? outcome.width : SIDEBAR_MIN_WIDTH
        dragWidthRef.current = width
        if (sidebarRef.current) sidebarRef.current.style.width = `${width}px`
      },
      onDragEnd: () => {
        // Commit the final width to the store exactly once (skipped if the drag
        // ended in the collapsed state, which already updated the store).
        const finalWidth = dragWidthRef.current
        dragWidthRef.current = null
        if (finalWidth !== null && !collapsed) onSetSidebarWidth(finalWidth)
        setIsResizingSidebar(false)
      },
    })
  }

  // Keyboard resizing for the separator handle: arrows nudge width (and cross
  // the collapse/expand boundary), Home restores the default width.
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const STEP = 16
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (sidebarCollapsed) return
      const next = sidebarWidth - STEP
      if (next < SIDEBAR_MIN_WIDTH && canCollapse) onSetSidebarCollapsed(true)
      else onSetSidebarWidth(Math.max(next, SIDEBAR_MIN_WIDTH))
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      if (sidebarCollapsed) {
        onSetSidebarCollapsed(false)
        onSetSidebarWidth(SIDEBAR_MIN_WIDTH)
      } else {
        onSetSidebarWidth(sidebarWidth + STEP)
      }
    } else if (event.key === 'Home') {
      event.preventDefault()
      if (sidebarCollapsed) onSetSidebarCollapsed(false)
      onSetSidebarWidth(SIDEBAR_DEFAULT_WIDTH)
    }
  }

  // Double-click resets to the default width (and expands if collapsed).
  const onDoubleClick = () => {
    if (sidebarCollapsed) onSetSidebarCollapsed(false)
    onSetSidebarWidth(SIDEBAR_DEFAULT_WIDTH)
  }

  return {
    resizing: isResizingSidebar,
    width: clampSidebarWidth(isResizingSidebar && dragWidthRef.current !== null ? dragWidthRef.current : sidebarWidth),
    handle: { onPointerDown, onKeyDown, onDoubleClick },
  }
}
