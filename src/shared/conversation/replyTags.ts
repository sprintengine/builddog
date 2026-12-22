// The few HTML tags that a reply may use, which both the desktop and the phone
// read with these functions: a fold, a line break, a key cap, small letters
// below or above the line, and a highlight. Only a bare tag counts. One with an
// attribute, one with no partner, and every other tag stay the text they are,
// so nothing that a reply writes becomes markup of its own choosing.

/** The tags that stand among a reply's blocks. */
export const FOLD_TAGS = ['details', 'summary'] as const
/** The tags that stand in a line of its words. */
export const INLINE_TAGS = ['br', 'kbd', 'sub', 'sup', 'mark'] as const
export type ReplyTag = (typeof FOLD_TAGS)[number] | (typeof INLINE_TAGS)[number]

/** A piece of a stretch of HTML: one of the tags asked for, or the text between them. */
export type ReplyTagPart = { raw: string; tag?: ReplyTag; closes?: boolean }

export function replyTagParts(html: string, tags: readonly ReplyTag[]): ReplyTagPart[] {
  const pattern = new RegExp(`<(/?)(${tags.join('|')})[ \\t]*(/?)>`, 'giu')
  const parts: ReplyTagPart[] = []
  let at = 0
  for (const match of html.matchAll(pattern)) {
    const tag = match[2].toLowerCase() as ReplyTag
    const closes = match[1] === '/'
    // Only a line break is a tag of its own, which may be written `<br/>`.
    if (tag === 'br' ? closes : match[3] === '/') continue
    if (match.index > at) parts.push({ raw: html.slice(at, match.index) })
    parts.push({ raw: match[0], tag, closes })
    at = match.index + match[0].length
  }
  if (at < html.length) parts.push({ raw: html.slice(at) })
  return parts
}

/**
 * Which closing tag belongs to which opening one, by their places in `steps`.
 * A line break is its own partner. `in` and `out` bound something that a pair
 * may not reach across, such as emphasis or a list item. A `summary` pairs only
 * as a direct part of a `details`.
 */
export function pairReplyTags(steps: readonly (ReplyTagPart | 'in' | 'out')[]): Map<number, number> {
  const pairs = new Map<number, number>()
  const open: { at: number; tag: ReplyTag | null }[] = []
  const folds = new Map<number, number>()
  steps.forEach((step, at) => {
    if (step === 'in') open.push({ at, tag: null })
    else if (step === 'out') {
      while (open.length && open.pop()!.tag !== null);
    } else if (step.tag === 'br') pairs.set(at, at)
    else if (step.tag && !step.closes) open.push({ at, tag: step.tag })
    else if (step.tag) {
      let from = open.length - 1
      while (from >= 0 && open[from].tag !== null && open[from].tag !== step.tag) from -= 1
      if (from < 0 || open[from].tag === null) return
      if (step.tag === 'summary') {
        if (open[from - 1]?.tag !== 'details') return
        folds.set(open[from].at, open[from - 1].at)
      }
      pairs.set(open[from].at, at)
      open.length = from
    }
  })
  // The summary of a fold that never closed is text, as its fold is.
  for (const [summary, fold] of folds) if (!pairs.has(fold)) pairs.delete(summary)
  return pairs
}
