import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import type { RemoteConversation, RemoteSessionRow } from '../otherMachines/remoteSessionsModel'
import { conversationFinishedAt, conversationLineText } from './conversationLines'
import { listedAgentsByChat, withListedAgents } from './restingChats'

// A chat's line after its session is gone (the app restarted, or the chat
// moved to another agent and back): what this computer's own list says of it.

const agent = (extra: Partial<RemoteSessionRow> = {}) =>
  ({
    sessionId: 'listed-1',
    remoteAgentId: 'agent-1',
    workspaceId: 'chat-1',
    title: 'Lexer',
    providerId: 'claude',
    modelId: 'opus',
    phase: 'completed',
    replyPreview: 'The lexer keeps offsets now.',
    lastTurnEndedAt: 5_000,
    ...extra,
  }) as RemoteSessionRow

const chat = (agents: RemoteSessionRow[], route: string = WINDOW_STUDIO_ROUTE) =>
  ({ route, workspaceId: 'chat-1', agents }) as RemoteConversation

const session = (extra: Partial<ConversationSessionSummary> = {}): ConversationSessionSummary => ({
  sessionId: 'live-1',
  workspaceId: 'chat-1',
  agentId: 'agent-1',
  providerId: 'claude',
  modelId: 'opus',
  status: 'ready',
  createdAt: 1,
  updatedAt: 9_000,
  ...extra,
})

const listedOf = (...agents: RemoteSessionRow[]) => listedAgentsByChat([chat(agents)], null).get('chat-1') ?? []

test('a chat with no session keeps its last reply and when it finished', () => {
  const [line, ...others] = withListedAgents([], listedOf(agent()))
  assert.ok(line)
  assert.equal(others.length, 0)
  assert.equal(conversationLineText(line), 'The lexer keeps offsets now.')
  assert.equal(conversationFinishedAt(line), 5_000)
})

test('a turn that the restart cut short does not read as still working', () => {
  const [line] = withListedAgents([], listedOf(agent({ phase: 'running' })))
  assert.ok(line)
  assert.equal(conversationLineText(line), 'The lexer keeps offsets now.')
  assert.equal(conversationFinishedAt(line), 5_000)
})

test('an agent that has said nothing has no line, and one that failed says so', () => {
  assert.deepEqual(listedOf(agent({ replyPreview: null })), [])
  const [failed] = listedOf(agent({ replyPreview: null, phase: 'failed' }))
  assert.ok(failed)
  assert.equal(conversationLineText(failed), 'Failed')
})

test('an agent whose question still waits for an answer says so, with or without a reply', () => {
  for (const replyPreview of [null, 'The lexer keeps offsets now.']) {
    const [asking] = listedOf(agent({ replyPreview, phase: 'waiting_for_input' }))
    assert.ok(asking)
    assert.equal(asking.phase, 'waiting_for_input')
    assert.equal(conversationLineText(asking), 'Asked a question')
  }
})

test('a session says its chat first: the list fills in only a reply that it has not said', () => {
  const listed = listedOf(agent(), agent({ sessionId: 'listed-2', remoteAgentId: 'agent-2', replyPreview: 'Second.' }))
  const fresh = withListedAgents([session({ lastAssistantText: 'Newer.' })], listed)
  assert.deepEqual(
    fresh.map((line) => [line.agentId, line.lastAssistantText]),
    [
      ['agent-1', 'Newer.'],
      ['agent-2', 'Second.'],
    ],
  )
  assert.equal(withListedAgents([session()], listed)[0]!.lastAssistantText, 'The lexer keeps offsets now.')
  assert.equal(
    withListedAgents([session({ lastAssistantText: '' })], listed)[0]!.lastAssistantText,
    '',
    'written to since: the old reply does not come back',
  )
})

test('only this computer’s chats, and the same array while they say the same', () => {
  assert.equal(listedAgentsByChat([chat([agent()], 'ssh:build-box')], null).size, 0)
  const first = listedAgentsByChat([chat([agent()])], null)
  assert.equal(listedAgentsByChat([chat([agent()])], first).get('chat-1'), first.get('chat-1'))
  assert.notEqual(
    listedAgentsByChat([chat([agent({ replyPreview: 'Moved on.' })])], first).get('chat-1'),
    first.get('chat-1'),
  )
})
