import type { DiagnosticLogInput } from '../shared/electron-api'
import { writeDiagnosticLog } from './diagnostics-service'

// A window whose renderer dies shows a blank ground until its page is loaded
// again, while the main process and every agent carry on behind it. Chromium
// can kill a renderer on its own (a failed internal check while laying out a
// page is one way), so the window reloads its page instead of waiting for the
// person to restart the app. A renderer that dies again soon after a reload is
// left as it is: reloading it once more would only crash it once more.
export const RENDERER_RELOAD_COOLDOWN_MS = 15_000

type RendererGoneDetails = { reason: string; exitCode: number }

export type RendererGoneContents = {
  on(event: 'render-process-gone', listener: (event: unknown, details: RendererGoneDetails) => void): unknown
}

export function reloadWhenRendererGone(
  contents: RendererGoneContents,
  options: {
    /** Which window this is, for the diagnostics entry. */
    window: string
    /** Loads the window's page again. It is not called after a clean exit, or within the cool-down. */
    reload: () => void
    now?: () => number
    log?: (input: DiagnosticLogInput) => Promise<unknown>
  },
): void {
  const now = options.now ?? Date.now
  const log = options.log ?? writeDiagnosticLog
  let lastReloadAt: number | null = null
  contents.on('render-process-gone', (_event, details) => {
    const clean = details.reason === 'clean-exit'
    const at = now()
    const tooSoon = lastReloadAt !== null && at - lastReloadAt < RENDERER_RELOAD_COOLDOWN_MS
    const reloads = !clean && !tooSoon
    // not-copy: it is read only in the diagnostics log, which no window shows.
    const outcome = clean
      ? 'It exited cleanly, so the page was not reloaded.'
      : tooSoon
        ? `It went away again within ${RENDERER_RELOAD_COOLDOWN_MS / 1000} s of the last reload, so the page was left as it is.`
        : 'The page was reloaded.'
    void log({
      level: clean ? 'info' : 'error',
      source: 'workspace',
      title: 'Window renderer went away',
      message: `The ${options.window} window's renderer went away (${details.reason}, exit code ${details.exitCode}). ${outcome}`,
      details: JSON.stringify({ window: options.window, reason: details.reason, exitCode: details.exitCode, reloads }),
    }).catch(() => undefined)
    if (!reloads) return
    lastReloadAt = at
    // After the other listeners for this event, which treat the page as gone,
    // have run.
    setImmediate(options.reload)
  })
}
