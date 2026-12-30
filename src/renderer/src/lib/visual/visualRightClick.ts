import { KEEPS_ITS_MENU } from '../../../../shared/sealed-visual'

// A right-click in a visual's frame, which the page around the frame never
// hears. A page that the app can read is listened to here; one that runs a
// script says it by message (`shared/sealed-visual-document.ts`), and the two
// leave the same right-clicks alone.

type Point = { x: number; y: number }

/**
 * Tells `take` of each right-click on `page` that is not on something to copy
 * or type in. The window's own menu stays away when `take` says that it took it.
 */
export function hearRightClicks(page: Document, take: (at: Point) => boolean): void {
  const selected = () => String(page.getSelection() ?? '')
  // On a Mac the press itself selects the word under it, which is not a
  // selection that the person made. Null when no button is down.
  let before: string | null = null
  page.addEventListener('mousedown', () => (before = selected()), true)
  page.addEventListener('mouseup', () => (before = null), true)
  page.addEventListener('contextmenu', (event) => {
    const words = selected()
    if (words && (before === null || before === words)) return
    const target = event.target as Element | null
    if (target?.closest?.(KEEPS_ITS_MENU)) return
    if (take({ x: event.clientX, y: event.clientY })) event.preventDefault()
  })
}

/**
 * A point of a frame's page as a point of the window. The frame may be drawn
 * scaled, and a page with a script may name any point, so it is held to the
 * frame's box.
 */
export function pointInWindow(frame: HTMLElement, at: Point): Point {
  const box = frame.getBoundingClientRect()
  const along = (value: number, laidOut: number, start: number, drawn: number) =>
    start + Math.min(drawn, Math.max(0, laidOut > 0 ? (value / laidOut) * drawn : 0))
  return {
    x: along(at.x, frame.offsetWidth, box.left, box.width),
    y: along(at.y, frame.offsetHeight, box.top, box.height),
  }
}
