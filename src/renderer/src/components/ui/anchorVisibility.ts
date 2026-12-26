/**
 * Whether the element a portaled surface belongs to is off screen: detached,
 * inside an inert or aria-hidden subtree (a background workspace layer, a view
 * under a door), or not rendered (display/visibility/content-visibility), where
 * the engine can tell us.
 */
function anchorHidden(anchor: Element): boolean {
  if (!anchor.isConnected) return true
  if (anchor.closest('[inert], [aria-hidden="true"], [hidden]')) return true
  const visible = (anchor as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility
  return typeof visible === 'function'
    ? !visible.call(anchor, { visibilityProperty: true, contentVisibilityAuto: true })
    : false
}

/**
 * Tells a surface that is portaled to <body> when the place it was opened from
 * goes off screen, and when it is back. Hiding a layer (switching workspace or
 * tab, a door painting over it) hides what is drawn inside it, but not a
 * surface that was moved out of it.
 *
 * Only the anchor and its ancestors are watched, each on its own attributes:
 * whatever hides the anchor is an attribute on that chain. Watching the whole
 * of <body> meant every class or style write anywhere (a streaming transcript,
 * a terminal's helper textarea) forced a style and layout check on the next
 * frame while any menu was open. An intersection observer on the anchor adds
 * the cases no attribute on the chain names, such as a stylesheet taking it out
 * of layout.
 */
export function watchAnchorHidden(anchor: Element, onChange: (hidden: boolean) => void): () => void {
  let frame: number | null = null
  let was = false
  const check = () => {
    frame = null
    const hidden = anchorHidden(anchor)
    if (hidden === was) return
    was = hidden
    onChange(hidden)
  }
  const schedule = () => {
    if (frame === null) frame = requestAnimationFrame(check)
  }
  const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule)
  for (let node: Element | null = anchor; node && mutations; node = node.parentElement) {
    mutations.observe(node, {
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'inert', 'aria-hidden'],
    })
  }
  const intersections = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(schedule)
  intersections?.observe(anchor)
  return () => {
    mutations?.disconnect()
    intersections?.disconnect()
    if (frame !== null) cancelAnimationFrame(frame)
  }
}
