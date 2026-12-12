import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { ConversationEvent, ConversationEventType } from '../src/protocol.js'
import { projectConversation } from '../src/conversationProjection.js'
import { deriveConversationRows } from '../src/conversationRows.js'

// A reply the connection cut off part way (`turn_completed`'s `cutOff`) is
// marked on every client, so half a reply does not read as a whole one.

function event(type: ConversationEventType, index: number, payload: Record<string, unknown> = {}): ConversationEvent {
  return {
    id: `event-${index}`,
    seq: index,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'provider',
    modelId: 'model',
    type,
    createdAt: index * 10,
    payload,
  }
}

const turn = (completed: Record<string, unknown>) =>
  projectConversation([
    event('user_message', 1, { text: 'go' }),
    event('turn_started', 2, { turnId: 't' }),
    event('content_delta', 3, { turnId: 't', text: 'The migration adds two col' }),
    event('turn_completed', 4, { turnId: 't', ...completed }),
  ])

test('a cut-off reply is marked on its transcript entry and on the narrow screen’s rows', () => {
  const projection = turn({ cutOff: true })
  const assistant = projection.entries.find((entry) => entry.kind === 'assistant')
  assert.equal(assistant?.kind === 'assistant' && assistant.status, 'complete')
  assert.equal(assistant?.kind === 'assistant' && assistant.cutOff, true)
  const rows = deriveConversationRows(projection, { agentName: 'Claude' }).rows
  const mark = rows.find((row) => row.id === 'cut-off:t')
  assert.equal(mark?.kind === 'message' && mark.text, 'The reply was cut off before it finished.')
  // It sits under the reply, ahead of the turn's meta line.
  const ids = rows.map((row) => row.id)
  assert.ok(ids.indexOf('t:reply') < ids.indexOf('cut-off:t'))
  assert.ok(ids.indexOf('cut-off:t') < ids.indexOf('meta:t'))
})

test('a whole reply carries no mark', () => {
  const projection = turn({})
  const assistant = projection.entries.find((entry) => entry.kind === 'assistant')
  assert.equal(assistant?.kind === 'assistant' && assistant.cutOff, undefined)
  const rows = deriveConversationRows(projection, { agentName: 'Claude' }).rows
  assert.equal(
    rows.some((row) => row.id === 'cut-off:t'),
    false,
  )
})
