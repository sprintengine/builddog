import { expect, test } from 'vitest'
import { nextConversationEffort, steppedConversationEffort } from './conversationEffort'

test('effort cycles through the levels and back to the CLI default', () => {
  expect(nextConversationEffort(['low', 'high'])).toBe('low')
  expect(nextConversationEffort(['low', 'high'], 'low')).toBe('high')
  expect(nextConversationEffort(['low', 'high'], 'high')).toBeUndefined()
  expect(nextConversationEffort([], 'high')).toBeUndefined()
})

test('raising and lowering effort take one step and stop at either end', () => {
  const levels = ['low', 'medium', 'high']
  expect(steppedConversationEffort(levels, 'low', 1)).toBe('medium')
  expect(steppedConversationEffort(levels, 'medium', -1)).toBe('low')
  expect(steppedConversationEffort(levels, 'high', 1)).toBeNull()
  expect(steppedConversationEffort(levels, 'low', -1)).toBeNull()
  // The CLI's own default counts as the middle of its levels.
  expect(steppedConversationEffort(levels, undefined, 1)).toBe('high')
  expect(steppedConversationEffort(levels, undefined, -1)).toBe('low')
  expect(steppedConversationEffort([], 'low', 1)).toBeNull()
})
