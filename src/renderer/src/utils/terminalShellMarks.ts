import type { IMarker } from '@xterm/xterm'

/**
 * OSC 133 — the shell telling the terminal where its prompt begins.
 *
 * `ESC ] 133 ; A ST` prompt start, `;B` prompt end, `;C` pre-execution,
 * `;D` or `;D;<status>` command finished. Our own shell integration emits all
 * four (`terminal-launch.ts`), for `shell` panes only; prompt starts are the
 * ones read here.
 *
 * **This is not a status source for agents, and must never become one.** Agent
 * phase comes from `agent-state.ts` over the state socket — decision of record
 * 2026-08-31, hooks only — and the marks here are armed for a plain shell
 * alone. What they buy is shell ergonomics: prompts you can jump between.
 * Nothing in this module writes to a store, and nothing outside a `shell` pane
 * reads it.
 *
 * Like every other OSC payload, this one is attacker-controlled: any program
 * with a pane can print it, which in this app includes every agent CLI and
 * every file one of them `cat`s. So an unrecognised mark is ignored, and the
 * tracker below never allocates without bound no matter what it is fed.
 */

/**
 * Whether a payload marks the start of a prompt.
 *
 * The payload is what xterm hands an OSC 133 handler: everything after
 * `133;`. Emitters in the wild append `key=value` parameters (`A;aid=7`), so
 * extra fields are ignored, but the first field has to be exactly `A`.
 */
function isPromptStart(data: string): boolean {
  return data.split(';', 1)[0] === 'A'
}

/**
 * The slice of xterm this module touches.
 *
 * Narrow on purpose: a tracker that could reach the whole terminal would be
 * one edit away from writing to it, and nothing here should ever write. The
 * `IMarker | undefined` return is xterm's real behaviour rather than its
 * typing — `registerMarker` returns undefined on the alternate buffer and for
 * a disposed terminal — so the guard is forced by the type.
 */
export type TerminalShellMarkTerminal = {
  registerMarker: (cursorYOffset?: number) => IMarker | undefined
  readonly buffer: { readonly active: { readonly type: 'normal' | 'alternate' } }
}

/**
 * How many prompts are remembered.
 *
 * A bound rather than a tuning knob: the marks are printable by anything in the
 * pane, so a stream of `133;A` is a memory-growth primitive unless the oldest
 * entries fall off. 512 is comfortably more prompts than a scrollback of
 * `TERMINAL_RECENT_SCROLLBACK_LINES` can hold anyway, so nothing a real shell
 * produces is ever evicted early.
 */
const MAX_TRACKED_PROMPTS = 512

export type TerminalShellMarkTracker = {
  /**
   * The OSC 133 handler, for the factory's `oscHandlers` slot. Always returns
   * true: nothing else in the app wants OSC 133, and reporting it unhandled
   * would only put the sequence back on xterm's floor.
   */
  handleOsc133: (data: string) => boolean
  /** The nearest prompt above `fromLine`, or null when there is none. */
  previousPromptLine: (fromLine: number) => number | null
  /** The nearest prompt below `fromLine`, or null when there is none. */
  nextPromptLine: (fromLine: number) => number | null
  dispose: () => void
}

export function createTerminalShellMarkTracker(terminal: TerminalShellMarkTerminal): TerminalShellMarkTracker {
  const prompts: IMarker[] = []

  const livePromptLines = (): number[] =>
    prompts
      .map((prompt) => prompt.line)
      // A marker whose line scrolled out of the buffer reports -1 forever
      // after; it stays in the list until it is evicted, but it names no line
      // anyone can scroll to.
      .filter((line) => line >= 0)
      .sort((a, b) => a - b)

  return {
    handleOsc133: (data) => {
      // The alternate buffer is a full-screen application's canvas — vim, less,
      // a TUI — not a prompt, and a marker registered against it points at a
      // line that vanishes when the app exits. Our shell never emits there;
      // anything that does is not describing a shell.
      if (!isPromptStart(data) || terminal.buffer.active.type === 'alternate') return true
      const prompt = terminal.registerMarker()
      if (prompt) prompts.push(prompt)
      while (prompts.length > MAX_TRACKED_PROMPTS) prompts.shift()?.dispose()
      return true
    },
    previousPromptLine: (fromLine) => livePromptLines().findLast((line) => line < fromLine) ?? null,
    nextPromptLine: (fromLine) => livePromptLines().find((line) => line > fromLine) ?? null,
    dispose: () => {
      for (const prompt of prompts) prompt.dispose()
      prompts.length = 0
    },
  }
}

/**
 * The line a prompt jump should search from.
 *
 * Normally the top of the viewport, because navigating prompts is navigating
 * what you are LOOKING at. The exception is the bottom page: `scrollToLine`
 * clamps at `baseY`, so a jump to a prompt inside the last screenful leaves the
 * viewport short of its target and searching from the viewport again would find
 * the same prompt for ever — press Next twice and nothing moves. Remembering
 * where the last jump was AIMED fixes that, and the visibility test is what
 * stops a stale aim surviving a scroll the user did themselves: once the target
 * is off screen, the viewport is the honest answer again.
 */
export function terminalPromptSearchAnchor({
  viewportY,
  rows,
  lastJumpLine,
}: {
  viewportY: number
  rows: number
  lastJumpLine: number | null
}): number {
  if (lastJumpLine === null) return viewportY
  const visible = lastJumpLine >= viewportY && lastJumpLine < viewportY + Math.max(rows, 1)
  return visible ? Math.max(lastJumpLine, viewportY) : viewportY
}
