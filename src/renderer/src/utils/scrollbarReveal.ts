/**
 * A scroll bar shows only while its area is being scrolled (owner ruling
 * 2026-12-11). At rest it is not drawn at all; it fades in when the area
 * scrolls, stays a moment after the scrolling stops, and fades out.
 *
 * Chromium cannot tell from CSS alone that an element is scrolling, so this
 * module tells it. One `scroll` listener on the document, in the capture
 * phase, sees every element that scrolls, whatever moved it: a wheel, a
 * trackpad, a drag of the thumb, a key or code. It stamps
 * `data-scrollbar="shown"` on that element and turns it to `"rest"` once the
 * element has gone `HOLD_MS` without a scroll. assets/index.css reads the
 * attribute and does the drawing and the fade. The listener is passive, reads
 * no layout and touches no React state, because the transcript and the
 * terminals scroll many times a second.
 *
 * Monaco and xterm draw bars of their own, which they show for as long as the
 * pointer is over the editor or the terminal. They move their content without
 * a native scroll, so a wheel over one of them stamps the same attribute on
 * its scrollable element, and the stylesheet keeps its bar hidden at other
 * times. A key that scrolls one of them does not show its bar.
 */

/** How long a bar stays after the last scroll before it starts to fade. */
export const HOLD_MS = 800

export type ScrollbarState = 'shown' | 'rest'

/** The scrollable elements of the two libraries that draw their own bars. */
export const LIBRARY_SCROLLERS = '.monaco-scrollable-element, .xterm-scrollable-element'

type RevealTarget = Pick<Element, 'setAttribute'>

type RevealDocument = {
  scrollingElement: Element | null
  addEventListener(type: 'scroll' | 'wheel', listener: (event: Event) => void, options: AddEventListenerOptions): void
  removeEventListener(type: 'scroll' | 'wheel', listener: (event: Event) => void, options: EventListenerOptions): void
}

/**
 * Show the bars of whatever scrolls in `doc`, and keep them shown until it has
 * been still for `HOLD_MS`. Returns the unbind.
 */
export function bindScrollbarReveal(doc: RevealDocument = document): () => void {
  const timers = new Map<RevealTarget, ReturnType<typeof setTimeout>>()

  const reveal = (element: RevealTarget): void => {
    const timer = timers.get(element)
    if (timer === undefined) element.setAttribute('data-scrollbar', 'shown' satisfies ScrollbarState)
    else clearTimeout(timer)
    timers.set(
      element,
      setTimeout(() => {
        timers.delete(element)
        element.setAttribute('data-scrollbar', 'rest' satisfies ScrollbarState)
      }, HOLD_MS),
    )
  }

  // A scroll of the page itself is dispatched at the document, whose bar
  // belongs to its scrolling element.
  const onScroll = (event: Event): void => {
    const target = event.target as (Partial<Element> & RevealTarget) | null
    const element = target === (doc as unknown) ? doc.scrollingElement : target
    if (element && typeof element.setAttribute === 'function') reveal(element)
  }

  const onWheel = (event: Event): void => {
    const target = event.target as Partial<Element> | null
    const scroller = typeof target?.closest === 'function' ? target.closest(LIBRARY_SCROLLERS) : null
    if (scroller) reveal(scroller)
  }

  const options = { capture: true, passive: true }
  doc.addEventListener('scroll', onScroll, options)
  doc.addEventListener('wheel', onWheel, options)
  return () => {
    doc.removeEventListener('scroll', onScroll, options)
    doc.removeEventListener('wheel', onWheel, options)
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
  }
}
