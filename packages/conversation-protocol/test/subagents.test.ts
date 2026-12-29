import assert from 'node:assert/strict'
import { test } from 'vitest'

import { CONVERSATION_CAPABILITIES, CONVERSATION_SUBAGENTS_CAPABILITY } from '../src/handshake'
import {
  CONVERSATION_MAX_SUBAGENTS,
  isKnownConversationServerFrameType,
  parseConversationServerFrame,
} from '../src/serverFrames'

// A chat's sub-agents, said where the chat is followed (`conversation-subagents`):
// asked for, whole each time, and never in the `list`.

const key = { workspaceId: 'ws', agentId: 'parent' }
const row = {
  workspaceId: 'ws',
  agentId: 'child',
  title: 'Cursor · grok-4.7',
  providerId: 'cursor-agent',
  modelId: 'grok-4.7',
  readOnly: true,
  status: 'working',
  task: 'Review the calendar screen',
  startedAt: 1_000,
}

test('a row names what a listed chat names of itself, beside what is a sub-agent’s own', () => {
  const capabilities = { images: true, approvals: true, questions: true, planMode: false, interrupt: true }
  const frame = parseConversationServerFrame({
    type: 'subagents',
    key,
    subagents: [
      {
        ...row,
        sessionId: 'session-1',
        permissionPreset: 'manual',
        permissionMode: 'acceptEdits',
        capabilities: { ...capabilities, stopSubagent: true },
        endedAt: 2_000,
        status: 'failed',
        error: 'The model is unavailable.',
        failure: { kind: 'auth_expired', retryable: false, cli: 'codex' },
        unknownToThisClient: 'skipped',
      },
    ],
  })
  assert.deepEqual(frame, {
    type: 'subagents',
    key,
    subagents: [
      {
        ...row,
        sessionId: 'session-1',
        permissionPreset: 'manual',
        permissionMode: 'acceptEdits',
        capabilities: { ...capabilities, checkpoints: false, stopSubagent: true },
        endedAt: 2_000,
        status: 'failed',
        error: 'The model is unavailable.',
        failure: { kind: 'auth_expired', retryable: false, cli: 'codex' },
      },
    ],
  })
})

test('a row says what its agent is at, and a part of that in the wrong shape is left out alone', () => {
  const said = {
    tasks: { done: 1, total: 4, current: 'Find the cause' },
    waitingFor: 'Which payment provider?',
    branch: 'thread/tax',
    pullRequests: [{ number: 12, state: 'open', url: 'https://example.com/pull/12', title: 'Fix the tax' }],
  }
  const read = (over: object) => {
    const frame = parseConversationServerFrame({ type: 'subagents', key, subagents: [{ ...row, ...over }] })
    assert.ok(frame?.type === 'subagents')
    return frame.subagents[0]
  }
  assert.deepEqual(read(said), { ...row, ...said })
  assert.deepEqual(read({ ...said, tasks: { done: 5, total: 4 }, branch: 'two\nlines', waitingFor: ' ' }), {
    ...row,
    pullRequests: said.pullRequests,
  })
})

test('a row says on which machine its chat is, and one with a place that cannot be read is left out', () => {
  const read = (elsewhere: unknown) => {
    const frame = parseConversationServerFrame({ type: 'subagents', key, subagents: [{ ...row, elsewhere }] })
    assert.ok(frame?.type === 'subagents')
    return frame.subagents[0]
  }
  const place = { environmentId: 'env-box', chatId: 'far-chat', machine: 'build-box' }
  assert.deepEqual(read({ ...place, more: 1 })?.elsewhere, place)
  assert.deepEqual(read({ ...place, away: true })?.elsewhere, { ...place, away: true })
  // It waits its turn, so its chat is still to be made.
  assert.deepEqual(read({ ...place, chatId: '' })?.elsewhere, { ...place, chatId: '' })
  for (const broken of [null, 'build-box', { ...place, environmentId: '' }, { ...place, chatId: 7 }])
    assert.equal(read(broken), undefined)
})

test('one row this client cannot read does not hide the rest', () => {
  const frame = parseConversationServerFrame({
    type: 'subagents',
    key,
    subagents: [{ ...row, status: 'dreaming' }, { ...row, title: 7 }, 'nonsense', { ...row, agentId: 'child-2' }],
  })
  assert.ok(frame?.type === 'subagents')
  assert.deepEqual(
    frame.subagents.map((subagent) => subagent.agentId),
    ['child-2'],
  )
})

test('a frame names the newest, and one in the wrong shape is refused whole', () => {
  const many = Array.from({ length: CONVERSATION_MAX_SUBAGENTS + 2 }, (_, index) => ({
    ...row,
    agentId: `child-${index}`,
  }))
  const frame = parseConversationServerFrame({ type: 'subagents', key, subagents: many })
  assert.ok(frame?.type === 'subagents')
  assert.equal(frame.subagents.length, CONVERSATION_MAX_SUBAGENTS)
  assert.equal(frame.subagents.at(-1)?.agentId, `child-${CONVERSATION_MAX_SUBAGENTS + 1}`)
  assert.equal(frame.subagents[0]?.agentId, 'child-2')
  assert.equal(parseConversationServerFrame({ type: 'subagents', key }), null)
  assert.equal(parseConversationServerFrame({ type: 'subagents', subagents: [] }), null)
  assert.ok(isKnownConversationServerFrameType({ type: 'subagents' }))
})

test('the capability is named', () => {
  assert.equal(CONVERSATION_SUBAGENTS_CAPABILITY, 'conversation-subagents')
  assert.ok((CONVERSATION_CAPABILITIES as readonly string[]).includes(CONVERSATION_SUBAGENTS_CAPABILITY))
})
