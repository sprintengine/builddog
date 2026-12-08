import {
  BROWSER_MAX_OUTER_HTML,
  BROWSER_SELECTION_MAX_TEXT,
  type BrowserPageSelection,
  type BrowserSelectionPlace,
  type BrowserPickTheme,
  type BrowserPickedElement,
} from '../../../../../../shared/browser'
import {
  BROWSER_QUOTE_TURN,
  QUOTE_ELEMENT_ATTRIBUTES_CHARS,
  QUOTE_ELEMENT_HTML_CHARS,
  defangQuoteSyntax,
  normaliseLineBreaks,
} from '../../../../../../shared/chat-quotes'
import type { SelectionAnchor, SelectionCitation } from '../../../panels/agentChat/quoteSelection'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { focusedAgentTabInLayout } from '../../../../utils/modelRegistry'
import { bracketedPaste } from '../../../../utils/terminalDrop'
import { listTerminals, writeTerminal } from '../../../../studio/terminals'

// What a pick, or words selected on the page, become for an agent.
//
// In a chat they become a quote, as a passage of a reply does: a numbered chip
// in the composer with a comment, which reaches the agent with the page and,
// for an element, its selector, attributes and the start of its HTML
// (`pageQuoteOfElement`, `pageQuoteOfSelection`; shared/chat-quotes.ts sets it
// out for the agent).
//
// Copied, or with no chat to quote into, an element pick is
// a `<browser_element>` block with the page URL, a stable selector, the React
// component and source when the page exposes them, the element's HTML and the
// styles that decide how it looks — parked at the focused agent terminal's
// prompt, unsubmitted, the way a dragged skill is. Pure, so it is testable.

export function buildBrowserElementBlock(picked: BrowserPickedElement, screenshotPath: string | null): string {
  const attributes = [
    `url="${escapeAttribute(picked.url)}"`,
    `selector="${escapeAttribute(picked.selector)}"`,
    picked.components.length > 0 ? `component="${escapeAttribute(picked.components.join(' < '))}"` : null,
    picked.source ? `source="${escapeAttribute(picked.source)}"` : null,
  ].filter((part): part is string => part !== null)
  const styles = Object.entries(picked.styles)
    .map(([key, value]) => `${key}:${withoutBlockTags(value)}`)
    .join('; ')
  const lines = [
    `<browser_element ${attributes.join(' ')}>`,
    `<html>${withoutBlockTags(picked.outerHtml)}</html>`,
    styles ? `<styles>${styles}</styles>` : null,
    '</browser_element>',
    // not-copy: a line of the picked element's block that is sent to the agent as its input.
    screenshotPath ? `Screenshot: ${screenshotPath}` : null,
  ].filter((line): line is string => line !== null)
  return lines.join('\n')
}

// The element's HTML and its computed styles are the page's text, set inside
// the block's own `<html>` and `<styles>` elements. A tag in that text naming
// one of the block's elements could end the block early and leave whatever
// the page wrote after it reading as the person's prompt, so its `<` is
// written as `&lt;`. Only those tags: the rest of the markup stays as the page
// has it, which is what an agent reads best. Matched however a parser would
// still call it a tag — any case, space before the name or the slash.
const BLOCK_TAG = /<(?=\s*\/?\s*(?:html|styles|browser_element)\b)/gi

// The block can also be pasted into a chat's composer, which reads a quote's
// address or a `[quote N]` label as one of the person's own quotes, so those
// are taken apart in everything that the page wrote, and every kind of line
// break is a plain one.
function withoutBlockTags(value: string): string {
  return normaliseLineBreaks(defangQuoteSyntax(value)).replace(BLOCK_TAG, '&lt;')
}

function escapeAttribute(value: string): string {
  return normaliseLineBreaks(defangQuoteSyntax(value))
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, ' ')
}

// The page controls what the guest preload reports (it owns the DOM the
// preload reads, and the world its React context comes from), so the payload
// is untrusted: every field is re-typed and
// re-capped here before it reaches an agent's prompt or the clipboard.
const MAX_TEXT = 200
const MAX_SELECTOR = 1000
const MAX_URL = 2048
const MAX_TITLE = 300
const MAX_STYLE_VALUE = 200
const MAX_STYLES = 40
const MAX_COMPONENTS = 3
const MAX_COMPONENT_NAME = 80
const MAX_ATTRIBUTES = 20
const MAX_ATTRIBUTE_VALUE = 200

// C0/C1 controls (and DEL) are stripped, keeping only tab and newline: the
// block is delivered as a bracketed paste, and an ESC sequence in an attribute
// could end the paste early and hand the rest to the CLI as keystrokes.
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

function cappedString(value: unknown, max: number): string | null {
  return typeof value === 'string' ? value.replace(CONTROL_CHARS, '').slice(0, max) : null
}

function finiteRect(value: unknown): BrowserPickedElement['rect'] | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const numbers = [raw.x, raw.y, raw.width, raw.height]
  if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e7)) return null
  return { x: raw.x as number, y: raw.y as number, width: raw.width as number, height: raw.height as number }
}

export function normalizePickedElement(input: unknown): BrowserPickedElement | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const url = cappedString(raw.url, MAX_URL)
  const selector = cappedString(raw.selector, MAX_SELECTOR)
  const tagName = cappedString(raw.tagName, 40)
  const rect = finiteRect(raw.rect)
  if (url === null || selector === null || tagName === null || rect === null) return null
  const viewportRaw = raw.viewport as Record<string, unknown> | undefined
  const viewport =
    viewportRaw &&
    typeof viewportRaw.width === 'number' &&
    typeof viewportRaw.height === 'number' &&
    Number.isFinite(viewportRaw.width) &&
    Number.isFinite(viewportRaw.height)
      ? { width: viewportRaw.width, height: viewportRaw.height }
      : { width: 0, height: 0 }
  const styles: Record<string, string> = {}
  if (raw.styles && typeof raw.styles === 'object') {
    for (const [key, value] of Object.entries(raw.styles as Record<string, unknown>).slice(0, MAX_STYLES)) {
      if (typeof value === 'string' && /^[a-z-]+$/.test(key)) styles[key] = value.slice(0, MAX_STYLE_VALUE)
    }
  }
  const attributes: Record<string, string> = {}
  if (raw.attributes && typeof raw.attributes === 'object') {
    for (const [key, value] of Object.entries(raw.attributes as Record<string, unknown>).slice(0, MAX_ATTRIBUTES)) {
      if (typeof value === 'string' && /^[a-z][a-z-]*$/.test(key))
        attributes[key] = value.replace(CONTROL_CHARS, '').slice(0, MAX_ATTRIBUTE_VALUE)
    }
  }
  const components = Array.isArray(raw.components)
    ? raw.components
        .filter((c): c is string => typeof c === 'string')
        .slice(0, MAX_COMPONENTS)
        .map((c) => c.slice(0, MAX_COMPONENT_NAME))
    : []
  return {
    url,
    title: cappedString(raw.title, MAX_TITLE) ?? '',
    selector,
    tagName,
    text: cappedString(raw.text, MAX_TEXT) ?? '',
    outerHtml: cappedString(raw.outerHtml, BROWSER_MAX_OUTER_HTML) ?? '',
    rect,
    viewport,
    styles,
    attributes,
    components,
    source: cappedString(raw.source, 500),
  }
}

/** Words selected on a page, as the guest reported them, re-typed and capped; null when they are not that. */
export function normalizePageSelection(input: unknown): BrowserPageSelection | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const url = cappedString(raw.url, MAX_URL)
  const text = cappedString(raw.text, BROWSER_SELECTION_MAX_TEXT)?.trim()
  const place = normalizeSelectionPlace(input)
  if (!url || !text || !place) return null
  return { url, title: cappedString(raw.title, MAX_TITLE) ?? '', text, ...place }
}

/** Where the page says its selection sits now, re-typed, or null when it is malformed. */
export function normalizeSelectionPlace(input: unknown): BrowserSelectionPlace | null {
  if (!input || typeof input !== 'object') return null
  const raw = input as Record<string, unknown>
  const box = raw.rect as Record<string, unknown> | undefined
  const view = raw.viewport as Record<string, unknown> | undefined
  const finite = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e7
  if (!box || !view) return null
  if (![box.left, box.top, box.right, box.bottom, view.width, view.height].every(finite)) return null
  return {
    rect: {
      left: box.left as number,
      top: box.top as number,
      right: box.right as number,
      bottom: box.bottom as number,
    },
    viewport: { width: view.width as number, height: view.height as number },
  }
}

/**
 * A box in the guest's viewport, in the host window's coordinates: the guest
 * is drawn into `frame` (its <webview>'s box on screen, after any device
 * frame's scale or the miniature's), and `viewport` is the guest's own size
 * in its CSS px, so the ratio between the two covers every zoom at once.
 */
export function guestBoxOnScreen(
  box: { left: number; top: number; right: number; bottom: number },
  viewport: { width: number; height: number },
  frame: { left: number; top: number; width: number; height: number },
): SelectionAnchor {
  const scaleX = viewport.width > 0 ? frame.width / viewport.width : 1
  const scaleY = viewport.height > 0 ? frame.height / viewport.height : scaleX
  const clampX = (x: number) => Math.max(frame.left, Math.min(frame.left + frame.width, x))
  const clampY = (y: number) => Math.max(frame.top, Math.min(frame.top + frame.height, y))
  return {
    left: clampX(frame.left + box.left * scaleX),
    right: clampX(frame.left + box.right * scaleX),
    top: clampY(frame.top + box.top * scaleY),
    bottom: clampY(frame.top + box.bottom * scaleY),
  }
}

/** Words selected on a page, as a quote: the passage and the page it is on. */
export function pageQuoteOfSelection(selection: BrowserPageSelection): SelectionCitation {
  const text = selection.text.trim()
  return {
    turnId: BROWSER_QUOTE_TURN,
    quote: text,
    exact: text.replace(/\s+/gu, ' '),
    prefix: '',
    suffix: '',
    page: { url: selection.url, title: selection.title.trim() },
  }
}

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

/**
 * A picked element, as a quote: its visible words are the passage (else its
 * accessible name, else its tag), and the page, its selector, tag,
 * attributes, the start of its HTML and the nearest React component go with
 * them. Not the source file: React 19 dropped the debug source it came from,
 * and an agent finds the code by the words and the selector.
 */
export function pageQuoteOfElement(picked: BrowserPickedElement): SelectionCitation {
  const named =
    picked.text.trim() ||
    picked.attributes['aria-label'] ||
    picked.attributes.alt ||
    picked.attributes.title ||
    picked.attributes.placeholder ||
    `<${picked.tagName}>`
  const passage = named.replace(/\s+/gu, ' ').trim()
  const component = picked.components[0]
  return {
    turnId: BROWSER_QUOTE_TURN,
    quote: passage,
    exact: passage,
    prefix: '',
    suffix: '',
    page: {
      url: picked.url,
      title: picked.title.trim(),
      element: {
        selector: picked.selector,
        tag: picked.tagName,
        attributes: elementAttributesText(picked.attributes),
        html: elementHtmlSnippet(picked.outerHtml),
        ...(component ? { component } : {}),
      },
    },
  }
}

export type SendToAgentResult = { ok: true } | { ok: false; reason: 'no_agent' | 'no_session' | 'write_failed' }

/**
 * Park text at the focused agent's prompt, unsubmitted: the agent the
 * workspace's layout says is on screen, through its live pty. Nothing is
 * submitted — a bracketed paste is text at the prompt, not a keypress.
 */
export async function sendTextToFocusedAgent(workspaceId: string, text: string): Promise<SendToAgentResult> {
  const focused = focusedAgentTabInLayout(chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.layoutModel)
  if (!focused) return { ok: false, reason: 'no_agent' }
  let sessionId = focused.sessionId
  try {
    const sessions = await listTerminals()
    const live = sessions.find(
      (session) =>
        session.kind === 'agent' &&
        session.processAlive &&
        (session.sessionId === sessionId ||
          (session.workspaceId === workspaceId && session.agentId === focused.agentId)),
    )
    if (!live) return { ok: false, reason: 'no_session' }
    sessionId = live.sessionId
    // A trailing space, the convention every other prefill follows: the caret
    // sits after the block, and nothing submits even in a CLI without
    // bracketed-paste support (a literal newline would).
    await writeTerminal(sessionId, bracketedPaste(`${text} `))
    return { ok: true }
  } catch {
    return { ok: false, reason: 'write_failed' }
  }
}

/** The picker overlay's colours, read from the app's live tokens. */
export function readPickTheme(): BrowserPickTheme {
  const style = getComputedStyle(document.documentElement)
  // Fallbacks are CSS system colours, never literals of our own: a token that
  // failed to resolve is the theme's problem, not a second palette.
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  // not-copy: the fallbacks are CSS system colour keywords, which no person reads.
  return {
    accent: read('--accent-primary', 'Highlight'),
    accentSoft: read('--accent-primary-soft', 'transparent'),
    chipBackground: read('--bg-surface-raised', 'Canvas'),
    chipBorder: read('--border-strong', 'GrayText'),
    chipText: read('--text-strong', 'CanvasText'),
  }
}
