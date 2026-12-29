import type { RefObject } from 'react'
import { attributesOf, selectorFor, visibleTextOf } from '../../../../shared/element-describe'
import type { VisualPick } from '../../../../shared/visual-pick'

// Which element of a drawing is at a point, for a comment on it
// (`agentChat/visualComments.tsx`). A static visual shares the app's origin, so
// its document is read directly; a sealed one is asked by message
// (`SealedVisualFrame`), and answers in the same shape.

/** Says what is at a point of a visual, in its own CSS px; null for its bare ground. */
export type VisualPicker = (x: number, y: number) => Promise<VisualPick | null>

/** Where a frame puts its picker, for the viewer around it. */
export type VisualPickerRef = RefObject<VisualPicker | null>

/** An element of a drawing, with its box measured from `origin`. `root` is where a drawing in the app's own page ends. */
export function describeVisualElement(
  element: Element,
  origin: { x: number; y: number } = { x: 0, y: 0 },
  root?: Element,
): VisualPick {
  const box = element.getBoundingClientRect()
  return {
    selector: selectorFor(element, root),
    tagName: element.tagName.toLowerCase(),
    text: visibleTextOf(element),
    attributes: attributesOf(element),
    outerHtml: element.outerHTML.slice(0, 2_000),
    rect: { x: box.left - origin.x, y: box.top - origin.y, width: box.width, height: box.height },
  }
}

/** The element at a point of a document of its own, but for the page it is drawn on. */
export function pickInDocument(page: Document | null | undefined, x: number, y: number): VisualPick | null {
  const element = page?.elementFromPoint(x, y)
  if (!element || element === page?.documentElement || element === page?.body) return null
  return describeVisualElement(element)
}
