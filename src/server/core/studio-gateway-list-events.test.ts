import { expect, test } from 'vitest'

import { conversationEventMovesList } from './studio-gateway'

test("a chat that starts or stops waiting for a secret moves a paired device's list", () => {
  for (const awaitingPerson of [true, false])
    expect(conversationEventMovesList({ type: 'session_updated', payload: { awaitingPerson } })).toBe(true)
})

test("a session telling its agent's new model list moves a paired device's list; its other updates do not", () => {
  expect(conversationEventMovesList({ type: 'session_updated', payload: { capabilities: { models: [] } } })).toBe(true)
  expect(
    conversationEventMovesList({ type: 'session_updated', payload: { capabilities: { checkpoints: true } } }),
  ).toBe(false)
  expect(conversationEventMovesList({ type: 'session_updated', payload: { notice: 'Resumed.' } })).toBe(false)
  expect(conversationEventMovesList({ type: 'turn_completed', payload: {} })).toBe(true)
  expect(conversationEventMovesList({ type: 'content_delta', payload: { text: 'hi' } })).toBe(false)
})
