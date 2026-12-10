import { expect, test } from 'vitest'

import type { TranscriptEntry, TranscriptToolEntry } from '../panels/agentChat/conversationProjection'
import { dogMoodOf } from './dogMood'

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

test('a sub-agent’s running step counts, and a turn with nothing running is plain work', () => {
  expect(busy(user, tool('agent', 'subagent', 'running', [tool('inner', 'search')]))).toBe('searching')
  expect(busy(user, tool('a', 'file_read', 'done'))).toBe('working')
  // A step left running before the person's last message is not this turn's.
  expect(busy(tool('old', 'file_read'), user)).toBe('working')
})
