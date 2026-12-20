import { expect, test } from 'vitest'

import { conversationAgentRuntimePatch, defaultAgent } from '../../../../shared/agent-state'
import type { AgentState } from '../../../../shared/agent-state'
import { turnChatOf } from './useChatTurnReader'

const ROOT = '/Users/dev/projects/parser-kit'
const chat = (id: string, patch: Partial<AgentState> = {}): AgentState => ({
  ...defaultAgent(id),
  ...conversationAgentRuntimePatch('opencode', 'model'),
  ...patch,
})

test('a diff offers the turns of its workspace’s one chat, whichever agent last worked there', () => {
  const workspace = { folderPath: ROOT, agents: { 'chat-1': chat('chat-1') }, lastActiveAgentId: undefined }
  expect(turnChatOf(workspace, ROOT)).toEqual({ root: ROOT, agentId: 'chat-1' })
  // A diff of another repository has no turns of this chat.
  expect(turnChatOf(workspace, '/Users/dev/projects/other')).toBeNull()
})

test('with several chats, the one that last worked there, and none when that is not known', () => {
  const agents = { 'chat-1': chat('chat-1'), 'chat-2': chat('chat-2'), terminal: defaultAgent('terminal') }
  expect(turnChatOf({ folderPath: ROOT, agents, lastActiveAgentId: 'chat-2' }, ROOT)?.agentId).toBe('chat-2')
  expect(turnChatOf({ folderPath: ROOT, agents, lastActiveAgentId: 'terminal' }, ROOT)).toBeNull()
  // A terminal agent beside one chat does not hide the chat's turns.
  const one = { 'chat-1': chat('chat-1'), terminal: defaultAgent('terminal') }
  expect(turnChatOf({ folderPath: ROOT, agents: one, lastActiveAgentId: 'terminal' }, ROOT)?.agentId).toBe('chat-1')
})
