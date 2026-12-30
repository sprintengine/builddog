import { useEffect, useRef, type RefObject } from 'react'

/**
 * Calls `onShown` when a view that had no size (its tab was not selected, the
 * side it stands in was hidden, a project's thread was kept out of sight) has
 * one again, before the frame that shows it is painted. An observer of what is
 * on the screen (`useChatViewActive`) hears of it only after that frame.
 */
export function useShownAgain(ref: RefObject<HTMLElement | null>, onShown: () => void): void {
  const latest = useRef(onShown)
  useEffect(() => {
    latest.current = onShown
  })
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver !== 'function') return undefined
    let hidden = false
    const observer = new ResizeObserver(() => {
      const shown = element.getClientRects().length > 0
      if (shown && hidden) latest.current()
      hidden = !shown
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
}
