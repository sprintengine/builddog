// A clicked element as a quote carries it: its attributes and its HTML held to
// the caps, and the words that stand for it on the chip.

import { QUOTE_ELEMENT_ATTRIBUTES_CHARS, QUOTE_ELEMENT_HTML_CHARS } from './chat-quotes'

// The attributes in the order an agent searches by: the ones a person names
// an element with first, then where it points.
const ATTRIBUTE_ORDER = [
  'id',
  'data-testid',
  'data-test-id',
  'data-test',
  'data-cy',
  'data-qa',
  'class',
  'name',
  'type',
  'role',
  'aria-label',
  'title',
  'alt',
  'placeholder',
  'for',
  'href',
  'src',
]

/** An element's attributes as HTML writes them, the telling ones first, held to the cap a quote carries. */
export function elementAttributesText(attributes: Record<string, string>): string {
  const keys = [
    ...ATTRIBUTE_ORDER.filter((key) => key in attributes),
    ...Object.keys(attributes).filter((key) => !ATTRIBUTE_ORDER.includes(key)),
  ]
  let text = ''
  for (const key of keys) {
    const value = attributes[key]!.replace(/\s+/gu, ' ').trim()
    if (!value) continue
    const pair = `${key}="${value.replace(/"/gu, '&quot;')}"`
    const next = text ? `${text} ${pair}` : pair
    if (next.length > QUOTE_ELEMENT_ATTRIBUTES_CHARS) break
    text = next
  }
  return text
}

/** The start of an element's HTML, whitespace folded, cut with an ellipsis past the cap a quote carries. */
export function elementHtmlSnippet(outerHtml: string): string {
  const folded = outerHtml.replace(/\s+/gu, ' ').trim()
  return folded.length <= QUOTE_ELEMENT_HTML_CHARS ? folded : `${folded.slice(0, QUOTE_ELEMENT_HTML_CHARS - 1)}…`
}

/** What stands for an element: its visible words, else its accessible name, else its tag. */
export function elementWords(element: { text: string; attributes: Record<string, string>; tagName: string }): string {
  const { attributes } = element
  // Folded before one is chosen: a name of spaces alone is no name.
  const named = [element.text, attributes['aria-label'], attributes.alt, attributes.title, attributes.placeholder]
    .map((each) => (each ?? '').replace(/\s+/gu, ' ').trim())
    .find(Boolean)
  return named ?? `<${element.tagName}>`
}
