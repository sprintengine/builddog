import { describe, expect, it } from 'vitest'

import { lastUsedPhrase } from './importedChats'

// Noon on a Wednesday, local time, so that day boundaries are clear of it.
const NOW = new Date(2026, 11, 9, 12, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

describe('lastUsedPhrase', () => {
  it('says today, yesterday, a weekday within the week, and a month before that', () => {
    expect(lastUsedPhrase(NOW - 60_000, NOW)).toBe('today')
    expect(lastUsedPhrase(NOW - DAY, NOW)).toBe('yesterday')
    expect(lastUsedPhrase(NOW - 3 * DAY, NOW)).toMatch(/^on /)
    expect(lastUsedPhrase(new Date(2026, 9, 3).getTime(), NOW)).toMatch(/^in \D+$/)
    expect(lastUsedPhrase(new Date(2025, 9, 3).getTime(), NOW)).toMatch(/^in .*2025$/)
  })
})
