/**
 * Whether focus sits inside a selection pane, stamped on the body as
 * `data-selection-pane-focused`. The selection tiers in assets/index.css read
 * it: a surface's leading list rests its selection while another pane holds
 * focus, and holds the tier while focus sits outside every pane.
 *
 * The stylesheet used to ask this itself, with
 * `body:has([data-selection-pane]:focus-within)`. A `:has()` on the body makes
 * the browser check the body again on every element added or removed anywhere
 * in the window. When another rule then widened what a `:has()` change may
 * restyle to every descendant, each insertion restyled the whole document:
 * measured, a chat view that mounted spent 100 to 300 ms in style
 * recalculation, against 17 to 52 ms with the attribute. Focus moves far less
 * often than the DOM changes, so the question is asked here, when it does.
 *
 * A focused element that is removed reports no focus change, so the next
 * pointer or key press asks again.
 */
export const SELECTION_PANE_FOCUSED_ATTRIBUTE = 'data-selection-pane-focused'

const EVENTS = ['focusin', 'focusout', 'pointerdown', 'keydown'] as const

/** Stamp the attribute on the body and keep it current. Returns the unbind. */
export function bindSelectionPaneFocusAttribute(doc: Document = document): () => void {
  const update = (): void => {
    const focused = doc.activeElement?.closest('[data-selection-pane]') != null
    if (doc.body.hasAttribute(SELECTION_PANE_FOCUSED_ATTRIBUTE) !== focused)
      doc.body.toggleAttribute(SELECTION_PANE_FOCUSED_ATTRIBUTE, focused)
  }
  // After the event, so that a focusout sees where focus went, not the body
  // that holds it for a moment between two elements.
  let queued = false
  const schedule = (): void => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      update()
    })
  }
  update()
  for (const type of EVENTS) doc.addEventListener(type, schedule, true)
  return () => {
    for (const type of EVENTS) doc.removeEventListener(type, schedule, true)
  }
}
