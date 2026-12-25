import { expect, test } from 'vitest'
import type { ConversationTimelineRow } from './conversationTimeline'
import { transcriptRowSizeClass } from './transcriptRowSize'

const reply = (length: number) =>
  ({
    kind: 'assistant',
    id: `reply-${length}`,
    entry: { kind: 'assistant', text: 'x'.repeat(length) },
  }) as unknown as ConversationTimelineRow

test('a one-line reply is not sized from the long replies around it', () => {
  expect(transcriptRowSizeClass(reply(12_000))).not.toBe(transcriptRowSizeClass(reply(40)))
  expect(transcriptRowSizeClass(reply(12_000))).not.toBe(transcriptRowSizeClass(reply(1_200)))
})

test('messages of about the same length share a class, so each one drawn improves the guess for the next', () => {
  expect(transcriptRowSizeClass(reply(0))).toBe(transcriptRowSizeClass(reply(90)))
  expect(transcriptRowSizeClass(reply(9_000))).toBe(transcriptRowSizeClass(reply(12_000)))
})

test('a message and a reply of one length are different classes, and other rows go by their kind', () => {
  const message = {
    kind: 'user',
    id: 'm',
    entry: { kind: 'user', text: 'hello' },
  } as unknown as ConversationTimelineRow
  expect(transcriptRowSizeClass(message)).not.toBe(transcriptRowSizeClass(reply(5)))
  expect(transcriptRowSizeClass({ kind: 'approval', id: 'a', decisions: [] })).toBe('approval')
})
