import { expect, test } from 'vitest'

import type { TranscriptEntry, TranscriptToolEntry } from '../src/conversationProjection.js'
import { deriveConversationTimelineRows, reasoningPreview } from '../src/conversationTimeline.js'

// The words of the working line at a transcript's foot, and the first line of a
// thought that its closed row shows.

const tool = (id: string, status: TranscriptToolEntry['status'] = 'done'): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId: 'turn',
  name: 'Read',
  status,
})

function assistant(
  overrides: Partial<Extract<TranscriptEntry, { kind: 'assistant' }>> = {},
): Extract<TranscriptEntry, { kind: 'assistant' }> {
  return {
    kind: 'assistant',
    turnId: 'turn',
    text: '',
    reasoning: '',
    status: 'streaming',
    startedAt: 1000,
    ...overrides,
  }
}

function workingRow(entries: TranscriptEntry[]) {
  const row = deriveConversationTimelineRows(entries, true).find((candidate) => candidate.kind === 'working')
  if (row?.kind !== 'working') throw new Error('no working row')
  return row
}

test('the preview is the first line worth showing, as plain words', () => {
  expect(reasoningPreview('\n\n## Checking the **fixture**\nmore detail')).toBe('Checking the fixture')
  expect(reasoningPreview('```\ncode first\n```')).toBe('code first')
})

test('the working line never repeats a step or a thought: the line of the run says what the agent does', () => {
  expect(workingRow([assistant({})]).label).toBe('Thinking…')
  const thinking = workingRow([assistant({ reasoning: 'Now compare the tiers.', reasoningLive: true })])
  expect(thinking.label).toBe('Working…')
  expect(Object.values(thinking)).not.toContain('Now compare the tiers.')
  expect(workingRow([assistant({}), tool('a', 'running')]).label).toBe('Working…')
})

test('while the agent replies, the row says so', () => {
  const row = workingRow([assistant({ text: 'I widened the gap.' }), tool('a')])
  expect(row.stage).toBe('responding')
  expect(row.label).toBe('Replying…')
})
