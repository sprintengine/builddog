import { copy } from '../../../../../shared/copy'
import { formatDay } from '../../../utils/clockFormat'

// When a folder that the import scan found was last used, as the projects
// step of first-run setup says it. The scan and the import themselves are the
// ones that Settings uses (onboarding/conversationImport.ts).

function dayStart(at: number, daysBack = 0): number {
  const day = new Date(at)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBack).getTime()
}

/**
 * When a folder was last used, as the end of "last used …": today,
 * yesterday, on Friday within the week, and in October before that (with the
 * year once it is more than eleven months back).
 */
export function lastUsedPhrase(at: number, now: number): string {
  const words = copy.setup.projects
  if (at >= dayStart(now)) return words.lastUsedToday
  if (at >= dayStart(now, 1)) return words.lastUsedYesterday
  const date = new Date(at)
  if (at >= dayStart(now, 6)) return words.lastUsedOnDay(formatDay(date, { weekday: 'long' }))
  const yearAgo = new Date(now)
  yearAgo.setMonth(yearAgo.getMonth() - 11, 1)
  const month = formatDay(
    date,
    at >= dayStart(yearAgo.getTime()) ? { month: 'long' } : { month: 'long', year: 'numeric' },
  )
  return words.lastUsedInMonth(month)
}
