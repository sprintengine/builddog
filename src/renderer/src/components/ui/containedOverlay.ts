// What a contained overlay (a Modal or Drawer bounded by its panel) shares:
// how it hears Escape. A contained overlay is modal for its panel only, and an
// extension's panel decides when it opens, so it never listens on the whole
// window. It hears Escape only when the key was pressed inside it, only while
// it is the topmost contained overlay of its panel, and it consumes the key
// there, so neither another of the panel's overlays nor the app's own surfaces
// hear it too.

import { isImeKey } from '../../utils/imeKey'

/**
 * Marks a contained overlay's outermost element, so its panel's overlays can be
 * counted. Its value is the overlay's kind, which decides how it is layered.
 */
export const CONTAINED_OVERLAY_ATTR = 'data-contained-overlay'

/** The kinds of contained overlay, in the order they paint: a dialog (`--z-modal`) paints above a drawer (`--z-drawer`). */
export type ContainedOverlayKind = 'drawer' | 'dialog'

const LAYER: Record<ContainedOverlayKind, number> = { drawer: 0, dialog: 1 }

const layerOf = (element: Element): number =>
  LAYER[element.getAttribute(CONTAINED_OVERLAY_ATTR) as ContainedOverlayKind] ?? 0

/** Marks the element that bounds a panel's contained overlays: its host. */
export const OVERLAY_SCOPE_ATTR = 'data-overlay-scope'

/**
 * Marks the panel's content under its overlays: what a contained overlay
 * covers. It is a sibling of the overlay layer, never an ancestor of it.
 */
export const OVERLAY_COVERED_ATTR = 'data-overlay-covered'

// How many contained overlays of each panel are open now.
const covering = new WeakMap<Element, number>()

/**
 * Make the panel's content under a contained overlay inert while the overlay is
 * open, so the keyboard cannot reach a control that the scrim hides, even when
 * the overlay opened without taking focus. Counted per panel, so the content
 * wakes only when the panel's last overlay lets go. Returns the release, which
 * acts at once: an overlay that gives focus back to a control in the content
 * releases first, so that control can take focus.
 */
export function coverPanel(element: Element): () => void {
  const scope = element.parentElement?.closest(`[${OVERLAY_SCOPE_ATTR}]`)
  if (!scope) return () => undefined
  const count = (next: number) => {
    covering.set(scope, next)
    for (const covered of Array.from(scope.querySelectorAll(`[${OVERLAY_COVERED_ATTR}]`)))
      covered.toggleAttribute('inert', next > 0)
  }
  count((covering.get(scope) ?? 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    count(Math.max(0, (covering.get(scope) ?? 1) - 1))
  }
}

/**
 * Whether `element` is the topmost contained overlay of its panel, by the
 * order they paint, not the order in the document: any dialog is above any
 * drawer, whichever comes first in the panel's tree, and among overlays of one
 * kind the later one paints above.
 */
export function isTopmostContainedOverlay(element: Element): boolean {
  const scope = element.parentElement?.closest(`[${OVERLAY_SCOPE_ATTR}]`) ?? element.ownerDocument.body
  let topmost: Element | null = null
  for (const open of Array.from(scope.querySelectorAll(`[${CONTAINED_OVERLAY_ATTR}]`))) {
    if (topmost === null || layerOf(open) >= layerOf(topmost)) topmost = open
  }
  return topmost === element
}

/**
 * Listen for Escape on a contained overlay's own element. Returns the cleanup.
 * A surface inside it that already handled the key (a menu, a popover) marks
 * the event, and the overlay leaves it alone.
 */
export function listenForContainedEscape(element: HTMLElement, onEscape: () => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || isImeKey(event)) return
    if (!isTopmostContainedOverlay(element)) return
    event.preventDefault()
    event.stopPropagation()
    onEscape()
  }
  element.addEventListener('keydown', onKey)
  return () => element.removeEventListener('keydown', onKey)
}
