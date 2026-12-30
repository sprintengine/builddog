// The later times that the window and the phone both offer for a message, so
// that the two offer the same moments. Each brings its own words, and all of it
// is read in the zone of the device that asks.

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

/** A minute-precise instant: a send time carries no seconds. */
export function toMinute(at: number): number {
  const date = new Date(at)
  date.setSeconds(0, 0)
  return date.getTime()
}

/** Up to the next five minutes past the hour: "In 1 hour" at 14:22 reads 15:25, not 15:22. */
export function upToFiveMinutes(at: number): number {
  const date = new Date(toMinute(at))
  const minutes = date.getMinutes()
  const nextFive = Math.ceil(minutes / 5) * 5
  if (nextFive !== minutes) date.setMinutes(nextFive)
  return date.getTime()
}

/** The time the picker opens on: the next whole hour at least half an hour away. */
export function defaultSendAt(now: number): number {
  const date = new Date(now)
  date.setMinutes(0, 0, 0)
  date.setHours(date.getHours() + 1)
  if (date.getTime() - now < 30 * MINUTE_MS) date.setHours(date.getHours() + 1)
  return date.getTime()
}

/** Minutes past midnight, as the time field holds them. */
export function minutesOfDay(at: number): number {
  const date = new Date(at)
  return date.getHours() * 60 + date.getMinutes()
}

/** `at` moved to another time of day, on the same day. */
export function withMinutesOfDay(at: number, minutes: number): number {
  const date = new Date(at)
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0)
  return date.getTime()
}

/** `now`'s day moved by `days` (calendar days, so a clock change is not an hour off), at `hour`:00. */
function dayAt(now: number, days: number, hour: number): number {
  const date = new Date(now)
  date.setDate(date.getDate() + days)
  date.setHours(hour, 0, 0, 0)
  return date.getTime()
}

export type SendTimeChoice = { label: string; at: number }

/** Which of the "+" menu's later times a row is. */
export type LaterTimeId = 'half-hour' | 'hour' | 'evening' | 'tomorrow' | 'monday'

export type LaterTime = SendTimeChoice & { id: LaterTimeId }

/**
 * The times that the "+" menu's Schedule page offers, one press each (owner
 * ruling 2026-12-03): in 30 minutes, in an hour, this evening, tomorrow morning
 * and Monday morning. This evening is 6 PM, offered only while it is more than
 * an hour away, as a chat's Snooze offers it; Monday morning is left out on a
 * Sunday, when it is tomorrow morning.
 */
export function laterSendTimes(now: number, words: Readonly<Record<LaterTimeId, string>>): LaterTime[] {
  const choice = (id: LaterTimeId, at: number): LaterTime => ({ id, label: words[id], at })
  const times = [
    choice('half-hour', upToFiveMinutes(now + 30 * MINUTE_MS)),
    choice('hour', upToFiveMinutes(now + HOUR_MS)),
  ]
  const evening = dayAt(now, 0, 18)
  if (evening - now > HOUR_MS) times.push(choice('evening', evening))
  times.push(choice('tomorrow', dayAt(now, 1, 9)))
  // Days to the next Monday: 1 on a Sunday, 7 on a Monday.
  const toMonday = (8 - new Date(now).getDay()) % 7 || 7
  if (toMonday > 1) times.push(choice('monday', dayAt(now, toMonday, 9)))
  return times
}
