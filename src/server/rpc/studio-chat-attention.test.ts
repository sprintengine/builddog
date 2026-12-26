import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioChatAttention } from '../../../packages/studio-protocol/src/public'
import type {
  ConversationEvent,
  ConversationEventType,
  ConversationSessionSummary,
} from '../../shared/conversation-runtime'
import { createChatAttentionFeed, listedChatTitle } from './studio-chat-attention'

// A server works out its chats' phases from their whole events, for the
// desktop that holds it to raise its banners, badge and keep-awake.

function harness(titles: Record<string, string | null> = { 'ws-1': 'Fix the parser' }) {
  const listeners = new Set<(event: ConversationEvent) => void>()
  const session: Partial<ConversationSessionSummary> = { status: 'ready' }
  const feed = createChatAttentionFeed({
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    sessionOf: () => session as ConversationSessionSummary,
    titleOf: (workspaceId) => titles[workspaceId] ?? null,
  })
  let seq = 0
  const send = (type: ConversationEventType, payload?: Record<string, unknown>, workspaceId = 'ws-1') => {
    for (const listener of [...listeners])
      listener({
        type,
        payload,
        id: String(++seq),
        seq,
        sessionId: 's1',
        agentId: 'agent-1',
        workspaceId,
        providerId: 'claude',
        modelId: 'model',
        createdAt: seq,
      } satisfies ConversationEvent)
  }
  return { feed, send, session, listening: () => listeners.size }
}

test('a turn that ends and a question asked are each one move, with the chat’s title', () => {
  const h = harness()
  const heard: StudioChatAttention[] = []
  h.feed((attention) => heard.push(attention))
  h.send('user_message')
  h.send('approval_requested', { requestId: 'r1' })
  h.send('approval_resolved', { requestId: 'r1' })
  h.send('turn_completed')
  assert.deepEqual(
    heard.map(({ phase, previousPhase, turnEnd, title }) => ({ phase, previousPhase, turnEnd, title })),
    [
      { phase: 'thinking', previousPhase: 'idle', turnEnd: false, title: 'Fix the parser' },
      { phase: 'awaiting_input', previousPhase: 'thinking', turnEnd: false, title: 'Fix the parser' },
      { phase: 'thinking', previousPhase: 'awaiting_input', turnEnd: false, title: 'Fix the parser' },
      { phase: 'idle', previousPhase: 'thinking', turnEnd: true, title: 'Fix the parser' },
    ],
  )
  assert.deepEqual(
    { ...heard[3], title: undefined },
    {
      workspaceId: 'ws-1',
      agentId: 'agent-1',
      executionId: 's1',
      phase: 'idle',
      previousPhase: 'thinking',
      event: 'turn_completed',
      turnEnd: true,
      turnFailure: false,
      ts: 4,
      title: undefined,
    },
  )
})

test('what the payload says is heard: a rule’s answer, a steered turn and a stop move nothing that asks for the person', () => {
  const h = harness()
  const heard: StudioChatAttention[] = []
  h.feed((attention) => heard.push(attention))
  h.send('approval_requested', { requestId: 'r1', autoApproved: true })
  h.send('turn_completed', { steered: true })
  h.send('turn_failed', { reason: 'interrupted' })
  assert.deepEqual(
    heard.map(({ phase, turnEnd, turnFailure }) => ({ phase, turnEnd, turnFailure })),
    [{ phase: 'idle', turnEnd: false, turnFailure: true }],
  )
})

test('a turn that ends over background agents says that they still work, and not that the chat is done', () => {
  const h = harness()
  const heard: StudioChatAttention[] = []
  h.feed((attention) => heard.push(attention))
  h.send('turn_started')
  h.session.backgroundAgents = 2
  h.send('turn_completed')
  assert.deepEqual(
    heard.map(({ phase, turnEnd, backgroundWork }) => ({ phase, turnEnd, backgroundWork })),
    [
      { phase: 'thinking', turnEnd: false, backgroundWork: undefined },
      { phase: 'idle', turnEnd: false, backgroundWork: true },
    ],
  )
})

test('a workspace no list shows has no title, and the adapter runs only while someone follows', () => {
  const h = harness({ 'ws-1': '', 'ws-host': null })
  assert.equal(h.listening(), 0)
  const heard: StudioChatAttention[] = []
  const stopFirst = h.feed((attention) => heard.push(attention))
  const stopSecond = h.feed(() => undefined)
  assert.equal(h.listening(), 1, 'one adapter for every follower')
  h.send('turn_completed', undefined, 'ws-host')
  h.send('turn_completed', undefined, 'ws-1')
  assert.deepEqual(
    heard.map((attention) => attention.title),
    [null, ''],
  )
  stopFirst()
  assert.equal(h.listening(), 1)
  stopSecond()
  assert.equal(h.listening(), 0)
})

test('a chat’s title is the one the sidebar lists, and a module’s host has none', () => {
  const workspaces = [
    { id: 'ws-1', name: 'Fix the parser', mode: 'standard' },
    { id: 'ws-2', name: '' },
    { id: 'ws-host', name: 'Scheduler', mode: 'module-host' },
  ]
  assert.equal(listedChatTitle(workspaces, 'ws-1'), 'Fix the parser')
  assert.equal(listedChatTitle(workspaces, 'ws-2'), '')
  assert.equal(listedChatTitle(workspaces, 'ws-host'), null)
  assert.equal(listedChatTitle(workspaces, 'ws-gone'), null)
})
