import { expect, test } from 'vitest'
import type { ConversationEvent, ConversationEventType } from '../src/protocol.js'
import { projectConversation } from '../src/conversationProjection.js'
import { deriveConversationRows } from '../src/conversationRows.js'
import { deriveConversationTimelineRows } from '../src/conversationTimeline.js'
import { applyEvent, createConversationProjectionState } from '../src/incrementalConversationProjection.js'

// What a sub-agent asked and the person answered, kept in the chat that
// started the sub-agent: between its turns, never as a message of its own.

function event(type: ConversationEventType, at: number, payload: Record<string, unknown> = {}): ConversationEvent {
  return {
    id: `event-${at}`,
    seq: at,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'claude-agent',
    modelId: 'claude-sonnet-4-5',
    type,
    createdAt: at,
    payload,
  }
}

const questions = [
  { question: 'Which provider?', options: [{ label: 'Stripe', description: 'Cards' }], multiSelect: false },
]
const asker = { subagentId: 'pay', name: 'Choose a provider', providerId: 'codex', requestId: 'r1' }
const events: ConversationEvent[] = [
  event('user_message', 1, { turnId: 't1', text: 'Add payments' }),
  event('turn_started', 2, { turnId: 't1' }),
  event('content_delta', 3, { turnId: 't1', text: 'On it.' }),
  event('turn_completed', 4, { turnId: 't1' }),
  event('subagent_answered', 5, { ...asker, approved: true, questions, answers: { 'Which provider?': 'Stripe' } }),
  event('subagent_answered', 6, { ...asker, requestId: 'r2', approved: false, summary: 'Run npm publish' }),
  // One that says nothing of what was asked is not drawn.
  event('subagent_answered', 7, { ...asker, requestId: 'r3', approved: true }),
]

test('an answered question of a sub-agent stands after the turn it was answered in', () => {
  const { entries } = projectConversation(events)
  expect(entries.map((entry) => entry.kind)).toEqual(['user', 'assistant', 'subagentAnswer', 'subagentAnswer'])
  expect(entries[2]).toMatchObject({
    subagentId: 'pay',
    name: 'Choose a provider',
    providerId: 'codex',
    approved: true,
    answers: { 'Which provider?': 'Stripe' },
  })
  expect(entries[3]).toMatchObject({ approved: false, summary: 'Run npm publish' })
  expect(deriveConversationTimelineRows(entries, false).map((row) => row.kind)).toContain('subagentAnswer')
})

test('applied one event at a time, it is the same', () => {
  let state = createConversationProjectionState()
  for (const each of events) state = applyEvent(state, each)
  expect(state.projection.entries).toEqual(projectConversation(events).entries)
})

test('the rows a phone draws carry the question and its answer', () => {
  const { rows } = deriveConversationRows(projectConversation(events))
  expect(rows.find((row) => row.kind === 'subagentAnswer')).toMatchObject({
    name: 'Choose a provider',
    questions: [{ question: 'Which provider?' }],
    answers: { 'Which provider?': 'Stripe' },
  })
})
