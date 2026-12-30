// A single moment to send at, as the one-time picker writes it: the Once tab
// of a scheduled agent, and a message scheduled into an open chat. Read and
// written in this computer's own zone, because that is the clock main sends
// by and the one the person reads the time off.

import { formatUsageResetIn } from '../../../../../../shared/usage-limits'
import { formatDay, formatTimeOfDay } from '../../../../utils/clockFormat'
import { laterSendTimes as laterTimes, toMinute, type LaterTime } from '../../../../../../shared/later-times'
import { copy } from '../../../../../../shared/copy'

export { defaultSendAt, minutesOfDay, withMinutesOfDay } from '../../../../../../shared/later-times'

const DAY_MS = 24 * 60 * 60_000

/** The times that the "+" menu's Schedule page and the send time's own editor offer. */
export function laterSendTimes(now: number): LaterTime[] {
  const words = copy.workspace.agentComposer.schedule.sendTime
  return laterTimes(now, {
    'half-hour': words.in30Minutes,
    hour: words.in1Hour,
    evening: words.thisEvening,
    tomorrow: words.tomorrowMorning,
    monday: words.mondayMorning,
  })
}

/** When a later time lands, beside its row: the time today, the weekday and time after. */
export function laterTimeHint(at: number, now: number): string {
  const time = formatTimeOfDay(new Date(at))
  if (new Date(at).toDateString() === new Date(now).toDateString()) return time
  return `${formatDay(at, { weekday: 'short' })} ${time}`
}

/** The day, as a date field holds it: "2026-10-07". */
export function dateFieldValue(at: number): string {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** `at` moved to another day, at the same time of day; null when the field does not read as a day. */
export function withDay(at: number, field: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(field)
  if (!match) return null
  const date = new Date(at)
  date.setFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Number.isNaN(date.getTime()) ? null : toMinute(date.getTime())
}

/** "Today 3:00 PM", "Tomorrow 9:00 AM", "Wed 14 Oct, 9:00 AM". */
export function sendTimeWords(at: number, now: number): string {
  const date = new Date(at)
  const time = formatTimeOfDay(date)
  const day = date.toDateString()
  if (day === new Date(now).toDateString()) return copy.workspace.agentComposer.schedule.sendTime.today(time)
  if (day === new Date(now + DAY_MS).toDateString())
    return copy.workspace.agentComposer.schedule.sendTime.tomorrow(time)
  const weekday = formatDay(date, { weekday: 'short' })
  const dayMonth = formatDay(date, { day: 'numeric', month: 'short' })
  return `${weekday} ${dayMonth}, ${time}`
}

/** How far off it is, for the readout: "in 2h 13m"; null once it has passed. */
export function sendTimeFromNow(at: number, now: number): string | null {
  return at > now ? `in ${formatUsageResetIn(at, now)}` : null
}
