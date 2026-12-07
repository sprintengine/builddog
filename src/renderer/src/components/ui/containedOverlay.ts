// What a contained overlay (a Modal or Drawer bounded by its panel) shares:
// how it hears Escape. A contained overlay is modal for its panel only, and an
// extension's panel decides when it opens, so it never listens on the whole
// window. It hears Escape only when the key was pressed inside it, only while
// it is the topmost contained overlay of its panel, and it consumes the key
// there, so neither another of the panel's overlays nor the app's own surfaces
// hear it too.

/** Marks a contained overlay's outermost element, so its panel's overlays can be counted. */
export const CONTAINED_OVERLAY_ATTR = 'data-contained-overlay'

/** Marks the element that bounds a panel's contained overlays: its host. */
export const OVERLAY_SCOPE_ATTR = 'data-overlay-scope'

/** Whether `element` is the topmost contained overlay of its panel. */
export function isTopmostContainedOverlay(element: Element): boolean {
  const scope = element.parentElement?.closest(`[${OVERLAY_SCOPE_ATTR}]`) ?? element.ownerDocument.body
  const open = scope.querySelectorAll(`[${CONTAINED_OVERLAY_ATTR}]`)
  return open[open.length - 1] === element
}

/**
 * Listen for Escape on a contained overlay's own element. Returns the cleanup.
 * A surface inside it that already handled the key (a menu, a popover) marks
 * the event, and the overlay leaves it alone.
 */
export function listenForContainedEscape(element: HTMLElement, onEscape: () => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (!isTopmostContainedOverlay(element)) return
    event.preventDefault()
    event.stopPropagation()
    onEscape()
  }
  element.addEventListener('keydown', onKey)
  return () => element.removeEventListener('keydown', onKey)
}
