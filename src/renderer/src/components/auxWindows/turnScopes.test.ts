import { expect, test } from 'vitest'

import { turnScopeRows, turnTime } from './turnScopes'

// The turns are named by when they started, since the checkpoints do not know
// which of the person's messages each one answered.

test('each turn in the flyout is named by its time, newest first, and by the second when two share a minute', () => {
  const apart = [
    { turnSeq: 4, at: new Date(2026, 11, 20, 9, 0, 5).getTime() },
    { turnSeq: 12, at: new Date(2026, 11, 20, 9, 30, 40).getTime() },
  ]
  const rows = turnScopeRows(apart)!
  expect(rows.flyout.scopes.map((scope) => [scope.id, scope.label])).toEqual([
    ['turn:12', turnTime(apart[1]!.at)],
    ['turn:4', turnTime(apart[0]!.at)],
  ])
  expect(rows.flyout.scopes.some((scope) => /turn \d/i.test(scope.label))).toBe(false)

  const sameMinute = [
    { turnSeq: 4, at: new Date(2026, 11, 20, 9, 0, 5).getTime() },
    { turnSeq: 12, at: new Date(2026, 11, 20, 9, 0, 40).getTime() },
  ]
  const labels = turnScopeRows(sameMinute)!.flyout.scopes.map((scope) => scope.label)
  expect(labels).toEqual(sameMinute.map((turn) => turnTime(turn.at, { seconds: true })).reverse())
  expect(new Set(labels).size).toBe(2)
})
