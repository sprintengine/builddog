// An extension's hidden pages, as its Studio server reaches them: the half of
// `studio.hiddenPage(id).call` that is not a window.
//
// The server checks each call (its method, its timeout and the size of its
// params), builds the page's document from the extension's verified files,
// and asks the desktop shell to run the call (hidden-page-bridge.ts). A server
// with no desktop shell beside it (a headless one, a WSL distribution's, an
// SSH machine's) cannot run a page: `supports('hiddenPages')` is false there,
// and every call is refused `unavailable`.
//
// The shell keeps a page's document under its hash, so the document crosses
// the control channel only the first time, and again after the extension's
// code changed.

import { serialize } from 'node:v8'

import {
  HIDDEN_PAGE_CALL_TIMEOUT_MS,
  HIDDEN_PAGE_MAX_BYTES,
  hiddenPageError,
  hiddenPageMethodProblem,
  hiddenPageTimeoutProblem,
  type HiddenPageErrorCode,
} from '../../../../packages/extension-sdk/src/hidden-pages'
import type { HiddenPageLogLine, HiddenPageShellAnswer, HiddenPageShellCall } from '../../../shared/hidden-pages'
import { copy } from '../../../shared/copy'

const words = copy.server.extensions.hiddenPages

/** One call of a worker to one of its extension's hidden pages. */
export type HiddenPageCallRequest = {
  extensionId: string
  pageId: string
  method: string
  params: unknown
  timeoutMs?: number
}

/** What the module kernel and the workers reach: whether pages run here, a call, and the stop of an extension's pages. */
export type HiddenPagesPort = {
  available(): boolean
  /** Resolves with the page's answer, or rejects with a `HiddenPageError`. */
  call(request: HiddenPageCallRequest): Promise<unknown>
  /** Stop every page of an extension: its worker stopped, or it was switched off. */
  stop(extensionId: string): void
}

/** The desktop shell, which runs the pages (hidden-page-bridge.ts). */
export type HiddenPageShell = {
  call(request: HiddenPageShellCall): Promise<HiddenPageShellAnswer>
  stop(extensionId: string): void
  /** Hear the lines that the pages print, for their extensions' logs. */
  onLog(listener: (line: HiddenPageLogLine) => void): () => void
}

/** A page's document, or why there is none to run. */
export type HiddenPageDocumentAnswer =
  | { ok: true; hash: string; html: string }
  | { ok: false; code: Extract<HiddenPageErrorCode, 'not_declared' | 'unavailable'>; message: string }

export type ServerHiddenPagesDeps = {
  /** The shell, or null on a server with none. */
  shell: HiddenPageShell | null
  /** The page's document as the extension stands now. */
  document(extensionId: string, pageId: string): Promise<HiddenPageDocumentAnswer>
}

export function createServerHiddenPages(deps: ServerHiddenPagesDeps): HiddenPagesPort {
  return {
    available: () => deps.shell !== null,

    async call(request) {
      const { shell } = deps
      if (!shell) throw hiddenPageError('unavailable', words.notHere)
      const methodProblem = hiddenPageMethodProblem(request.method)
      if (methodProblem) throw hiddenPageError('invalid_params', methodProblem)
      const timeoutProblem = hiddenPageTimeoutProblem(request.timeoutMs)
      if (timeoutProblem) throw hiddenPageError('invalid_params', timeoutProblem)
      // Measured as it would cross: a structured clone, which is what the
      // control channel and the page's port both carry.
      let bytes: number
      try {
        bytes = serialize(request.params).byteLength
      } catch (error) {
        throw hiddenPageError(
          'invalid_params',
          words.paramsNotCloned(request.method, error instanceof Error ? error.message : String(error)),
        )
      }
      if (bytes > HIDDEN_PAGE_MAX_BYTES)
        throw hiddenPageError('too_large', words.paramsTooLarge(request.method, HIDDEN_PAGE_MAX_BYTES / (1024 * 1024)))
      const document = await deps.document(request.extensionId, request.pageId)
      if (!document.ok) throw hiddenPageError(document.code, document.message)
      const call: HiddenPageShellCall = {
        extensionId: request.extensionId,
        pageId: request.pageId,
        hash: document.hash,
        method: request.method,
        params: request.params,
        timeoutMs: request.timeoutMs ?? HIDDEN_PAGE_CALL_TIMEOUT_MS,
      }
      let answer = await shell.call(call)
      // The shell holds no document under this hash: the first call to this
      // page, or the first since the extension's code changed.
      if (!answer.ok && answer.code === 'document_missing') answer = await shell.call({ ...call, html: document.html })
      if (answer.ok) return answer.value
      throw hiddenPageError(answer.code === 'document_missing' ? 'unavailable' : answer.code, answer.message)
    },

    stop(extensionId) {
      deps.shell?.stop(extensionId)
    },
  }
}
