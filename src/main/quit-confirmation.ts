/**
 * "Quit BuildDog? 3 agents are still working." — the question a
 * person's own quit is asked while agent turns are running, or while this
 * computer's schedules and pull request watches would stop with it (owner
 * ruling: stopping them is never silent, so the question names them), and the
 * rules for which quits are never asked. Unsaved edits in the code editor are
 * asked about too, by name, and with the setting off as well: it is about
 * agents, and an edit that is lost does not come back.
 *
 * Only a quit the person started is asked about: Cmd+Q, the app menu's or
 * the tray's Quit, and closing the last window where that ends the process.
 * Everything the app or the OS starts goes straight through, marked with
 * `quitWithoutAsking()` before it quits: "Restart to update", a relaunch, a
 * logout or power-off. A question the OS's shutdown arrives under is taken
 * down and answered as Quit, so it can never hold up a logout.
 *
 * Electron is injected (the dialog, the count, the setting), so the rules run
 * headless under test; the dialog itself is `quit-confirmation-electron.ts`.
 */
import type { AgentPhase, TerminalSessionSnapshot } from '../shared/ipc/terminal'
import { copy } from '../shared/copy'
import { STUDIO_PRODUCT_NAME } from '../shared/product-identity'

export type QuitConfirmationAnswer = { quit: boolean; dontAskAgain: boolean }

/**
 * What a quit would stop: agent turns under way, and by name the schedules
 * and pull request watches this computer's servers run (its own and its WSL
 * distributions').
 */
export type QuitStopping = {
  agents: number
  /**
   * How many of those agents are chats, whose turns the app sends on when it
   * next opens (usage-limits/resume.ts). Absent, all of them stop.
   */
  chats?: number
  schedules: readonly string[]
  watches: readonly string[]
  /** The names of files with edits that were never saved. */
  unsaved?: readonly string[]
}

/** Whether a quit stops work, which is what the setting is about. */
export const stopsWork = (stopping: QuitStopping): boolean =>
  stopping.agents > 0 || stopping.schedules.length > 0 || stopping.watches.length > 0

export type QuitConfirmationDeps = {
  /** The Settings switch, read at quit time: it can change mid-session. */
  isEnabled(): boolean
  /** "Don't ask again" was ticked on a Quit. */
  stopAsking(): void
  /** What a quit would stop now. Asked only when the switch is on. */
  whatQuitStops(): Promise<QuitStopping>
  /** The files with edits that were never saved, in any window. */
  unsavedFiles?(): readonly string[]
  /** Show the question. `signal` aborting takes it down unanswered. */
  ask(input: { stopping: QuitStopping; signal: AbortSignal }): Promise<QuitConfirmationAnswer>
  /** Test seam for the unasked window's timer; `setTimeout` otherwise. */
  setTimer?: (run: () => void, ms: number) => { unref?(): unknown }
  clearTimer?: (timer: { unref?(): unknown }) => void
}

/**
 * How long a quit nobody is asked about stays unasked when the process
 * outlives it. A logout the OS or another app cancels (Windows'
 * `query-session-end` with no `session-end` after it, a macOS logout another
 * app refused) leaves the app running, and the person's next Cmd+Q is theirs
 * again. Long enough for the windows the OS closes after it to be closed.
 */
export const QUIT_UNASKED_WINDOW_MS = 15_000

/**
 * - `quit`: go ahead.
 * - `stay`: the person pressed Cancel.
 * - `pending`: the question is already up for an earlier quit, whose answer
 *   decides; this one does nothing (Cmd+Q pressed twice is one question).
 */
export type QuitDecision = 'quit' | 'stay' | 'pending'

export type QuitConfirmation = ReturnType<typeof createQuitConfirmation>

export function createQuitConfirmation(deps: QuitConfirmationDeps) {
  // Set by a Quit the person answered: the `before-quit` that follows
  // closing the last window is the same quit, not a second one to ask about.
  // That quit exits, so it never needs to be unset.
  let answered = false
  // Set by a quit nobody should be asked about, for `QUIT_UNASKED_WINDOW_MS`.
  let unasked = false
  let unaskedTimer: { unref?(): unknown } | null = null
  const setTimer = deps.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms))
  const clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer as NodeJS.Timeout))
  const settled = () => answered || unasked
  let inFlight: Promise<QuitDecision> | null = null
  let question: AbortController | null = null

  async function decide(): Promise<'quit' | 'stay'> {
    if (settled()) return 'quit'
    let stopping: QuitStopping = { agents: 0, schedules: [], watches: [] }
    if (deps.isEnabled()) {
      try {
        stopping = await deps.whatQuitStops()
      } catch {
        // A count that cannot be had must not keep the person in the app.
      }
    }
    const unsaved = deps.unsavedFiles?.() ?? []
    if (settled() || (!stopsWork(stopping) && unsaved.length === 0)) return 'quit'
    if (unsaved.length > 0) stopping = { ...stopping, unsaved }
    question = new AbortController()
    let answer: QuitConfirmationAnswer
    try {
      answer = await deps.ask({ stopping, signal: question.signal })
    } catch {
      // No dialog could be shown: quit as the app did before it asked.
      return 'quit'
    } finally {
      question = null
    }
    // The OS's shutdown took the question down: it answered for the person.
    if (settled()) return 'quit'
    if (!answer.quit) return 'stay'
    answered = true
    if (answer.dontAskAgain) deps.stopAsking()
    return 'quit'
  }

  return {
    /** Whether this quit may go ahead; see `QuitDecision`. Never rejects. */
    confirm(): Promise<QuitDecision> {
      if (inFlight) return Promise.resolve('pending')
      const run = decide()
        .catch(() => 'quit' as const)
        .then((decision) => {
          inFlight = null
          return decision
        })
      inFlight = run
      return run
    },
    /**
     * The quit that follows is the app's or the OS's, not the person's: never
     * ask, and take down a question already up (answered as Quit). Should the
     * process still be here `QUIT_UNASKED_WINDOW_MS` later, the quit did not
     * happen, and asking comes back on.
     */
    quitWithoutAsking(): void {
      unasked = true
      question?.abort()
      if (unaskedTimer) clearTimer(unaskedTimer)
      unaskedTimer = setTimer(() => {
        unaskedTimer = null
        unasked = false
      }, QUIT_UNASKED_WINDOW_MS)
      // A pending reset must not keep a quitting process alive.
      unaskedTimer.unref?.()
    },
  }
}

/**
 * The signals a POSIX system ends a process with: `kill`/`pkill` and a
 * systemd stop (SIGTERM), Ctrl+C in the terminal that started the app
 * (SIGINT), and the terminal or session going away (SIGHUP). Electron turns
 * each into an ordinary quit, which would put the question up with nobody
 * to answer it and leave the shutdown to the kill that follows.
 */
export const QUIT_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const

/**
 * How long after the first signal another is the same quit. A logout sends
 * SIGHUP and SIGTERM together; a second Ctrl+C seconds later, or a second
 * `kill`, is someone saying the shutdown has taken too long.
 */
export const QUIT_SIGNAL_SAME_QUIT_MS = 2_000

/**
 * Wire the quits the OS starts to `quitWithoutAsking()`, so none is asked
 * about and a question already up comes down:
 * - Windows' logout, restart or power-off, said on every window
 *   (`query-session-end` first, then `session-end`);
 * - macOS and Linux's, through `powerMonitor`'s `shutdown` once the app is
 *   ready;
 * - a process signal, except on Windows, which has none to send. A signal is
 *   also the quit itself: `quit()` runs the app's one ordered shutdown, as a
 *   confirmed Cmd+Q does. The signals within `QUIT_SIGNAL_SAME_QUIT_MS` of
 *   the first (a logout sends SIGHUP and SIGTERM together) join the shutdown
 *   under way; one after that exits at once, so a shutdown that hangs can
 *   still be stopped the way it was started.
 *
 * Electron is injected so this runs headless under test.
 */
export function registerUnaskedQuits(input: {
  platform: NodeJS.Platform
  quitConfirmation: Pick<QuitConfirmation, 'quitWithoutAsking'> | undefined
  quit(): void
  /** Leave now, without the ordered shutdown: `app.exit(1)`. */
  exit(): void
  /** Test seam for the clock; `Date.now` otherwise. */
  now?: () => number
  onWindowCreated(
    listener: (win: { on(event: 'query-session-end' | 'session-end', run: () => void): unknown }) => void,
  ): void
  onSystemShutdown(listener: () => void): void
  onSignal(signal: (typeof QUIT_SIGNALS)[number], listener: () => void): void
}): void {
  const quitWithoutAsking = () => input.quitConfirmation?.quitWithoutAsking()
  input.onWindowCreated((win) => {
    win.on('query-session-end', quitWithoutAsking)
    win.on('session-end', quitWithoutAsking)
  })
  input.onSystemShutdown(quitWithoutAsking)
  if (input.platform === 'win32') return
  const now = input.now ?? Date.now
  let firstSignalAt: number | null = null
  const quitFromSignal = () => {
    if (firstSignalAt === null) {
      firstSignalAt = now()
      quitWithoutAsking()
      input.quit()
      return
    }
    if (now() - firstSignalAt > QUIT_SIGNAL_SAME_QUIT_MS) input.exit()
  }
  for (const signal of QUIT_SIGNALS) input.onSignal(signal, quitFromSignal)
}

// A terminal agent's phases in which a turn is under way. `stalled` is the
// watchdog's word for a turn that has gone quiet, which is still a turn.
const TERMINAL_TURN_PHASES = new Set<AgentPhase>(['starting', 'thinking', 'tool_use', 'awaiting_input', 'stalled'])

/**
 * Terminal agents with a turn under way: a live, unsuspended agent process
 * whose hooks put it mid-turn or waiting on the person. A CLI without hooks
 * reports no phase, and its `activity` is the only word on it.
 */
export function countWorkingTerminalAgents(
  sessions: ReadonlyArray<
    Pick<TerminalSessionSnapshot, 'kind' | 'processAlive' | 'suspended' | 'agentState' | 'activity'>
  >,
): number {
  return sessions.filter((session) => {
    if (session.kind !== 'agent' || !session.processAlive || session.suspended) return false
    if (session.agentState) return TERMINAL_TURN_PHASES.has(session.agentState.phase)
    return session.activity.kind === 'working'
  }).length
}

/** How many names a list in the question spells out before "and N more". */
const NAMED = 3

function named(kind: (count: number, list: string) => string, names: readonly string[]): string {
  const shown = names.slice(0, NAMED).map((name) => `“${name}”`)
  return kind(names.length, copy.main.quitConfirmation.namedList(shown, names.length - shown.length))
}

/** What losing these files' unsaved edits would mean, naming the first few. */
export function unsavedFilesDetail(files: readonly string[]): string {
  return named(copy.main.unsavedFiles.willBeLost, files)
}

/** The question's words. Something is lost or stops: at least one file, agent, schedule or watch. */
export function quitConfirmationDetail(stopping: QuitStopping): string {
  const lines: string[] = []
  if (stopping.unsaved?.length) lines.push(unsavedFilesDetail(stopping.unsaved))
  const chats = Math.min(stopping.chats ?? 0, stopping.agents)
  const terminals = stopping.agents - chats
  if (terminals > 0) lines.push(copy.server.quitConfirmation.agentsStop(terminals, chats > 0))
  if (chats > 0) lines.push(copy.server.quitConfirmation.chatsCarryOn(chats))
  const background = [
    ...(stopping.schedules.length > 0 ? [named(copy.main.quitConfirmation.theSchedule, stopping.schedules)] : []),
    ...(stopping.watches.length > 0 ? [named(copy.main.quitConfirmation.theWatchOn, stopping.watches)] : []),
  ]
  if (background.length > 0) lines.push(copy.main.quitConfirmation.quittingAlsoStops(background, STUDIO_PRODUCT_NAME))
  return lines.join('\n\n')
}
