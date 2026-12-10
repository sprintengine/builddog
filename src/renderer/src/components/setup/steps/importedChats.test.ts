import { describe, expect, it } from 'vitest'

import type { ConversationImportFolder, ConversationImportSession } from '../../../../../shared/electron-api'
import {
  chatAgeGroupOf,
  defaultChatSelection,
  groupSessionsByAge,
  groupTickState,
  lastUsedPhrase,
  withGroup,
  withSession,
} from './importedChats'

// Noon on a Wednesday, local time, so that day boundaries are clear of it.
const NOW = new Date(2026, 11, 9, 12, 0).getTime()
const DAY = 24 * 60 * 60 * 1000

function session(id: string, updatedAt: number, imported = false): ConversationImportSession {
  return {
    source: 'claude-code',
    sessionId: id,
    title: `Chat ${id}`,
    folderPath: '/Users/dev/code/storefront',
    startedAt: updatedAt,
    updatedAt,
    imported,
  }
}

function folder(sessions: ConversationImportSession[]): ConversationImportFolder {
  return { folderPath: '/Users/dev/code/storefront', name: 'storefront', lastActiveAt: NOW, sessions }
}

describe('chatAgeGroupOf', () => {
  it('puts yesterday in the week and keeps thirty days apart from older', () => {
    expect(chatAgeGroupOf(NOW - 60_000, NOW)).toBe('today')
    expect(chatAgeGroupOf(NOW - DAY, NOW)).toBe('week')
    expect(chatAgeGroupOf(NOW - 5 * DAY, NOW)).toBe('week')
    expect(chatAgeGroupOf(NOW - 20 * DAY, NOW)).toBe('month')
    expect(chatAgeGroupOf(NOW - 40 * DAY, NOW)).toBe('older')
  })
})

describe('groupSessionsByAge', () => {
  it('lists the sessions newest first, leaves out empty groups and the ones already brought in', () => {
    const groups = groupSessionsByAge(
      [
        folder([
          session('a', NOW - 5 * DAY),
          session('b', NOW - 2 * DAY),
          session('c', NOW - 40 * DAY),
          session('d', NOW - 60_000, true),
        ]),
      ],
      NOW,
    )
    expect(groups.map((row) => [row.group, row.sessions.map((s) => s.sessionId)])).toEqual([
      ['week', ['b', 'a']],
      ['older', ['c']],
    ])
  })
})

describe('the ticks', () => {
  const groups = groupSessionsByAge(
    [folder([session('a', NOW - 60_000), session('b', NOW - 20 * DAY), session('c', NOW - 40 * DAY)])],
    NOW,
  )

  it('starts with every chat of the last thirty days ticked and the older ones not', () => {
    expect(defaultChatSelection(groups)).toEqual(['claude-code:a', 'claude-code:b'])
  })

  it('ticks a whole group, and says when only some of it is ticked', () => {
    const month = groups.find((row) => row.group === 'month')!.sessions
    const older = groups.find((row) => row.group === 'older')!.sessions
    const withOlder = withGroup(['claude-code:a'], older, true)
    expect(withOlder).toEqual(['claude-code:a', 'claude-code:c'])
    expect(groupTickState(older, new Set(withOlder))).toBe(true)
    expect(groupTickState(month, new Set(withOlder))).toBe(false)
    expect(withGroup(withOlder, older, false)).toEqual(['claude-code:a'])

    const two = [session('x', NOW), session('y', NOW)]
    expect(groupTickState(two, new Set(withSession([], 'claude-code:x', true)))).toBe('mixed')
  })
})

describe('lastUsedPhrase', () => {
  it('says today, yesterday, a weekday within the week, and a month before that', () => {
    expect(lastUsedPhrase(NOW - 60_000, NOW)).toBe('today')
    expect(lastUsedPhrase(NOW - DAY, NOW)).toBe('yesterday')
    expect(lastUsedPhrase(NOW - 3 * DAY, NOW)).toMatch(/^on /)
    expect(lastUsedPhrase(new Date(2026, 9, 3).getTime(), NOW)).toMatch(/^in \D+$/)
    expect(lastUsedPhrase(new Date(2025, 9, 3).getTime(), NOW)).toMatch(/^in .*2025$/)
  })
})
