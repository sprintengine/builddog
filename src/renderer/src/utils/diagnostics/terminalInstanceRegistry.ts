import type { Terminal } from '@xterm/xterm'

// Registry of live xterm Terminal instances, keyed by session id. The two panels
// (TerminalView/PlainTerminalPanel) register on create and unregister on dispose
// so the diagnostics panel can read aggregate scrollback (line counts) — the
// memory behind "23 terminals × 25k scrollback" — which is otherwise invisible.

// xterm BufferLine packs 3 Uint32 per cell (content + fg + bg). Used only for a
// labelled rough estimate, never presented as exact.
export const ESTIMATED_BYTES_PER_CELL = 12

export type ScrollbackEntry = {
  lines: number
  cols: number
}

export type ScrollbackFootprint = {
  instanceCount: number
  totalLines: number
  estimatedBytes: number
}

const instances = new Map<string, Terminal>()

export function registerTerminalInstance(sessionId: string, term: Terminal): void {
  instances.set(sessionId, term)
}

/** Whether a pane with a live xterm is mounted for this session in this window. */
export function hasTerminalInstance(sessionId: string): boolean {
  return instances.has(sessionId)
}

// The most rows of text that something opening over a terminal steps below. A
// fuller screen has no clear ground near its top, and a card that far from
// what opened it would no longer read as its own.
const FIRST_LINES = 8

/**
 * Where a card that opens at `left` over the top of this session's terminal
 * can start without covering its first lines: the foot of the last line with
 * text, or null when no line reaches the card or the screen is fuller than
 * that. In window pixels.
 */
export function clearOfFirstLines(sessionId: string, left: number): number | null {
  const term = instances.get(sessionId)
  const screen = term?.element?.querySelector('.xterm-screen')?.getBoundingClientRect()
  if (!term || !screen || screen.height <= 0) return null
  const buffer = term.buffer.active
  let last = -1
  let reaches = false
  for (let row = 0; row < term.rows; row += 1) {
    const columns = buffer.getLine(buffer.viewportY + row)?.translateToString(true).length ?? 0
    if (columns === 0) continue
    last = row
    if (screen.left + (columns * screen.width) / term.cols > left) reaches = true
  }
  if (!reaches || last >= FIRST_LINES) return null
  return screen.top + ((last + 1) * screen.height) / term.rows
}

export function unregisterTerminalInstance(sessionId: string): void {
  instances.delete(sessionId)
}

// Pure: turns per-terminal line/col readings into totals + a rough memory
// estimate. Separated from the live registry read so it is unit-testable.
export function computeScrollbackFootprint(entries: readonly ScrollbackEntry[]): ScrollbackFootprint {
  let totalLines = 0
  let estimatedBytes = 0
  for (const entry of entries) {
    totalLines += entry.lines
    estimatedBytes += entry.lines * entry.cols * ESTIMATED_BYTES_PER_CELL
  }
  return { instanceCount: entries.length, totalLines, estimatedBytes }
}

// Browser-only: reads each live terminal's active buffer length. Guards every
// access so a partially-initialized terminal can't throw.
export function collectScrollbackFootprint(): ScrollbackFootprint {
  const entries: ScrollbackEntry[] = []
  for (const term of instances.values()) {
    let lines = 0
    let cols = 0
    try {
      lines = term.buffer?.active?.length ?? 0
      cols = term.cols ?? 0
    } catch {
      // Skip a terminal whose buffer isn't readable yet.
      continue
    }
    entries.push({ lines, cols })
  }
  return computeScrollbackFootprint(entries)
}
