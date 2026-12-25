// A hidden page under test: its entry mounted with the `studio` that BuildDog
// hands a hidden page, and its methods called as the worker calls them, by
// the host's rules. Params and answers are cloned on the way through, and
// held to HIDDEN_PAGE_MAX_BYTES; a method the page does not serve, a handler
// that throws and an answer that is too late reject with the codes that the
// worker would hear.
//
// It runs the page's handlers in the test's own runtime, so what they need of
// a browser (a canvas, text measurement, layout) has to be there: run the
// test in a DOM environment, or give the handlers what they need.
//
// Hand the page to `createFakeMainHost({ hiddenPages: { [id]: page } })`, and
// the worker's `studio.hiddenPage(id).call(...)` reaches it.

import { serialize } from 'node:v8'

import {
  HIDDEN_PAGE_CALL_TIMEOUT_MS,
  HIDDEN_PAGE_MAX_BYTES,
  hiddenPageError,
  hiddenPageMethodProblem,
  hiddenPageTimeoutProblem,
  type HiddenPageCallOptions,
  type HiddenPageEntry,
  type HiddenPageHandler,
  type HiddenPageHandlers,
  type HiddenPageStudio,
} from './hidden-pages.js'
import { errorMessage } from './values.js'

export type MountHiddenPageOptions = {
  /** The page's id in extension.json. */
  id: string
  /** What `mount` draws into. Default: a new `<div>` when the test has a DOM, else an empty object. */
  root?: HTMLElement
}

/** A hidden page that a test mounted. */
export type HiddenPageUnderTest = {
  readonly id: string
  /** Call a method that the page serves, as the worker does, by the host's rules. */
  call<Result = unknown>(method: string, params?: unknown, options?: HiddenPageCallOptions): Promise<Result>
  /** The methods that the page serves now. */
  served(): string[]
  /** Run the cleanup that `mount` returned, if it returned one. */
  unmount(): Promise<void>
}

/** The size of `value` as it would cross to or from the page, or null when it cannot be cloned. */
function clonedBytes(value: unknown): number | null {
  try {
    return serialize(value).byteLength
  } catch {
    return null
  }
}

/** Mount a hidden page's entry (the module, or what it exports) and answer for it. */
export async function mountHiddenPage(
  entry: HiddenPageEntry | { mount: (root: never, studio: never) => unknown },
  options: MountHiddenPageOptions,
): Promise<HiddenPageUnderTest> {
  if (!entry || typeof entry.mount !== 'function')
    throw new Error('A hidden page’s entry must export mount(root, studio).')
  const handlers = new Map<string, HiddenPageHandler>()
  const studio: HiddenPageStudio = Object.freeze({
    api: Object.freeze({ version: 1 as const }),
    page: Object.freeze({ id: options.id }),
    serve(served: HiddenPageHandlers) {
      if (served === null || typeof served !== 'object' || Array.isArray(served))
        throw new TypeError('studio.serve takes an object of method names to functions.')
      const added = Object.entries(served)
      for (const [name, handler] of added) {
        const problem = hiddenPageMethodProblem(name)
        if (problem) throw new TypeError(problem)
        if (typeof handler !== 'function') throw new TypeError(`studio.serve: "${name}" is not a function.`)
      }
      for (const [name, handler] of added) handlers.set(name, handler)
      return Object.freeze({
        dispose() {
          for (const [name, handler] of added) if (handlers.get(name) === handler) handlers.delete(name)
        },
      })
    },
  })
  const root =
    options.root ?? ((typeof document === 'undefined' ? {} : document.createElement('div')) as unknown as HTMLElement)
  const cleanup = await (entry.mount as HiddenPageEntry['mount'])(root, studio)

  return {
    id: options.id,
    served: () => [...handlers.keys()],
    async unmount() {
      if (typeof cleanup === 'function') await (cleanup as () => unknown)()
    },
    async call<Result>(method: string, params?: unknown, callOptions: HiddenPageCallOptions = {}): Promise<Result> {
      const methodProblem = hiddenPageMethodProblem(method)
      if (methodProblem) throw hiddenPageError('invalid_params', methodProblem)
      const timeoutProblem = hiddenPageTimeoutProblem(callOptions.timeoutMs)
      if (timeoutProblem) throw hiddenPageError('invalid_params', timeoutProblem)
      const sent = clonedBytes(params)
      if (sent === null)
        throw hiddenPageError('invalid_params', `The params of "${method}" cannot be cloned to the hidden page.`)
      if (sent > HIDDEN_PAGE_MAX_BYTES)
        throw hiddenPageError('too_large', `The params of "${method}" are larger than ${HIDDEN_PAGE_MAX_BYTES} bytes.`)
      const handler = handlers.get(method)
      if (!handler)
        throw hiddenPageError('unknown_method', `The hidden page "${options.id}" serves no method "${method}".`)
      const timeoutMs = callOptions.timeoutMs ?? HIDDEN_PAGE_CALL_TIMEOUT_MS
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(hiddenPageError('timeout', `The hidden page "${options.id}" did not answer "${method}" in time.`)),
          timeoutMs,
        )
      })
      let answer: unknown
      try {
        answer = await Promise.race([
          Promise.resolve()
            .then(() => handler(structuredClone(params)))
            .catch((error: unknown) => {
              throw hiddenPageError('failed', errorMessage(error))
            }),
          late,
        ])
      } finally {
        clearTimeout(timer)
      }
      const back = clonedBytes(answer)
      if (back === null)
        throw hiddenPageError('failed', `The answer to "${method}" cannot be cloned back to the worker.`)
      if (back > HIDDEN_PAGE_MAX_BYTES)
        throw hiddenPageError('too_large', `The answer to "${method}" is larger than ${HIDDEN_PAGE_MAX_BYTES} bytes.`)
      return structuredClone(answer) as Result
    },
  }
}
