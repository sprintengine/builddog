import { FOLD_TAGS, INLINE_TAGS, pairReplyTags, replyTagParts } from '../../../shared/conversation/replyTags'
import { copy } from '../../../shared/copy'

// The short list of HTML tags that a reply may use (`replyTags.ts`), read out
// of the raw HTML that Markdown leaves in the tree. The rest of that HTML is
// still text.

type Node = {
  type: string
  value?: string
  children?: Node[]
  data?: { hName: string }
}

/** A piece of a parent's content: a node of its own, or a part of the HTML node at `origin`. */
type Piece = ReturnType<typeof replyTagParts>[number] & { node?: Node; origin: number }

const element = (hName: string, children: Node[]): Node => ({ type: 'replyTag', data: { hName }, children })

function piecesOf(children: Node[], tags: typeof FOLD_TAGS | typeof INLINE_TAGS): Piece[] {
  return children.flatMap((node, origin): Piece[] =>
    node.type === 'html' && node.value !== undefined
      ? replyTagParts(node.value, tags).map((part) => ({ ...part, origin }))
      : [{ raw: '', node, origin }],
  )
}

/** A line's words, with the inline tags among them drawn. */
function readLine(children: Node[]): Node[] {
  const pieces = piecesOf(children, INLINE_TAGS)
  const pairs = pairReplyTags(pieces)
  if (!pairs.size) return children
  const build = (from: number, to: number): Node[] => {
    const built: Node[] = []
    for (let at = from; at < to; at += 1) {
      const { node, tag, raw } = pieces[at]
      const close = pairs.get(at)
      if (node) built.push(node)
      else if (close === undefined || !tag) built.push({ type: 'text', value: raw })
      else {
        built.push(tag === 'br' ? { type: 'break' } : element(tag, build(at + 1, close)))
        at = close
      }
    }
    return built
  }
  return build(0, pieces.length)
}

/** A run of blocks, with the folds among them drawn. */
function readBlocks(children: Node[]): Node[] {
  const pieces = piecesOf(children, FOLD_TAGS)
  const pairs = pairReplyTags(pieces)
  const words = (text: string): Node[] => {
    const value = text.trim()
    return value ? [{ type: 'paragraph', children: readLine([{ type: 'html', value }]) }] : []
  }
  const build = (from: number, to: number): Node[] => {
    const built: Node[] = []
    let text = ''
    const endText = () => {
      built.push(...words(text))
      text = ''
    }
    for (let at = from; at < to; at += 1) {
      const { node, tag, raw } = pieces[at]
      const close = pairs.get(at)
      if (!node && close === undefined) {
        text += at > from && pieces[at - 1].origin !== pieces[at].origin ? `\n${raw}` : raw
        continue
      }
      endText()
      if (node) built.push(node)
      else if (tag === 'details') {
        built.push(fold(at + 1, close!))
        at = close!
      }
    }
    endText()
    return built
  }
  const fold = (from: number, to: number): Node => {
    // Its own summary is the first in it: a fold inside it comes after.
    let at = from
    while (at < to && !(pieces[at].tag === 'summary' && pairs.has(at))) at = (pairs.get(at) ?? at) + 1
    const end = pairs.get(at)
    if (at >= to || end === undefined)
      return element('details', [
        element('summary', [{ type: 'text', value: copy.utils.markdown.details }]),
        ...build(from, to),
      ])
    const title = build(at + 1, end)
    const line = title.length === 1 && title[0].type === 'paragraph' ? title[0].children! : title
    return element('details', [element('summary', line), ...build(from, at), ...build(end + 1, to)])
  }
  // HTML that holds no fold is one line's worth of words and tags, or the text it was.
  if (!pairs.size)
    return children.map((node) => {
      if (node.type !== 'html' || node.value === undefined) return node
      const line = readLine([node])
      return line[0] === node ? node : { type: 'paragraph', children: line }
    })
  return build(0, pieces.length)
}

// Where words stand rather than blocks.
const LINES = new Set(['paragraph', 'heading', 'tableCell', 'emphasis', 'strong', 'delete', 'link', 'linkReference'])

export function remarkReplyTags() {
  const read = (node: Node): void => {
    if (!node.children) return
    for (const child of node.children) read(child)
    node.children = LINES.has(node.type) ? readLine(node.children) : readBlocks(node.children)
  }
  return (tree: Node) => read(tree)
}
