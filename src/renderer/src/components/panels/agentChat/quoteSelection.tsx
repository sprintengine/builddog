import { selectionClipboard } from '../../../utils/selectionToMarkdown'
import { showToast } from '../../../store/toastStore'
import { quoteAsMarkdown, type QuotePage, type QuoteVisual } from '../../../../../shared/chat-quotes'
import { ancestorElement, citationForRange, type QuoteCitation } from './quoteAnchors'
import { copy as appCopy } from '../../../../../shared/copy'

// Quote a stretch of the conversation back into the composer: select text in
// the transcript and the comment box that opens under it (quoteBox.tsx), or the
// quote shortcut, carries it down,
// so the follow-up says which sentence it is about.
//
// A passage of one reply is cited: it goes into the composer as a chip
// standing for the passage, with an optional comment, and stays highlighted
// in the reply (shared/chat-quotes.ts holds the format, chatQuotes.tsx the
// rest). Anything else — a message of your own, a run across several
// messages, a step's output — has no single reply to point back at, and
// arrives as a markdown blockquote instead, as the diff window's "Add to chat"
// does.
//
// What is quoted is what ⌘C would copy (`selectionToMarkdown`): the markdown
// the selection was rendered from, so bold, inline code, lists, tables and
// fenced code arrive as they were written rather than as the browser's
// flattened text, and the view's chrome (`data-copy-exclude`) stays out.

export { quoteAsMarkdown }

/** The command id of the quote shortcut, as `commandRegistry` registers it. */
export const QUOTE_SELECTION_COMMAND = 'chat.quoteSelection'

/**
 * The longest selection a quote carries, in characters of markdown. A quote
 * is a pointer at a passage, not a way to paste a transcript back into it:
 * past this the composer turns into a wall the reader has to scroll past to
 * find the question. Longer selections are refused out loud, never cut short
 * without saying so — a quote that silently stopped mid-passage would put
 * words in the agent's mouth by omission.
 */
export const QUOTE_MAX_CHARS = 8_000

// Gap between the selection and the toolbar, and the margin it keeps from the
// window's edges.
const TOOLBAR_GAP = 6
const VIEWPORT_MARGIN = 8

/**
 * The draft with a quote set in at `caret`, as a block of its own: text before
 * the caret ends its line and a blank line follows it, text after the caret
 * starts a new paragraph below. The caret lands on a fresh line after the
 * quote with a blank line between — a line typed straight under a `>` line
 * would join the quote (markdown's lazy continuation). A `comment` on it goes
 * there, and the caret after it.
 */
export function insertQuoteIntoDraft(
  draft: string,
  quote: string,
  caret: number,
  comment = '',
): { text: string; caret: number } {
  if (!quote) return { text: draft, caret }
  const at = Math.max(0, Math.min(caret, draft.length))
  const head = draft.slice(0, at).replace(/\s+$/u, '')
  const tail = draft.slice(at).replace(/^\s+/u, '')
  const before = `${head ? `${head}\n\n` : ''}${quote}\n\n${comment}`
  return { text: `${before}${tail ? `\n\n${tail}` : ''}`, caret: before.length }
}

/** The screen box a selection occupies: its first line's top-left, its last line's bottom-right. */
export type SelectionAnchor = { left: number; right: number; top: number; bottom: number }

export type QuotableSelection = { text: string; anchor: SelectionAnchor }

/**
 * The selection when it is conversation inside `root` that a quote can carry,
 * and where it sits on screen. A selection that reaches outside the
 * transcript, or lies wholly inside the view's chrome (a code block's header,
 * a meta line), is not a quote.
 */
export function readQuotableSelection(root: HTMLElement, selection: Selection | null): QuotableSelection | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const first = selection.getRangeAt(0)
  const last = selection.getRangeAt(selection.rangeCount - 1)
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const ancestor = ancestorElement(selection.getRangeAt(index).commonAncestorContainer)
    if (!ancestor || !root.contains(ancestor)) return null
  }
  const ancestor = ancestorElement(first.commonAncestorContainer)
  if (selection.rangeCount === 1 && ancestor?.closest('[data-copy-exclude]')) return null
  const text = selection.toString().trim()
  if (!text) return null
  return {
    text,
    anchor: anchorOfRange(first, last) ?? boxAnchor(first.getBoundingClientRect(), last.getBoundingClientRect()),
  }
}

const boxAnchor = (top: DOMRect, bottom: DOMRect): SelectionAnchor => ({
  left: top.left,
  right: bottom.right,
  top: top.top,
  bottom: bottom.bottom,
})

/** Where words sit on screen, from the start of `first` to the end of `last`; null where none of them is drawn. */
export function anchorOfRange(first: Range, last: Range = first): SelectionAnchor | null {
  const rects = (range: Range) => Array.from(range.getClientRects()).filter((rect) => rect.width > 0 || rect.height > 0)
  const top = rects(first)[0]
  const bottom = rects(last).at(-1)
  return top && bottom ? boxAnchor(top, bottom) : null
}

/**
 * A passage cited: the markdown the agent reads and what finds the passage
 * again. A passage of a web page in the browser pane carries its page too.
 */
export type SelectionCitation = QuoteCitation & { quote: string; page?: QuotePage; visual?: QuoteVisual }

/** What was written on a passage before it was quoted, and whether the message goes with it. */
export type WrittenComment = { comment: string; send: boolean }

export type SelectionQuote =
  | { kind: 'quote'; markdown: string }
  | { kind: 'cite'; citation: SelectionCitation; anchor: SelectionAnchor }
  | { kind: 'too-long'; length: number }

/**
 * The quote a selection inside `root` makes — a citation of a passage when
 * the selection lies inside one reply's prose, otherwise its markdown as a
 * blockquote — or why it cannot be one. Null when the selection is not this
 * transcript's or holds nothing but chrome.
 */
export function quoteForSelection(root: HTMLElement, selection: Selection | null): SelectionQuote | null {
  const quotable = readQuotableSelection(root, selection)
  if (!quotable || !selection) return null
  const copied = selectionClipboard(selection, root)?.text.trim()
  if (!copied) return null
  if (copied.length > QUOTE_MAX_CHARS) return { kind: 'too-long', length: copied.length }
  const citation = selection.rangeCount === 1 ? citationForRange(selection.getRangeAt(0)) : null
  if (citation) return { kind: 'cite', citation: { ...citation, quote: copied }, anchor: quotable.anchor }
  const markdown = quoteAsMarkdown(copied)
  return markdown ? { kind: 'quote', markdown } : null
}

/**
 * Quote the current selection into the composer — a passage of one reply
 * through `onCite`, anything else as a blockquote through `onQuote` — then
 * clear it. Returns whether the selection was this transcript's to quote —
 * true too when it was refused as too long, which is said with a toast.
 */
export function quoteSelectionInto(
  root: HTMLElement,
  selection: Selection | null,
  onQuote: (markdown: string) => void,
  onCite?: (citation: SelectionCitation, anchor: SelectionAnchor) => void,
): boolean {
  const quote = quoteForSelection(root, selection)
  if (!quote) return false
  if (quote.kind === 'too-long') {
    showToast({
      tone: 'neutral',
      title: appCopy.panels.agentChat.quoteSelection.selectionTooLongToQuote,
      description: appCopy.panels.agentChat.quoteSelection.limitIsCharactersThisIs(
        QUOTE_MAX_CHARS.toLocaleString('en-US'),
        quote.length.toLocaleString('en-US'),
      ),
    })
    return true
  }
  if (quote.kind === 'cite' && onCite) onCite(quote.citation, quote.anchor)
  else if (quote.kind === 'cite') onQuote(quoteAsMarkdown(quote.citation.quote))
  else onQuote(quote.markdown)
  selection?.removeAllRanges()
  return true
}

/** The window's top band, and a little air under it. */
const BAND_CLEAR = 44

/**
 * Where a box goes for a selection, on the side that is preferred where there
 * is room for it, and else on the other. `above` is over its first line,
 * starting where the selection starts, clear of the window's top band. `below`
 * is under its last line. Either way it never sits on the words that it is
 * about. Only a selection taller than the window leaves no free edge, and then
 * the box keeps to the window's bottom margin rather than leaving the screen.
 */
export function placeQuoteToolbar(
  anchor: SelectionAnchor,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  prefer: 'above' | 'below' = 'above',
): { left: number; top: number; side: 'below' | 'above' } {
  const clampX = (x: number) => Math.max(VIEWPORT_MARGIN, Math.min(x, viewport.width - size.width - VIEWPORT_MARGIN))
  const lowest = viewport.height - size.height - VIEWPORT_MARGIN
  // A box that is first of all under the words starts where they do, as a comment's editor does.
  const under = clampX(prefer === 'below' ? anchor.left : anchor.right - size.width)
  const above = { left: clampX(anchor.left), top: anchor.top - TOOLBAR_GAP - size.height, side: 'above' as const }
  const below = { left: under, top: anchor.bottom + TOOLBAR_GAP, side: 'below' as const }
  const fits = { above: above.top >= BAND_CLEAR, below: below.top <= lowest }
  if (fits[prefer]) return prefer === 'above' ? above : below
  if (fits.above) return above
  if (fits.below) return below
  return { ...below, top: Math.max(VIEWPORT_MARGIN, lowest) }
}

/**
 * Where the toolbar goes after something scrolled. The transcript scrolls on
 * its own while it follows a streaming reply, so a scroll is not a reason to
 * leave: the toolbar moves with the selection it belongs to, and goes only when
 * the selection has gone or scrolled wholly out of the window. The same object
 * comes back when nothing moved, so an unmoved scroll renders nothing.
 */
export function selectionAfterScroll(
  previous: QuotableSelection | null,
  next: QuotableSelection | null,
  viewportHeight: number,
): QuotableSelection | null {
  if (!previous || !next || next.text !== previous.text) return null
  if (next.anchor.bottom < 0 || next.anchor.top > viewportHeight) return null
  const moved = (['left', 'right', 'top', 'bottom'] as const).some(
    (edge) => Math.abs(next.anchor[edge] - previous.anchor[edge]) >= 0.5,
  )
  return moved ? next : previous
}
