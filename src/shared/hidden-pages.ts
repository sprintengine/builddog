// What the three halves of an extension's hidden page agree on: the Studio
// server, which holds the extension and builds the page's document; the
// desktop shell, which runs the page in a window that nobody sees; and the
// page's own bootstrap, which speaks to the shell over a message port.
//
// The worker calls `studio.hiddenPage(id).call(method, params)`. Its server
// checks the call and builds the page's document from the extension's
// verified files (server/extensions/hidden-pages/), then asks the shell over
// the control channel (`SHELL_METHODS.hiddenPageCall`). The shell starts the
// page when it is not running (main/hidden-pages/), hands it the call over a
// message port, and answers what the page answered. Nothing crosses a window,
// so a call and its answer may each carry HIDDEN_PAGE_MAX_BYTES.

import {
  HIDDEN_PAGE_ERROR_CODES,
  HIDDEN_PAGE_MAX_BYTES,
  type HiddenPageErrorCode,
} from '../../packages/extension-sdk/src/hidden-pages'
import { EXTENSION_FRAME_HASH_PATTERN, EXTENSION_FRAME_SCHEME } from './extension-frames'

export { HIDDEN_PAGE_MAX_BYTES, type HiddenPageErrorCode }

/** How long a page has from its load to saying that its `mount` finished. */
export const HIDDEN_PAGE_START_TIMEOUT_MS = 30_000

/** The host of the shell's scheme that serves hidden pages' documents: `studio-ext://hidden/<hash>`. */
export const HIDDEN_PAGE_SCHEME_HOST = 'hidden'

/** A hidden page's document address in the shell. */
export function hiddenPageUrl(hash: string): string {
  return `${EXTENSION_FRAME_SCHEME}://${HIDDEN_PAGE_SCHEME_HOST}/${hash}`
}

/** The hash a hidden page's address names, or null when it names none. */
export function hiddenPageHashOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== `${EXTENSION_FRAME_SCHEME}:` || parsed.host !== HIDDEN_PAGE_SCHEME_HOST) return null
    const hash = parsed.pathname.replace(/^\//u, '')
    return EXTENSION_FRAME_HASH_PATTERN.test(hash) ? hash : null
  } catch {
    return null
  }
}

/** The channel on which the shell hands the page's preload its message port. */
export const HIDDEN_PAGE_PORT_CHANNEL = 'hidden-page:port'

/** What the preload posts to the page with the port, so that the bootstrap knows the message. */
export const HIDDEN_PAGE_PORT_TOKEN = 'builddog-hidden-page:port'

// ── Between the shell and the page, over the port ────────────────────────────

/** The shell asks the page to run one method. */
export type HiddenPageCallMessage = { kind: 'call'; id: number; method: string; params: unknown }

/** What the page tells the shell. */
export type HiddenPagePortMessage =
  /** Its `mount` finished: calls may come. */
  | { kind: 'ready' }
  /** Its entry did not load, or its `mount` threw. */
  | { kind: 'failed'; message: string }
  | { kind: 'answer'; id: number; ok: true; value: unknown }
  | { kind: 'answer'; id: number; ok: false; code: HiddenPageErrorCode; message: string }
  /** A line for the extension's log: an error or warning that the page printed. */
  | { kind: 'log'; level: 'error' | 'warn'; message: string }

// ── Between the server and the shell, over the control channel ──────────────

/** One call that the server asks of the shell. */
export type HiddenPageShellCall = {
  extensionId: string
  pageId: string
  /** The hash of the page's document, as the server built it now. */
  hash: string
  /** The document itself, sent only when the shell said that it does not hold it. */
  html?: string
  method: string
  params: unknown
  /** How long the page has to answer, once it is running. */
  timeoutMs: number
}

/**
 * What the shell answers. `document_missing` is the shell's alone: it holds
 * no document under that hash, and the server sends the call again with it.
 */
export type HiddenPageShellAnswer =
  { ok: true; value: unknown } | { ok: false; code: HiddenPageErrorCode | 'document_missing'; message: string }

/** The shell's line for an extension's log, sent to the server as an event. */
export type HiddenPageLogLine = { extensionId: string; pageId: string; level: 'error' | 'warn'; message: string }

/** Whether `code` is one that a call to a hidden page answers with. */
export function isHiddenPageAnswerCode(code: unknown): code is HiddenPageErrorCode | 'document_missing' {
  return code === 'document_missing' || (HIDDEN_PAGE_ERROR_CODES as readonly unknown[]).includes(code)
}

/** A shell's answer, read as input: anything that is not one is a failure. */
export function readHiddenPageShellAnswer(value: unknown): HiddenPageShellAnswer | null {
  if (value === null || typeof value !== 'object') return null
  const answer = value as Record<string, unknown>
  if (answer.ok === true) return { ok: true, value: answer.value }
  if (answer.ok === false && isHiddenPageAnswerCode(answer.code) && typeof answer.message === 'string')
    return { ok: false, code: answer.code, message: answer.message }
  return null
}
