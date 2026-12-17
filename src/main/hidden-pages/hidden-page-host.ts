// The half of one hidden page that is not a window: its start, its calls,
// what happens when it crashes or is slow, and its stop. The window lives in
// hidden-page-window.ts behind the `HiddenPageTransport` below, so every rule
// here can be proved without starting Electron (hidden-page-host.test.ts).
//
// - A page starts on the first call, from the document that the call names,
//   and stays up. A call that names another document (the extension's code
//   changed) stops the page and starts the new one.
// - Calls run side by side, and each is matched to its answer by its id. An
//   answer that comes after its call gave up is dropped.
// - A call waits `timeoutMs` for its answer, from when the page is ready. One
//   that waits longer is answered `timeout`; the page is kept, and the next
//   call goes to it. A page that hangs outright is reported unresponsive by
//   its window, which counts as a crash.
// - A page that crashes is started again for the calls that it was serving,
//   once. A call whose page crashes a second time is answered `unavailable`.
//   A page whose `mount` failed is not started again for that call: the same
//   code would fail the same way.
// - An answer larger than HIDDEN_PAGE_MAX_BYTES is answered `too_large`.

import { serialize } from 'node:v8'

import {
  HIDDEN_PAGE_MAX_BYTES,
  type HiddenPageCallMessage,
  type HiddenPagePortMessage,
  type HiddenPageShellAnswer,
} from '../../shared/hidden-pages'
import { copy } from '../../shared/copy'

const words = copy.main.hiddenPages

/** The page's document: its bytes, and the hash it is served under. */
export type HiddenPageDocument = { hash: string; html: string }

/** Why a start failed: the page said its `mount` failed, or its window went or never answered. */
export class HiddenPageStartError extends Error {
  constructor(
    readonly kind: 'failed' | 'crashed',
    message: string,
  ) {
    super(message)
    this.name = 'HiddenPageStartError'
  }
}

export type HiddenPageTransport = {
  /**
   * Load the document and resolve once the page says that its `mount`
   * finished. Rejects with a `HiddenPageStartError`.
   */
  start(document: HiddenPageDocument): Promise<void>
  post(message: HiddenPageCallMessage): void
  onMessage(listener: (message: HiddenPagePortMessage) => void): () => void
  /** The page's window crashed, hung, or closed. */
  onCrashed(listener: (reason: string) => void): () => void
  stop(): void
}

export type HiddenPageHostDeps = {
  pageId: string
  /** A fresh transport for each start: a window that crashed is not used again. */
  transport: () => HiddenPageTransport
  setTimer?: (fn: () => void, ms: number) => { cancel(): void }
  /** The size of an answer as it crosses back; throws when it cannot be cloned. */
  measure?: (value: unknown) => number
  /** An error or warning that the page printed, for its extension's log. */
  onLog?: (level: 'error' | 'warn', message: string) => void
  log?: (message: string, details?: Record<string, unknown>) => void
}

export type HiddenPageCall = {
  document: HiddenPageDocument
  method: string
  params: unknown
  timeoutMs: number
}

export type HiddenPageHost = {
  call(call: HiddenPageCall): Promise<HiddenPageShellAnswer>
  /** Stop the page; calls that are waiting are answered `unavailable`. */
  stop(): void
  /** Whether a page is up, or starting. */
  running(): boolean
}

const defaultSetTimer = (fn: () => void, ms: number): { cancel(): void } => {
  const timer = setTimeout(fn, ms)
  return { cancel: () => clearTimeout(timer) }
}

const defaultMeasure = (value: unknown): number => serialize(value).byteLength

type Page = {
  hash: string
  transport: HiddenPageTransport
  ready: Promise<void>
  /** The calls waiting on this page, by id. */
  waiting: Map<number, (outcome: Outcome) => void>
  unsubscribe: () => void
}

type Outcome =
  | { kind: 'answer'; message: Extract<HiddenPagePortMessage, { kind: 'answer' }> }
  | { kind: 'crashed' }
  | { kind: 'stopped' }

export function createHiddenPageHost(deps: HiddenPageHostDeps): HiddenPageHost {
  const setTimer = deps.setTimer ?? defaultSetTimer
  const measure = deps.measure ?? defaultMeasure
  const log = deps.log ?? (() => {})
  let page: Page | null = null
  let nextId = 1
  /** Bumped by every `stop`: a call that was starting a page before it does not start another. */
  let stops = 0

  function teardown(going: Page, outcome: Outcome): void {
    if (page === going) page = null
    going.unsubscribe()
    const waiting = [...going.waiting.values()]
    going.waiting.clear()
    try {
      going.transport.stop()
    } catch (error) {
      log('A hidden page did not stop cleanly', { error: error instanceof Error ? error.message : String(error) })
    }
    for (const settle of waiting) settle(outcome)
  }

  function startPage(document: HiddenPageDocument): Page {
    const transport = deps.transport()
    const waiting = new Map<number, (outcome: Outcome) => void>()
    const stopMessages = transport.onMessage((message) => {
      if (message.kind === 'answer') waiting.get(message.id)?.({ kind: 'answer', message })
      else if (message.kind === 'log') deps.onLog?.(message.level, message.message)
    })
    const stopCrashes = transport.onCrashed((reason) => {
      log('A hidden page went away', { page: deps.pageId, reason })
      if (page && page.transport === transport) teardown(page, { kind: 'crashed' })
    })
    const started: Page = {
      hash: document.hash,
      transport,
      ready: transport.start(document),
      waiting,
      unsubscribe: () => {
        stopMessages()
        stopCrashes()
      },
    }
    // A start that fails takes its window with it: the next call starts afresh.
    started.ready.catch(() => {
      if (page === started) teardown(started, { kind: 'crashed' })
    })
    return started
  }

  /** The page for `document`, started when it is not running, or running another document. */
  function pageFor(document: HiddenPageDocument): Page {
    if (page && page.hash !== document.hash) {
      log('A hidden page’s document changed; the page starts again', { page: deps.pageId })
      teardown(page, { kind: 'crashed' })
    }
    page ??= startPage(document)
    return page
  }

  type Attempt = { answer: HiddenPageShellAnswer } | { retry: true; why: string }

  async function attempt(call: HiddenPageCall): Promise<Attempt> {
    const generation = stops
    const stoppedMeanwhile: Attempt = {
      answer: { ok: false, code: 'unavailable', message: words.stopped(deps.pageId) },
    }
    const target = pageFor(call.document)
    try {
      await target.ready
    } catch (error) {
      if (stops !== generation) return stoppedMeanwhile
      const why = error instanceof Error ? error.message : String(error)
      if (error instanceof HiddenPageStartError && error.kind === 'failed')
        return { answer: { ok: false, code: 'unavailable', message: words.didNotStart(deps.pageId, why) } }
      return { retry: true, why: words.didNotStart(deps.pageId, why) }
    }
    if (stops !== generation) return stoppedMeanwhile
    // It may have gone between its start and now.
    if (page !== target) return { retry: true, why: words.stoppedWorking(deps.pageId) }
    const id = nextId++
    const outcome = await new Promise<Outcome | 'timeout'>((settle) => {
      const timer = setTimer(() => {
        target.waiting.delete(id)
        settle('timeout')
      }, call.timeoutMs)
      target.waiting.set(id, (outcome) => {
        target.waiting.delete(id)
        timer.cancel()
        settle(outcome)
      })
      try {
        target.transport.post({ kind: 'call', id, method: call.method, params: call.params })
      } catch (error) {
        log('A hidden page call could not be posted', {
          page: deps.pageId,
          error: error instanceof Error ? error.message : String(error),
        })
        target.waiting.get(id)?.({ kind: 'crashed' })
      }
    })
    if (outcome === 'timeout')
      return {
        answer: {
          ok: false,
          code: 'timeout',
          message: words.didNotAnswer(deps.pageId, call.method, Math.round(call.timeoutMs / 1000)),
        },
      }
    if (outcome.kind === 'stopped' || stops !== generation) return stoppedMeanwhile
    if (outcome.kind === 'crashed') return { retry: true, why: words.stoppedWorking(deps.pageId) }
    const { message } = outcome
    if (!message.ok) return { answer: { ok: false, code: message.code, message: message.message } }
    let bytes: number
    try {
      bytes = measure(message.value)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      return { answer: { ok: false, code: 'failed', message: words.answerNotCloned(call.method, why) } }
    }
    if (bytes > HIDDEN_PAGE_MAX_BYTES)
      return {
        answer: {
          ok: false,
          code: 'too_large',
          message: words.answerTooLarge(call.method, HIDDEN_PAGE_MAX_BYTES / (1024 * 1024)),
        },
      }
    return { answer: { ok: true, value: message.value } }
  }

  return {
    async call(call) {
      // A page that crashed, or never started, gets exactly one more chance:
      // the common cause is a window that died between calls, and asking a
      // third time for a page that cannot run turns every call into a long wait.
      let why = ''
      for (let attemptNumber = 0; attemptNumber < 2; attemptNumber += 1) {
        const result = await attempt(call)
        if ('answer' in result) return result.answer
        why = result.why
        if (attemptNumber === 0) log('A hidden page went away; it starts again for one more try', { page: deps.pageId })
      }
      return { ok: false, code: 'unavailable', message: why }
    },
    stop() {
      stops += 1
      if (page) teardown(page, { kind: 'stopped' })
    },
    running: () => page !== null,
  }
}
