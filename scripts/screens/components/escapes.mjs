// What a component's picture cannot say on its own: that a child passes the edge
// of what holds it. The walk (../components.mjs) runs this in the page for each
// specimen and fails the one that has any, so that a long path that runs out of
// its card is a failure and not a picture that somebody has to look at closely.

/**
 * The words and marks under `root` that stand past the right edge of a box that
 * is drawn (it has a border or a ground) or of `root` itself.
 *
 * Not counted: what an ancestor clips or scrolls, since nothing of it is seen
 * past the edge, and what is placed on purpose (`absolute`, `fixed`), such as a
 * count on the corner of a button.
 *
 * It runs in the page, so it must not reach anything outside itself.
 *
 * @param {Element} root
 * @returns {string[]} One line for each, with what it is and by how many pixels.
 */
export function escapesOf(root) {
  const SLACK = 1.5
  const found = new Set()
  const drawn = (style) =>
    (parseFloat(style.borderRightWidth) > 0 && !/^(transparent|rgba\(.*, 0\))$/.test(style.borderRightColor)) ||
    !/^(|transparent|rgba\(.*, 0\))$/.test(style.backgroundColor)
  const check = (right, from, what) => {
    for (let at = from; at; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.visibility === 'hidden' || style.opacity === '0' || style.clipPath.startsWith('inset(')) return
      const inline = style.display === 'inline' || style.display === 'contents'
      if (!inline && style.overflowX !== 'visible') return
      if (!inline && (at === root || drawn(style))) {
        const past = right - at.getBoundingClientRect().right
        if (past > SLACK) {
          found.add(`“${what.trim().replace(/\s+/g, ' ').slice(0, 40)}” passes the edge by ${Math.round(past)} px`)
          return
        }
      }
      if (at === root || style.position === 'absolute' || style.position === 'fixed') return
    }
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (!node.data.trim()) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) if (rect.width > 0) check(rect.right, node.parentElement, node.data)
  }
  for (const mark of root.querySelectorAll('button, input, textarea, select, img, svg')) {
    const rect = mark.getBoundingClientRect()
    if (rect.width === 0 || mark.parentElement.closest('svg')) continue
    // The mark's own placement, before that of what holds it.
    const position = getComputedStyle(mark).position
    if (position === 'absolute' || position === 'fixed') continue
    check(rect.right, mark.parentElement, mark.getAttribute('aria-label') ?? mark.tagName.toLowerCase())
  }
  return [...found]
}
