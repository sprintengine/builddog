import { expect, test } from 'vitest'

import type { ConversationTimelineRow } from './conversationTimeline'
import { withRequestedTurn, type RequestedTurnRowCache } from './requestedTurnRow'

const user: ConversationTimelineRow = {
  kind: 'user',
  id: 'user:one',
  entry: { kind: 'user', id: 'one', text: 'fix the login', createdAt: 1_000 },
} as ConversationTimelineRow
const working = (startedAt: number): ConversationTimelineRow => ({
  kind: 'working',
  id: 'working-indicator-row',
  stage: 'thinking',
  label: 'Thinking…',
  startedAt,
})

test('a message being sent has a working line under it before the agent says anything', () => {
  const cache = { current: null as RequestedTurnRowCache }
  const rows = withRequestedTurn([user], 900, true, cache)
  expect(rows.at(-1)).toMatchObject({
    kind: 'working',
    id: 'working-indicator-row',
    label: 'Thinking…',
    startedAt: 900,
  })
  expect(withRequestedTurn([user], 900, true, cache).at(-1), 'the same row while nothing changes').toBe(rows.at(-1))
})

test('no line under a message that is not being sent', () => {
  const cache = { current: null as RequestedTurnRowCache }
  expect(withRequestedTurn([user], 900, false, cache)).toEqual([user])
  expect(withRequestedTurn([user], null, true, cache)).toEqual([user])
})

test('the turn’s own line counts on from when it was asked for', () => {
  const cache = { current: null as RequestedTurnRowCache }
  const own = working(4_000)
  const rows = withRequestedTurn([user, own], 900, false, cache)
  expect(rows.at(-1)).toMatchObject({ id: 'working-indicator-row', startedAt: 900 })
  expect(withRequestedTurn([user, own], 900, false, cache).at(-1)).toBe(rows.at(-1))
  // A line that began earlier than the request is not this request's.
  expect(withRequestedTurn([user, working(500)], 900, false, cache).at(-1)).toMatchObject({ startedAt: 500 })
})

test('a message waiting for its machine to come back says so, with no time counting', () => {
  const cache = { current: null as RequestedTurnRowCache }
  const row = withRequestedTurn([user], 900, true, cache, 'dev@build-box').at(-1)
  expect(row).toMatchObject({ kind: 'working', label: 'Waiting for dev@build-box…' })
  expect((row as { startedAt?: number }).startedAt, 'no timer while nothing is thinking').toBeUndefined()
  // Back, the line thinks again.
  expect(withRequestedTurn([user], 900, true, cache).at(-1)).toMatchObject({ label: 'Thinking…', startedAt: 900 })
})

test('a turn that a steered message starts keeps its own clock', () => {
  const cache = { current: null as RequestedTurnRowCache }
  const first = { ...working(4_000), turnId: 'turn-a' } as ConversationTimelineRow
  expect(withRequestedTurn([user, first], 900, false, cache).at(-1)).toMatchObject({ startedAt: 900 })
  // The first turn's line, redrawn at its next step, still counts from the request.
  const firstLater = { ...working(4_000), label: 'Reading…', turnId: 'turn-a' } as ConversationTimelineRow
  expect(withRequestedTurn([user, firstLater], 900, false, cache).at(-1)).toMatchObject({ startedAt: 900 })
  // A message steered in started turn B at 9 000; its line counts from then.
  const steered = { ...working(9_000), turnId: 'turn-b' } as ConversationTimelineRow
  expect(withRequestedTurn([user, steered], 900, false, cache).at(-1)).toMatchObject({ startedAt: 9_000 })
})

test('nothing thinks while the agent waits for the person', () => {
  const cache = { current: null as RequestedTurnRowCache }
  expect(withRequestedTurn([user], 900, true, cache, null, true)).toEqual([user])
})
