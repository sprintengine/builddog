// What the two children of `builddog-extension check` (check-worker.ts and
// check-panel.ts) share: how each hears the console, finds a worker's
// `activate`, and answers.

import { format } from 'node:util'

/** The most lines, and the most characters of one, that an answer holds of what the extension printed. */
const MAX_LOG_LINES = 200
const MAX_LOG_CHARS = 2000

/** Collect what the extension prints, as Node words it: stdout holds the answer alone. */
export function collectConsole(): string[] {
  const logs: string[] = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const)
    console[level] = (...args: unknown[]) => {
      if (logs.length < MAX_LOG_LINES) logs.push(format(...args).slice(0, MAX_LOG_CHARS))
    }
  return logs
}

/** A loaded worker's `activate`: a named export, or its default. */
export function activateOf(entry: Record<string, unknown>, main: string): (host: unknown) => unknown {
  const activate = [
    entry.activate,
    entry.default,
    (entry.default as { activate?: unknown } | undefined)?.activate,
  ].find((each) => typeof each === 'function')
  if (!activate) throw new Error(`${main} must export activate(studio), as a named export or its default.`)
  return activate as (host: unknown) => unknown
}

/** Print the answer as one JSON line, and end. */
export function finish(answer: Record<string, unknown>): void {
  // Exit once the line is written: a pipe takes stdout asynchronously, and
  // exiting at once would cut an answer longer than the pipe's buffer.
  process.stdout.write(`${JSON.stringify(answer)}\n`, () => process.exit(0))
}
