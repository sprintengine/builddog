// The parsed trees of the messages drawn most recently.
//
// The transcript draws only the rows near the window, so a reply that scrolls
// out and back is drawn from nothing, and parsing it was a third of that work:
// more than a millisecond for each 1,000 characters, on the window's thread, while the
// person scrolls. Its text has not changed, so neither has its tree.
//
// The tree is kept, never the elements made from it: those hold the handlers
// and the context of the chat that drew them. Nothing that draws a tree
// changes it, so two rows with the same text can share one.

import type { Nodes, Root } from 'hast'

// A kept tree takes about twelve times its source, so this is about 5 MB at
// most, and a hundred or so ordinary replies. One huge message must not push
// out all the others.
export const KEPT_SOURCE_LIMIT = 400_000
const LARGEST_KEPT_SOURCE = KEPT_SOURCE_LIMIT / 4
const KEPT_TREES_LIMIT = 500

const trees = new Map<string, Root>()
let keptSource = 0

// `passes` names the plugins that the text is parsed with: the same words are
// another tree as a person's message than as a reply.
const keyOf = (passes: string, source: string) => `${passes}\0${source}`

export function keptMarkdownTree(passes: string, source: string): Root | undefined {
  const key = keyOf(passes, source)
  const tree = trees.get(key)
  if (tree) {
    trees.delete(key)
    trees.set(key, tree)
  }
  return tree
}

/** Rehype plugin, run last: keeps the finished tree for the next time that `source` is drawn. */
export function rehypeKeepTree(passes: string, source: string) {
  return () => (tree: Root) => {
    const key = keyOf(passes, source)
    if (key.length > LARGEST_KEPT_SOURCE) return
    // Where each node was in the source is a quarter of the tree's size, and only a
    // document that marks changed lines reads it. Such a document is not kept.
    dropPositions(tree)
    if (trees.delete(key)) keptSource -= key.length
    trees.set(key, tree)
    keptSource += key.length
    while (keptSource > KEPT_SOURCE_LIMIT || trees.size > KEPT_TREES_LIMIT) {
      const oldest = trees.keys().next().value!
      trees.delete(oldest)
      keptSource -= oldest.length
    }
  }
}

/** Rehype plugin: the kept tree in place of the parse of an empty document. */
export function rehypeKeptTree(tree: Root) {
  return () => () => tree
}

function dropPositions(node: Nodes): void {
  // Set, not deleted: an object with a deleted property takes more room, not less.
  node.position = undefined
  if ('children' in node) for (const child of node.children) dropPositions(child)
}
