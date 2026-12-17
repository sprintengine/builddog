// Hidden pages: a page with a browser's DOM and no window, which only the
// extension's worker calls. A worker runs in Node, so code that needs a
// canvas, text measurement, layout or an image encoder cannot run there. It
// runs in a hidden page instead, and the worker asks it for each result.
//
// extension.json lists each page under `contributes.hiddenPages` with an `id`
// and an `entry`. The entry is loaded as a frame's entry is: an ES module that
// imports only its own files by relative paths, in a sandbox with an opaque
// origin, no network, no Node and nothing of BuildDog's windows. Its
// `mount(root, studio)` is handed the `HiddenPageStudio` below, and registers
// what the worker may call with `studio.serve`.
//
// In the worker, `studio.hiddenPage(id).call(method, params)` resolves with
// what the page's handler answered. BuildDog starts the page on the first
// call, keeps it while the worker runs, starts it again after a crash, and
// stops it when the extension is switched off. A call never passes through a
// window, so its params and its answer may each carry 16 MiB, as structured
// clones: plain data, typed arrays and `ArrayBuffer`s, but no functions.
//
// Pure (no Node APIs, no values imported from index) and safe in any runtime.

/** The most that a call's params, or its answer, may take up once serialized: 16 MiB. */
export const HIDDEN_PAGE_MAX_BYTES = 16 * 1024 * 1024

/** How long a call waits for its answer unless it says otherwise. */
export const HIDDEN_PAGE_CALL_TIMEOUT_MS = 30_000

/** The longest that a call may ask to wait. */
export const HIDDEN_PAGE_MAX_TIMEOUT_MS = 10 * 60_000

/** The longest name a page's method may have. */
export const HIDDEN_PAGE_METHOD_MAX_CHARS = 128

/**
 * Why a call to a hidden page failed, as the error's `code`:
 *
 * - `unavailable`: BuildDog cannot run a hidden page here (`supports('hiddenPages')`
 *   is false), or the page did not start, or it crashed twice in a row.
 * - `not_declared`: extension.json lists no hidden page with that id.
 * - `unknown_method`: the page serves no method of that name.
 * - `invalid_params`: the method's name is not a string, or the params cannot be cloned.
 * - `too_large`: the params, or the answer, are larger than `HIDDEN_PAGE_MAX_BYTES`.
 * - `timeout`: no answer came within the call's `timeoutMs`.
 * - `failed`: the page's handler threw; the message is its own.
 */
export const HIDDEN_PAGE_ERROR_CODES = [
  'unavailable',
  'not_declared',
  'unknown_method',
  'invalid_params',
  'too_large',
  'timeout',
  'failed',
] as const
export type HiddenPageErrorCode = (typeof HIDDEN_PAGE_ERROR_CODES)[number]

/** The error that a call rejects with. */
export type HiddenPageError = Error & { code: HiddenPageErrorCode }

/** What a call may say about itself. */
export type HiddenPageCallOptions = {
  /** How long to wait for the answer, in milliseconds. Default `HIDDEN_PAGE_CALL_TIMEOUT_MS`, at most `HIDDEN_PAGE_MAX_TIMEOUT_MS`. */
  timeoutMs?: number
}

/** A hidden page as the worker reaches it (`studio.hiddenPage(id)`). */
export type HiddenPageHandle = {
  /** The page's id in extension.json. */
  readonly id: string
  /**
   * Call one of the methods that the page serves, and resolve with its
   * answer. Rejects with a `HiddenPageError`.
   */
  call<Result = unknown>(method: string, params?: unknown, options?: HiddenPageCallOptions): Promise<Result>
}

/**
 * One method that a page serves: it is handed the params and answers the
 * result, or throws. Written as a method's type, so that a handler may name
 * the type of its own params; one that names none is handed `unknown`.
 */
export type HiddenPageHandler = { handle(params: unknown): unknown }['handle']

/** The methods that a page serves, by name. */
export type HiddenPageHandlers = Record<string, HiddenPageHandler>

/** The `studio` that a hidden page's `mount(root, studio)` is handed. */
export type HiddenPageStudio = {
  readonly api: { readonly version: 1 }
  /** Which of the extension's hidden pages this is. */
  readonly page: { readonly id: string }
  /**
   * Serve methods for the worker to call. A later call adds to the methods
   * already served, and serves a name again with its new handler. Answers
   * what takes these handlers back out.
   */
  serve(handlers: HiddenPageHandlers): { dispose(): void }
}

/** What a hidden page's entry exports. */
export type HiddenPageEntry = {
  mount(root: HTMLElement, studio: HiddenPageStudio): unknown
}

/** Why `timeoutMs` cannot be used, or null. */
export function hiddenPageTimeoutProblem(timeoutMs: unknown): string | null {
  if (timeoutMs === undefined) return null
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0)
    return 'timeoutMs must be a positive number of milliseconds.'
  if (timeoutMs > HIDDEN_PAGE_MAX_TIMEOUT_MS)
    return `timeoutMs may be at most ${HIDDEN_PAGE_MAX_TIMEOUT_MS} (${HIDDEN_PAGE_MAX_TIMEOUT_MS / 60_000} minutes).`
  return null
}

/** Why `method` cannot name a page's method, or null. */
export function hiddenPageMethodProblem(method: unknown): string | null {
  if (typeof method !== 'string' || method.length === 0) return 'A hidden page’s method is named by a string.'
  if (method.length > HIDDEN_PAGE_METHOD_MAX_CHARS)
    return `A hidden page’s method name may be at most ${HIDDEN_PAGE_METHOD_MAX_CHARS} characters.`
  return null
}

/** An error with a hidden page's code. */
export function hiddenPageError(code: HiddenPageErrorCode, message: string): HiddenPageError {
  const error = new Error(message) as HiddenPageError
  error.name = 'HiddenPageError'
  error.code = code
  return error
}

/** Whether `code` is one of the codes that a call rejects with. */
export function isHiddenPageErrorCode(code: unknown): code is HiddenPageErrorCode {
  return typeof code === 'string' && (HIDDEN_PAGE_ERROR_CODES as readonly string[]).includes(code)
}
