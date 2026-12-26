import type { Element, Nodes, Root } from 'hast'

// Which way each block of a document runs. A paragraph in Hebrew, Arabic or
// Persian is laid out from the right, one in English beside it from the left,
// and code always from the left.
//
// Read off the words here rather than left to `dir="auto"`: the browser skips
// what has a direction of its own, so a list or a quote around paragraphs that
// each carry one would find no words, and keep its markers on the wrong side.
// Only a block that runs another way than the one around it is marked, so a
// document in one left-to-right language is drawn exactly as before. A table
// keeps its columns in the order they were written; its cells run their own way.

const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u
const FIRST_LETTER = /\p{L}/u

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'th', 'td'])
const CODE = new Set(['code', 'pre'])

type Direction = 'ltr' | 'rtl'

/** The direction of the first letter outside code, or null with no letter there. */
function wordsDirection(node: Nodes): Direction | null {
  if (node.type === 'text') {
    const letter = FIRST_LETTER.exec(node.value)?.[0]
    return letter ? (RIGHT_TO_LEFT.test(letter) ? 'rtl' : 'ltr') : null
  }
  if (!('children' in node) || (node.type === 'element' && CODE.has(node.tagName))) return null
  for (const child of node.children) {
    const direction = wordsDirection(child)
    if (direction) return direction
  }
  return null
}

function mark(node: Nodes, around: Direction): void {
  if (!('children' in node)) return
  let direction = around
  if (node.type === 'element') {
    if (CODE.has(node.tagName)) direction = 'ltr'
    else if (BLOCKS.has(node.tagName)) direction = wordsDirection(node) ?? around
    if (direction !== around) setDirection(node, direction)
  }
  for (const child of node.children) mark(child, direction)
}

function setDirection(element: Element, direction: Direction): void {
  element.properties = { ...element.properties, dir: direction }
}

export function rehypeDirection() {
  return (tree: Root) => {
    if (holdsRightToLeft(tree)) mark(tree, 'ltr')
  }
}

function holdsRightToLeft(node: Nodes): boolean {
  if (node.type === 'text') return RIGHT_TO_LEFT.test(node.value)
  return 'children' in node && node.children.some(holdsRightToLeft)
}
