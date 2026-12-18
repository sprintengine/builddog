import { expect, test } from 'vitest'

import { dogMoodOf } from '../src/dogMood.js'
import type { TranscriptEntry, TranscriptToolEntry } from '../src/conversationProjection.js'

const tool = (
  id: string,
  toolKind: TranscriptToolEntry['toolKind'],
  status: TranscriptToolEntry['status'] = 'running',
  children?: TranscriptToolEntry[],
): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId: 'turn',
  name: id,
  status,
  toolKind,
  ...(children ? { children } : {}),
})

const user = { kind: 'user', id: 'you', text: 'go' } as unknown as TranscriptEntry
const busy = (...entries: TranscriptEntry[]) => dogMoodOf({ activeTurn: true, awaitingApproval: false, entries })

test('between turns, and while the chat waits on the person, Dog waits for them', () => {
  expect(dogMoodOf({ activeTurn: false, awaitingApproval: false, entries: [tool('a', 'file_edit')] })).toBe(
    'waiting-for-input',
  )
  expect(dogMoodOf({ activeTurn: true, awaitingApproval: true, entries: [tool('a', 'file_edit')] })).toBe(
    'waiting-for-input',
  )
})

test('the newest running step says what Dog is doing', () => {
  expect(busy(user, tool('a', 'file_read'))).toBe('studying')
  expect(busy(user, tool('a', 'list'))).toBe('studying')
  expect(busy(user, tool('a', 'file_edit'))).toBe('typing')
  expect(busy(user, tool('a', 'file_write'))).toBe('typing')
  expect(busy(user, tool('a', 'search'))).toBe('searching')
  expect(busy(user, tool('a', 'web'))).toBe('searching')
  expect(busy(user, tool('a', 'command'))).toBe('working')
  expect(busy(user, tool('a', 'file_read'), tool('b', 'file_edit', 'done'))).toBe('studying')
})

test('while a subagent runs, Dog is at his laptop, whatever its own step is', () => {
  expect(busy(user, tool('agent', 'subagent', 'running', [tool('inner', 'search')]))).toBe('typing')
  expect(busy(user, tool('agent', 'subagent'))).toBe('typing')
  // Newer than the subagent, a step of the agent's own does not take him off the laptop.
  expect(busy(user, tool('agent', 'subagent'), tool('b', 'file_read'))).toBe('typing')
  // A subagent that has finished is not running.
  expect(busy(user, tool('agent', 'subagent', 'done'), tool('b', 'file_read'))).toBe('studying')
})

test('background subagents keep him at his laptop after the turn ends, but a question still comes first', () => {
  const quiet = { activeTurn: false, awaitingApproval: false, entries: [] as TranscriptEntry[] }
  expect(dogMoodOf({ ...quiet, backgroundAgents: 2 })).toBe('typing')
  expect(dogMoodOf({ ...quiet, backgroundAgents: 0 })).toBe('waiting-for-input')
  expect(dogMoodOf({ ...quiet, activeTurn: true, awaitingApproval: true, backgroundAgents: 1 })).toBe(
    'waiting-for-input',
  )
})

test('a turn with nothing running is plain work', () => {
  expect(busy(user, tool('a', 'file_read', 'done'))).toBe('working')
  // A step left running before the person's last message is not this turn's.
  expect(busy(tool('old', 'file_read'), user)).toBe('working')
})
