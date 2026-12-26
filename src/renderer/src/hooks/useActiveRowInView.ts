import { useCallback, useEffect, useRef } from 'react'

/**
 * Keeps the active row of a list in view as the keyboard moves it, and leaves
 * the list alone when the pointer does.
 *
 * A row the pointer reaches is already on screen. Scrolling to it (a row cut
 * off by the list's edge) puts another row under the pointer, which becomes
 * the active one and scrolls again, so the list ran away under a hand that
 * was not moving. For the same reason a row takes the highlight from
 * `onMouseMove`, never `onMouseEnter`: a list that scrolls by the arrow keys
 * under a resting pointer enters rows that nobody pointed at.
 *
 * `active` names the active row, null for none, and `reveal` scrolls to it.
 * `list` is whatever else moves the rows, such as the rows themselves. Returns
 * what a row's move handler calls, with that row's name, before it becomes the
 * active one; it is the same function on every render.
 */
export function useActiveRowInView<Row>(active: Row, reveal: () => void, list?: unknown): (row: Row) => void {
  const pointedAt = useRef<{ row: Row } | null>(null)
  const latest = useRef(reveal)
  latest.current = reveal
  useEffect(() => {
    if (pointedAt.current && Object.is(pointedAt.current.row, active)) return
    pointedAt.current = null
    if (active !== null) latest.current()
  }, [active, list])
  return useCallback((row: Row) => {
    pointedAt.current = { row }
  }, [])
}
