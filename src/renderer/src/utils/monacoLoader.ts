import type * as Monaco from 'monaco-editor'

// Monaco is the largest thing the renderer bundles, and the first paint needs
// none of it. So it is fetched after the window has painted (`main.tsx` calls
// `loadMonacoAfterFirstPaint`), nothing at boot waits on it, and only an editor
// that mounts waits for it (`components/editor/MonacoEditor.tsx`). The module
// that it loads, `monacoRuntime.ts`, is the one that configures it.

export type MonacoLoadState = 'idle' | 'loading' | 'ready' | 'failed'

type MonacoRuntimeModule = { monacoReady: Promise<typeof Monaco> }

export type MonacoLoader = {
  /** Starts the import the first time, and hands every caller the same instance. */
  load(): Promise<typeof Monaco>
  state(): MonacoLoadState
  subscribe(listener: () => void): () => void
}

/**
 * A loader around one import of the runtime. A failed import is reported and
 * forgotten, so the next call starts a fresh one.
 */
export function createMonacoLoader(
  importRuntime: () => Promise<MonacoRuntimeModule>,
  report: (error: unknown) => void,
): MonacoLoader {
  let state: MonacoLoadState = 'idle'
  let pending: Promise<typeof Monaco> | null = null
  const listeners = new Set<() => void>()
  const settle = (next: MonacoLoadState): void => {
    state = next
    for (const listener of [...listeners]) listener()
  }
  return {
    load() {
      if (pending) return pending
      settle('loading')
      pending = importRuntime()
        .then((runtime) => runtime.monacoReady)
        .then(
          (monaco) => {
            settle('ready')
            return monaco
          },
          (error: unknown) => {
            pending = null
            settle('failed')
            report(error)
            throw error
          },
        )
      return pending
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const monacoLoader = createMonacoLoader(
  () => import('./monacoRuntime'),
  (error) => console.error('[Monaco] the editor runtime did not load', error),
)

/** Monaco for a caller that needs the instance itself. */
export function loadMonaco(): Promise<typeof Monaco> {
  return monacoLoader.load()
}

let servedHere = false

/**
 * Whether this window serves the app's own Monaco. The app's windows do, and an
 * embedded conversation does not: without it the editor wrapper would fetch
 * Monaco from a public CDN, so a surface there shows its plain fallback instead.
 */
export function monacoServedHere(): boolean {
  return servedHere
}

/**
 * Marks this window as one that serves Monaco, and starts the import once the
 * window has painted: two frames, so the first one is on screen, then a task of
 * its own, so the import never runs inside a frame. An editor that mounts first
 * starts the import itself and nothing is fetched twice.
 */
export function loadMonacoAfterFirstPaint(): void {
  servedHere = true
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      setTimeout(() => {
        // A failure is already reported by the loader, and the next editor retries.
        loadMonaco().catch(() => undefined)
      }, 0),
    ),
  )
}
