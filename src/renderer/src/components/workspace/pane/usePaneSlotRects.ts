import { useEffect, useLayoutEffect, useState } from 'react'

import type { WorkspaceId } from '../../../../../shared/workspace'
import { paneSlotElement, paneSlotRect, subscribePaneSlots, type PaneSlotRect } from './paneSlots'

function sameRect(a: PaneSlotRect | undefined, b: PaneSlotRect | null): boolean {
  if (!a || !b) return !a && !b
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
}

function measure(workspaceId: WorkspaceId, tabIds: readonly string[]): Map<string, PaneSlotRect> {
  const rects = new Map<string, PaneSlotRect>()
  for (const tabId of tabIds) {
    const rect = paneSlotRect(workspaceId, tabId)
    if (rect) rects.set(tabId, rect)
  }
  return rects
}

/**
 * Where the slots of a workspace's tool tabs are on screen, for the layers
 * drawn over them. A tab missing from the map is not on screen: another tab is
 * in front of it, its strip is hidden behind a maximised one, or `enabled` is
 * off (the workspace is not the one in view).
 *
 * Measured again when the layout says it changed, when a slot changes size
 * (a splitter, the window, a tab coming forward or going behind) and when the
 * window resizes.
 */
export function usePaneSlotRects(
  workspaceId: WorkspaceId,
  tabIds: readonly string[],
  enabled: boolean,
): ReadonlyMap<string, PaneSlotRect> {
  const [rects, setRects] = useState<Map<string, PaneSlotRect>>(() => new Map())
  const key = tabIds.join('\n')

  useLayoutEffect(() => {
    if (!enabled) {
      setRects((current) => (current.size === 0 ? current : new Map()))
      return
    }
    const ids = key ? key.split('\n') : []
    let frame = 0
    const update = () => {
      frame = 0
      const next = measure(workspaceId, ids)
      setRects((current) => {
        if (current.size === next.size && [...next].every(([id, rect]) => sameRect(current.get(id), rect)))
          return current
        return next
      })
    }
    // Several reports in one frame (a drag moves every slot) measure once.
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update)
    }
    update()
    const observer = new ResizeObserver(schedule)
    const observed = new Set<HTMLElement>()
    const observeSlots = () => {
      for (const id of ids) {
        const element = paneSlotElement(workspaceId, id)
        if (element && !observed.has(element)) {
          observed.add(element)
          observer.observe(element)
        }
      }
    }
    observeSlots()
    const unsubscribe = subscribePaneSlots(workspaceId, () => {
      observeSlots()
      schedule()
    })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame)
      observer.disconnect()
      unsubscribe()
      window.removeEventListener('resize', schedule)
    }
  }, [enabled, key, workspaceId])

  return rects
}

/**
 * Whether a tab of the layout is being dragged. The layers over the slots are
 * not inside the layout, so while a tab is dragged they let the pointer
 * through, and the layout can show where the tab would land over them too.
 */
export function useLayoutTabDragging(): boolean {
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const onStart = (event: DragEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('.flexlayout__tab_button, .flexlayout__border_button')) setDragging(true)
    }
    const onEnd = () => setDragging(false)
    document.addEventListener('dragstart', onStart, true)
    document.addEventListener('dragend', onEnd, true)
    document.addEventListener('drop', onEnd, true)
    return () => {
      document.removeEventListener('dragstart', onStart, true)
      document.removeEventListener('dragend', onEnd, true)
      document.removeEventListener('drop', onEnd, true)
    }
  }, [])
  return dragging
}
