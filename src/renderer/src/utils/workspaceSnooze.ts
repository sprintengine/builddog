import { formatDay, formatTimeOfDay } from './clockFormat'
import { snoozeWakeTimes, type SnoozePresetId } from '../../../shared/later-times'
import { copy } from '../../../shared/copy'

// Snooze: "not now, ask me again at <time>" (owner ruling, 2026-09-10).
//
// A snoozed chat STOPS RUNNING and comes back on a clock. Its terminals are
// suspended, so it sits exactly as the app's other non-live chats do — no agent
// process, just a row — and when the wake time passes the row simply returns to
// the sidebar. Nothing is relaunched: the person's first keystroke resumes the
// agent under its own session id with `--resume`, the same way returning to a
// paused chat has always worked (owner ruling, 2026-09-10).
//
// Snooze first shipped visibility-only, on the rule that a snooze never touches
// the agent. That rule does not survive here: visibility-only suits a snooze
// whose session lives on a SERVER, where hiding costs nothing, while ours holds
// a live local process — so "hidden" meant a chat you had told to go away was
// the most expensive row in the tree. The suspend lives in
// `components/workspace/workspaceTerminalTermination.ts`; this module still
// only decides WHEN a row is asleep.
//
// Suspend, not kill, is the whole distinction from Settle — which says the work
// is DONE and drops the ptys outright (owner ruling 2026-09-07). A snoozed chat
// is coming back on a known clock, so its session is kept resumable.
//
// TIMER WAKES ARE DERIVED, NOT SCHEDULED. There is no timer, no sweep entry and
// no wake event: a row is snoozed while `snoozedUntil` is in the future, and
// stops being snoozed when it is not. The sidebar already re-renders on
// `useRelativeNow`'s tick, so the wake costs nothing and — the real prize —
// survives a restart, a window move and a machine asleep past the wake time
// with no recovery path to get wrong.
//
// This module puts the window's words to the wake times, which the phone offers
// too (`shared/later-times.ts`).
// Whether a row is asleep is the record rule in `shared/workspace-snooze.ts`,
// re-exported below, which main's rest sweep reads as well: the sidebar
// renders it, and main writes the fields.

/** The command that snoozes the chat in front until a wake time on offer: `chat.snooze.tomorrow`. */
export const SNOOZE_COMMAND_PREFIX = 'chat.snooze.'

/** A chat menu's snooze: one of the wake times on offer, or a time of the person's own. */
export type SnoozeAction = `snooze:${SnoozePresetId | number}`

/**
 * When a snooze wakes. A wake time on offer is read against `now`, the moment
 * of the click: a menu left open across the hour would otherwise land on a time
 * that has passed. Null when there is no such time ahead.
 */
export function snoozeWakeAt(action: string, now: number): number | null {
  const choice = action.slice('snooze:'.length)
  const preset = resolveSnoozePresets(now).find((candidate) => candidate.id === choice)
  if (preset) return preset.wakeAt
  const at = Number(choice)
  return at > now ? at : null
}

export type SnoozePreset = {
  readonly id: SnoozePresetId
  /** The choice, as the person makes it: "In 1 hour", "Tomorrow". */
  readonly label: string
  /**
   * The wake time the choice lands on, for the menu row's second column. It
   * COMPLEMENTS the label rather than repeating it — "Tomorrow" pairs with
   * "9:00 am", not with "tomorrow 9:00 am" — so the person can see that
   * "Tomorrow" means the morning and not this time tomorrow.
   */
  readonly whenLabel: string
  readonly wakeAt: number
}

/**
 * The wake times on offer, resolved against a clock so the labels say when each
 * one actually lands.
 */
export function resolveSnoozePresets(now: number): ReadonlyArray<SnoozePreset> {
  const words = copy.utils.workspaceSnooze
  const labels: Record<SnoozePresetId, string> = {
    hour: words.in1Hour,
    'three-hours': words.in3Hours,
    evening: words.thisEvening,
    tomorrow: words.tomorrow,
    'next-week': words.nextWeek,
  }
  return snoozeWakeTimes(now).map(({ id, wakeAt }) => {
    const time = formatTimeOfDay(wakeAt)
    const whenLabel = id === 'next-week' ? `${formatDay(wakeAt, { weekday: 'short' })} ${time}` : time
    return { id, label: labels[id], whenLabel, wakeAt }
  })
}

// The record rules (is a row asleep, when did it wake, the patch that puts it
// to sleep) are shared with main, which decides a chat's rest against them.
export {
  canSnoozeWorkspace,
  hasSnooze,
  isSnoozeUnexpired,
  isSnoozedWorkspace,
  snoozeWorkspacePatch,
  wakeSnoozedWorkspacePatch,
  workspaceWokeAt,
} from '../../../shared/workspace-snooze'

export { snoozeWakeLabel } from '../../../shared/later-times'
