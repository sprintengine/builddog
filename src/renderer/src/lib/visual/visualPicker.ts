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

// Each copy of a diagram has ids of its own (`scopeDiagramIds`), which its source does not have.
const unscoped = (text: string): string => text.replace(/\bdiagram-(?:copy|view)-\d+-/gu, '')

/**
 * The element of a drawing in the app's own page that a click means: the one
 * under the pointer, or, where that shows no words, the shape around it that
 * does and is about its size, as a flowchart's box is around its fill.
 */
export function meantElement(element: Element, root: Element): Element {
  if (visibleTextOf(element)) return element
  const area = (each: Element) => {
    const { width, height } = each.getBoundingClientRect()
    return width * height
  }
  const most = area(element) * 2
  for (let each = element.parentElement; each && each !== root && root.contains(each); each = each.parentElement) {
    if (area(each) > most) break
    if (visibleTextOf(each)) return each
  }
  return element
}

/** An element of a drawing, with its box measured from `origin`. `root` is where a drawing in the app's own page ends. */
export function describeVisualElement(
  element: Element,
  origin: { x: number; y: number } = { x: 0, y: 0 },
  root?: Element,
): VisualPick {
  const box = element.getBoundingClientRect()
  const own = root ? unscoped : (text: string) => text
  return {
    selector: own(selectorFor(element, root)),
    tagName: element.tagName.toLowerCase(),
    text: visibleTextOf(element),
    attributes: Object.fromEntries(Object.entries(attributesOf(element)).map(([name, held]) => [name, own(held)])),
    outerHtml: own(element.outerHTML.slice(0, 2_000)),
    rect: { x: box.left - origin.x, y: box.top - origin.y, width: box.width, height: box.height },
  }
}

/** The element at a point of a document of its own, but for the page it is drawn on. */
export function pickInDocument(page: Document | null | undefined, x: number, y: number): VisualPick | null {
  const element = page?.elementFromPoint(x, y)
  if (!element || element === page?.documentElement || element === page?.body) return null
  return describeVisualElement(element)
}

/**
 * What is at a point of the window in the `nth` visual of a document, which
 * `frame` draws: the part that the visual says is there, or the visual itself
 * where it says nothing. A visual's script can answer with anything, so the box
 * that it gives is held to its own frame. `page` is the document's place in the
 * window, which the box is measured from.
 */
export async function pickInFrame(
  frame: Element,
  nth: number,
  picker: VisualPicker | null,
  at: { x: number; y: number },
  page: { left: number; top: number },
): Promise<VisualPick> {
  const box = frame.getBoundingClientRect()
  // not-copy: this is a selector that tells the agent which visual it was, and no person reads it.
  const selector = `visual:nth-of-type(${nth})`
  const part = await picker?.(at.x - box.left, at.y - box.top)
  const within = (value: number, most: number) => Math.min(most, Math.max(0, value))
  const { x, y, width, height } = part?.rect ?? { x: 0, y: 0, width: box.width, height: box.height }
  const left = within(x, box.width)
  const top = within(y, box.height)
  const rect = {
    x: box.left - page.left + left,
    y: box.top - page.top + top,
    width: within(x + width, box.width) - left,
    height: within(y + height, box.height) - top,
  }
  if (part) return { ...part, selector: `${selector} ${part.selector}`, rect }
  // The frame's own HTML is the app's wrapping of the visual, which is not in the document's source.
  const title = frame.getAttribute('title') ?? ''
  return { selector, tagName: 'visual', text: '', attributes: title ? { title } : {}, outerHtml: '', rect }
}
