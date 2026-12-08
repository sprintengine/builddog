// A running server's uptime, in words, for Settings › BuildDog server.

import { copy } from '../../../../shared/copy'

/** How long a running server has been up, in words. */
export function uptimeWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return copy.studioServer.studioServerWords.underAMinute
  if (minutes < 60) return copy.studioServer.studioServerWords.minutes(minutes)
  const hours = Math.floor(minutes / 60)
  return copy.studioServer.studioServerWords.hoursAndMinutes(hours, minutes % 60)
}
