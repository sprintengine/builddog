import { errorMessage } from '../../../shared/errors'
import type { ControlRpc } from '../../bootstrap/control-rpc'
import { SERVER_EVENTS, SHELL_METHODS } from '../../desktop/server-methods'
import {
  HIDDEN_PAGE_START_TIMEOUT_MS,
  readHiddenPageShellAnswer,
  type HiddenPageLogLine,
  type HiddenPageShellAnswer,
  type HiddenPageShellCall,
} from '../../../shared/hidden-pages'
import { copy } from '../../../shared/copy'
import type { HiddenPageShell } from './hidden-pages'

// An extension's hidden pages across the control channel: the pages run in
// the desktop shell (main/hidden-pages/), and the extensions' workers in the
// server. Both halves are here, so the request and the handler cannot drift.

const words = copy.server.extensions.hiddenPages

/**
 * How long the server waits for the shell: a start and a call, twice over,
 * since the shell starts a page that crashed again once and runs the call
 * again; and a little more for the channel.
 */
export function hiddenPageCallDeadlineMs(timeoutMs: number): number {
  return 2 * (HIDDEN_PAGE_START_TIMEOUT_MS + timeoutMs) + 5_000
}

/** The server's half: the shell's pages, asked over the control channel. */
export function shellHiddenPagesOverControl(rpc: Pick<ControlRpc, 'call' | 'emit' | 'on'>): HiddenPageShell {
  return {
    async call(request) {
      try {
        const answer = await rpc.call(SHELL_METHODS.hiddenPageCall, request, {
          timeoutMs: hiddenPageCallDeadlineMs(request.timeoutMs),
        })
        return (
          readHiddenPageShellAnswer(answer) ?? { ok: false, code: 'unavailable', message: words.shellAnsweredBadly }
        )
      } catch (error) {
        const message = words.shellUnreachable(errorMessage(error))
        return {
          ok: false,
          code: (error as { code?: unknown }).code === 'timeout' ? 'timeout' : 'unavailable',
          message,
        }
      }
    },
    stop(extensionId) {
      rpc.emit(SERVER_EVENTS.hiddenPageStop, { extensionId })
    },
    onLog(listener) {
      return rpc.on(SERVER_EVENTS.hiddenPageLog, (raw) => {
        const line = (raw ?? {}) as Partial<HiddenPageLogLine>
        if (typeof line.extensionId !== 'string' || typeof line.pageId !== 'string' || typeof line.message !== 'string')
          return
        listener({
          extensionId: line.extensionId,
          pageId: line.pageId,
          level: line.level === 'warn' ? 'warn' : 'error',
          message: line.message.slice(0, 2000),
        })
      })
    },
  }
}

/** What the shell runs pages with (main/hidden-pages/hidden-pages-shell.ts). */
export type ShellHiddenPages = {
  call(request: HiddenPageShellCall): Promise<HiddenPageShellAnswer>
  stop(extensionId: string): void
  stopAll(): void
  onLog(listener: (line: HiddenPageLogLine) => void): () => void
}

/** A call as the server sent it, read as input: the fields that the shell acts on, or null. */
export function readHiddenPageShellCall(params: unknown): HiddenPageShellCall | null {
  if (params === null || typeof params !== 'object') return null
  const call = params as Record<string, unknown>
  const { extensionId, pageId, hash, html, method, timeoutMs } = call
  if (typeof extensionId !== 'string' || typeof pageId !== 'string' || typeof hash !== 'string') return null
  if (typeof method !== 'string' || typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0)
    return null
  if (html !== undefined && typeof html !== 'string') return null
  return {
    extensionId,
    pageId,
    hash,
    ...(html !== undefined ? { html } : {}),
    method,
    params: call.params,
    timeoutMs,
  }
}

/** The shell's half: run the server's calls on the shell's pages, and tell the server what they print. */
export function serveHiddenPages(
  rpc: Pick<ControlRpc, 'handle' | 'emit' | 'on'>,
  pages: ShellHiddenPages,
): { reset(): void } {
  rpc.handle(SHELL_METHODS.hiddenPageCall, async (params): Promise<HiddenPageShellAnswer> => {
    const call = readHiddenPageShellCall(params)
    // not-copy: The server sends only calls that it has already checked, so only a programming mistake raises this.
    if (!call) throw new Error('A hidden page call names its extension, page, document hash, method and timeout.')
    return pages.call(call)
  })
  rpc.on(SERVER_EVENTS.hiddenPageStop, (raw) => {
    const extensionId = (raw as { extensionId?: unknown } | null)?.extensionId
    if (typeof extensionId === 'string') pages.stop(extensionId)
  })
  pages.onLog((line) => rpc.emit(SERVER_EVENTS.hiddenPageLog, line))
  return {
    // The server that started the pages is gone: so is every worker that called them.
    reset: () => pages.stopAll(),
  }
}
