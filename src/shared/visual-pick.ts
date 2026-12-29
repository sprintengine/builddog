// A click on a visual in the chat (a mock-up, a diagram, a picture), as a
// comment carries it: which element is there, where on the visual it is, and
// the quote that the two make. The desktop's viewer (`agentChat/visualComments.tsx`)
// and the phone's (`VisualBlock.tsx`) build the same quote here.

import {
  VISUAL_QUOTE_TURN,
  defangQuoteSyntax,
  normaliseLineBreaks,
  visualKey,
  type ChatQuote,
  type QuoteSpot,
  type QuoteVisual,
} from './chat-quotes'
import { sliceWhole } from './slice-whole'
import { elementAttributesText, elementHtmlSnippet, elementWords } from './element-quote'

/** What is under a point of a drawing: enough to find it in the source, and its box on the drawing in CSS px. */
export type VisualPick = {
  selector: string
  tagName: string
  text: string
  attributes: Record<string, string>
  outerHtml: string
  rect: { x: number; y: number; width: number; height: number }
}

/** How long a sealed visual has to say what is under a click before the comment goes without it. */
export const VISUAL_PICK_TIMEOUT_MS = 600

const MAX_TEXT = 200
const MAX_SELECTOR = 500
const MAX_HTML = 2_000
const MAX_ATTRIBUTES = 24

/**
 * A pick as a visual sent it, or null when it is not one. The visual's own
 * script can send whatever it likes, so every field is checked for its shape
 * and cut to a length, and nothing else in the message is kept.
 */
export function readVisualPick(value: unknown): VisualPick | null {
  if (typeof value !== 'object' || value === null) return null
  const pick = value as Record<string, unknown>
  const { selector, tagName, text, outerHtml } = pick
  if (typeof selector !== 'string' || !selector || selector.length > MAX_SELECTOR) return null
  if (typeof tagName !== 'string' || !/^[a-z][a-z0-9:_-]{0,40}$/iu.test(tagName)) return null
  if (typeof text !== 'string' || typeof outerHtml !== 'string') return null
  const rect = readRect(pick.rect)
  if (!rect) return null
  const attributes: Record<string, string> = {}
  if (typeof pick.attributes === 'object' && pick.attributes !== null)
    for (const [name, held] of Object.entries(pick.attributes).slice(0, MAX_ATTRIBUTES))
      if (typeof held === 'string' && /^[a-z][a-z0-9-]{0,40}$/u.test(name)) attributes[name] = held.slice(0, MAX_TEXT)
  return {
    selector: normaliseLineBreaks(selector),
    tagName: tagName.toLowerCase(),
    text: sliceWhole(text, MAX_TEXT),
    attributes,
    outerHtml: outerHtml.slice(0, MAX_HTML),
    rect,
  }
}

function readRect(value: unknown): VisualPick['rect'] | null {
  if (typeof value !== 'object' || value === null) return null
  const { x, y, width, height } = value as Record<string, unknown>
  return [x, y, width, height].every((each) => typeof each === 'number' && Number.isFinite(each)) &&
    (width as number) >= 0 &&
    (height as number) >= 0
    ? { x: x as number, y: y as number, width: width as number, height: height as number }
    : null
}

/** A point on a visual in percent of its size, one decimal, kept on the visual. */
export function visualSpot(at: { x: number; y: number }, size: { width: number; height: number }): QuoteSpot {
  const percent = (value: number, of: number) =>
    of > 0 ? Math.round(Math.min(100, Math.max(0, (value / of) * 100)) * 10) / 10 : 0
  return { x: percent(at.x, size.width), y: percent(at.y, size.height) }
}

/** A visual as its viewer knows it. `content` is its source, or a picture's address. */
export type CommentedVisual = {
  content: string
  name: string
  kind: QuoteVisual['kind']
  /** The reply that drew it, when one did. */
  turnId?: string | null
}

/** Everything a comment on a visual carries but its number and its words. */
export function visualCitation(
  visual: CommentedVisual,
  at: { spot: QuoteSpot; pick: VisualPick | null } | null,
): Omit<ChatQuote, 'n' | 'comment'> & { visual: QuoteVisual } {
  // A generated picture is named by the whole of its prompt.
  const name = defangQuoteSyntax(sliceWhole(visual.name.replace(/\s+/gu, ' ').trim(), MAX_TEXT)) || visual.kind
  const pick = at?.pick ?? null
  const words = (pick && defangQuoteSyntax(elementWords(pick))) || name
  return {
    turnId: visual.turnId || VISUAL_QUOTE_TURN,
    quote: words,
    exact: words,
    prefix: '',
    suffix: '',
    visual: {
      key: visualKey(visual.content),
      name,
      kind: visual.kind,
      ...(at ? { spot: at.spot } : {}),
      ...(pick
        ? {
            element: {
              selector: pick.selector,
              tag: pick.tagName,
              attributes: elementAttributesText(pick.attributes),
              html: elementHtmlSnippet(pick.outerHtml),
            },
          }
        : {}),
    },
  }
}
