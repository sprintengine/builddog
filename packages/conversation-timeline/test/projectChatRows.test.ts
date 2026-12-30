import assert from 'node:assert/strict'
import { test } from 'vitest'
import { projectConversation } from '../src/conversationProjection.js'
import { deriveConversationRows } from '../src/conversationRows.js'
import { deriveConversationTimelineRows } from '../src/conversationTimeline.js'
import { projectChatRows } from '../src/projectChatRows.js'
import type { ConversationEvent, ConversationEventType } from '../src/protocol.js'

// The chat of a project's own agent, on both screens: what was said and made, without the work.

type Said = [type: ConversationEventType, payload?: Record<string, unknown>]

const log = (...said: Said[]): ConversationEvent[] =>
  said.map(([type, payload = {}], index) => ({
    id: `event-${index + 1}`,
    seq: index + 1,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'provider',
    modelId: 'model',
    type,
    createdAt: (index + 1) * 10,
    payload,
  }))

const step = (id: string, name: string, output = 'ok', status = 'ok'): Said[] => [
  ['tool_started', { turnId: 't', toolUseId: id, name, input: {} }],
  ['tool_output', { turnId: 't', toolUseId: id, status, output }],
]
const turn = (...said: Said[]): ConversationEvent[] =>
  log(['user_message', { text: 'go' }], ['turn_started', { turnId: 't' }], ...said, ['turn_completed', { turnId: 't' }])

const desktop = (events: ConversationEvent[]) => {
  const { entries, activeTurn } = projectConversation(events)
  return projectChatRows(deriveConversationTimelineRows(entries, activeTurn))
}
const phone = (events: ConversationEvent[], hideWork = true) =>
  deriveConversationRows(projectConversation(events), { hideWork }).rows

const START = 'mcp__builddog__subagent_start'
const SAVE = 'mcp__builddog__artifact_save'

test('the phone keeps the words, a started thread and what was made, and drops steps, thinking and counts', () => {
  const events = turn(
    ['reasoning_delta', { turnId: 't', text: 'Hmm.' }],
    ['content_delta', { turnId: 't', text: 'I will start a thread.' }],
    ...step('read', 'Read'),
    ...step('start', START),
    ...step('bash', 'Bash', 'no', 'error'),
    ...step('save', SAVE),
    ['content_delta', { turnId: 't', text: 'Started.' }],
  )
  const rows = phone(events)
  assert.deepEqual(
    rows.map((row) => (row.kind === 'tools' ? row.tools.map((tool) => tool.id).join() : row.kind)),
    ['message', 'message', 'start', 'save', 'message', 'meta'],
  )
  const meta = rows.at(-1)!
  assert.deepEqual(Object.keys(meta).sort(), ['at', 'id', 'kind', 'reply', 'turn'])
  // Every other chat still draws all of it.
  assert.ok(phone(events, false).some((row) => row.kind === 'tools' && row.tools.some((tool) => tool.id === 'read')))
})

test('a turn that only worked has no row on either screen', () => {
  const events = turn(...step('read', 'Read'), ...step('bash', 'Bash'))
  assert.deepEqual(
    desktop(events).map((row) => row.kind),
    ['user'],
  )
  assert.deepEqual(
    phone(events).map((row) => row.kind),
    ['message'],
  )
})

test('a turn that failed after nothing but work is still shown', () => {
  const events = log(['user_message', { text: 'go' }], ['turn_started', { turnId: 't' }], ...step('read', 'Read'), [
    'turn_failed',
    { turnId: 't', reason: 'overloaded' },
  ])
  assert.deepEqual(
    desktop(events).map((row) => row.kind),
    ['user', 'assistant'],
  )
  assert.ok(phone(events).some((row) => row.kind === 'message' && row.failure))
})

test('a thing that is still being saved is a step, and has no row until it is there', () => {
  const events = log(
    ['user_message', { text: 'go' }],
    ['turn_started', { turnId: 't' }],
    ['tool_started', { turnId: 't', toolUseId: 'save', name: SAVE, input: {} }],
  )
  assert.deepEqual(
    phone(events).map((row) => row.kind),
    ['message'],
  )
  // The line that says the agent works stays.
  assert.deepEqual(
    desktop(events).map((row) => row.kind),
    ['user', 'working'],
  )
})

test('permissions for steps go, and a question that the person answered stays', () => {
  const rows = desktop(
    turn(
      ['approval_requested', { turnId: 't', requestId: 'a', action: 'Bash', summary: 'Bash: ls' }],
      ['approval_resolved', { turnId: 't', requestId: 'a', decision: 'allow' }],
      [
        'approval_requested',
        {
          turnId: 't',
          requestId: 'q',
          kind: 'question',
          questions: [{ question: 'Which?', header: 'Which', options: [{ label: 'A' }], multiSelect: false }],
        },
      ],
      ['approval_resolved', { turnId: 't', requestId: 'q', decision: 'allow', answers: { 'Which?': 'A' } }],
    ),
  )
  const row = rows.find((candidate) => candidate.kind === 'assistant')
  assert.ok(row?.kind === 'assistant')
  assert.deepEqual(
    row.decisions.map((decision) => decision.id),
    ['approval:q'],
  )
})

test('a shortening that nobody asked for is not said, and one that the person asked for is', () => {
  const kinds = (payload: Record<string, unknown>) => {
    const events = log(['user_message', { text: 'go' }], ['context_compacted', payload])
    const said = [desktop(events), phone(events)].map((rows) => rows.some((row) => row.kind === 'compaction'))
    assert.equal(said[0], said[1])
    return said[0]
  }
  assert.equal(kinds({ trigger: 'auto' }), false)
  assert.equal(kinds({ trigger: 'manual' }), true)
  assert.equal(kinds({ cleared: true }), true)
})
