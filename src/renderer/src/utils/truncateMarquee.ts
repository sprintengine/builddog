/**
 * Text too long for its box is cut at the box's edge and fades out there
 * (`.truncate` in assets/index.css), with no three dots. This is how the rest of
 * it is read: under a resting pointer the text slides to its end, and goes
 * back when the pointer leaves.
 *
 * One listener for the window does it for every `.truncate`, so no surface has
 * to ask. The text that slides is the cut text under the pointer. A row may
 * widen that to itself with `data-marquee`: then a pointer anywhere on the row
 * slides the texts inside it that are marked `data-marquee-text`, as a chat's
 * row in the sidebar does for its title.
 *
 * The slide is the element's own scroll position, which a box with hidden
 * overflow still has. The fade reads that position too, so the far edge clears
 * as the end of the text arrives.
 */

/** How long the pointer rests before anything moves, so a pointer crossing a list moves nothing. */
export const MARQUEE_START_DELAY_MS = 500
/** A reading pace: slow enough to follow, quick enough that a long title does not take all day. */
const MARQUEE_PX_PER_SECOND = 60

const CUT_TEXT = '.truncate'

/** How far the text can slide: what is hidden past the box's edge. A pixel or less is rounding, not hidden text. */
function hiddenWidth(element: HTMLElement): number {
  const hidden = element.scrollWidth - element.clientWidth
  return hidden > 1 ? hidden : 0
}

/** The cut texts a pointer on `target` slides: a marked row's marked texts, else the cut text under it. */
export function marqueeTextsFor(target: Element): { scope: Element; texts: HTMLElement[] } | null {
  const row = target.closest('[data-marquee]')
  if (row) {
    const texts = [...row.querySelectorAll<HTMLElement>('[data-marquee-text]')]
    return { scope: row, texts }
  }
  const text = target.closest<HTMLElement>(CUT_TEXT)
  // A field scrolls its own text under the caret.
  if (!text || text instanceof HTMLInputElement || text instanceof HTMLTextAreaElement) return null
  return { scope: text, texts: [text] }
}

function motionReduced(view: Window): boolean {
  return typeof view.matchMedia === 'function' && view.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Starts the window's one listener. Returns what stops it. */
export function bindTruncateMarquee(doc: Document = document): () => void {
  const view = doc.defaultView
  if (!view) return () => undefined

  let scope: Element | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let frame: number | null = null
  let sliding: HTMLElement[] = []

  const rest = (): void => {
    if (timer !== null) clearTimeout(timer)
    if (frame !== null) view.cancelAnimationFrame(frame)
    timer = null
    frame = null
    for (const text of sliding) if (text.isConnected) text.scrollLeft = 0
    sliding = []
    scope = null
  }

  const slide = (texts: HTMLElement[]): void => {
    sliding = texts.filter((text) => text.isConnected && hiddenWidth(text) > 0)
    if (sliding.length === 0) return
    // Text that runs from the right is cut on the left, and scrolls to it by negative steps.
    const ways = new Map(sliding.map((text) => [text, view.getComputedStyle(text).direction === 'rtl' ? -1 : 1]))
    const startedAt = view.performance.now()
    const step = (now: number): void => {
      const travelled = ((now - startedAt) / 1000) * MARQUEE_PX_PER_SECOND
      let moving = false
      for (const text of sliding) {
        const end = hiddenWidth(text)
        text.scrollLeft = Math.min(travelled, end) * ways.get(text)!
        if (travelled < end) moving = true
      }
      // At its end the text stays there until the pointer leaves.
      frame = moving ? view.requestAnimationFrame(step) : null
    }
    frame = view.requestAnimationFrame(step)
  }

  const onOver = (event: MouseEvent): void => {
    const found = event.target instanceof Element ? marqueeTextsFor(event.target) : null
    if ((found?.scope ?? null) === scope) return
    rest()
    // A held button is a drag or a selection: nothing slides under it.
    if (!found || event.buttons !== 0 || motionReduced(view)) return
    scope = found.scope
    timer = setTimeout(() => {
      timer = null
      slide(found.texts)
    }, MARQUEE_START_DELAY_MS)
  }

  doc.addEventListener('mouseover', onOver)
  doc.addEventListener('mousedown', rest)
  doc.documentElement.addEventListener('mouseleave', rest)
  return () => {
    rest()
    doc.removeEventListener('mouseover', onOver)
    doc.removeEventListener('mousedown', rest)
    doc.documentElement.removeEventListener('mouseleave', rest)
  }
}
