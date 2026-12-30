import type { ResidentSchedule } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { nextCronRun, parseCronSchedule, type CronSchedule } from '../../shared/cron'
import { isValidTimeZone } from '../../shared/scheduled-agents'

// When a long-lived agent's routines are due: which schedules are taken, and
// the one timer for the soonest of them.

/** The closest together that two runs of one routine may be. */
const MIN_MINUTES_APART = 5
const DAY_MINUTES = 24 * 60
/** A longer timer is armed again rather than trusted, because the clock may change and the computer may sleep. */
const MAX_TIMER_MS = 60 * 60_000

/**
 * Whether two of the schedule's times of day are too close. The days are not
 * looked at, so times that are only close on different days are refused too.
 */
function tooFrequent(schedule: CronSchedule): boolean {
  const times = [
    ...new Set(
      schedule.lines.flatMap((line) => line.hours.flatMap((hour) => line.minutes.map((at) => hour * 60 + at))),
    ),
  ].sort((a, b) => a - b)
  return (
    times.length > 1 &&
    times.some((at, index) => (times[index + 1] ?? times[0]! + DAY_MINUTES) - at < MIN_MINUTES_APART)
  )
}

/** A schedule as a routine keeps it, or why it cannot be one, in words. */
export function checkRoutineSchedule(
  schedule: ResidentSchedule,
  now: number,
): { ok: true; schedule: ResidentSchedule; nextAt: number } | { ok: false; message: string } {
  const cron = schedule.cron.trim()
  const timezone = schedule.timezone.trim()
  if (!isValidTimeZone(timezone)) return { ok: false, message: copy.server.residents.unknownTimezone(timezone) }
  const parsed = parseCronSchedule(cron)
  if (!parsed.ok) return { ok: false, message: parsed.error }
  if (tooFrequent(parsed.schedule)) return { ok: false, message: copy.server.residents.tooFrequent(MIN_MINUTES_APART) }
  const nextAt = nextCronRun(parsed.schedule, timezone, now)
  if (nextAt === null) return { ok: false, message: copy.server.residents.neverRuns }
  return { ok: true, schedule: { cron, timezone }, nextAt }
}

/** The first time after `after` that a kept schedule comes round, or null when it never does. */
export function nextRoutineRun(schedule: ResidentSchedule, after: number): number | null {
  const checked = checkRoutineSchedule(schedule, after)
  return checked.ok ? checked.nextAt : null
}

export type RoutineTimerClock = {
  now(): number
  setTimer(callback: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
}

/** This computer's own clock. Its timers keep no process alive: a server has its port or its socket for that. */
export const REAL_CLOCK: RoutineTimerClock = {
  now: Date.now,
  setTimer: (callback, ms) => {
    const timer = setTimeout(callback, ms)
    timer.unref?.()
    return timer
  },
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** One timer for the soonest of many times. `due` is called when it comes, and arms it again. */
export function createRoutineTimer(clock: RoutineTimerClock, due: () => void) {
  let timer: unknown = null
  const clear = (): void => {
    if (timer !== null) clock.clearTimer(timer)
    timer = null
  }
  return {
    clear,
    arm(times: readonly (number | null)[]): void {
      clear()
      const soonest = times.reduce<number | null>((best, at) => (at === null || (best ?? at) < at ? best : at), null)
      if (soonest === null) return
      timer = clock.setTimer(
        () => {
          timer = null
          due()
        },
        Math.max(0, Math.min(soonest - clock.now(), MAX_TIMER_MS)),
      )
    },
  }
}
