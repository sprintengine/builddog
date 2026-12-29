import { expect, test } from 'vitest'

import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import { readChatGlance, type ChatGlanceDeps } from './chat-glance'

// What a link to a chat, or to a sub-agent's chat, shows before it is opened.

const conversation = { providerId: 'claude-agent', modelId: 'opus' }
const agents = {
  top: { name: 'Gael', conversation },
  child: {
    name: 'Speed up product images',
    conversation: { providerId: 'codex', modelId: 'sol' },
    subagentOf: { agentId: 'top', startedAt: 1_000, task: 'Make smaller sizes' },
  },
}

let seq = 0
const event = (type: string, payload: Record<string, unknown>, at: number): ConversationEvent =>
  ({
    id: `e${++seq}`,
    seq,
    sessionId: 's',
    workspaceId: 'ws',
    agentId: 'child',
    providerId: 'codex',
    modelId: 'sol',
    type,
    createdAt: at,
    payload,
  }) as ConversationEvent

const todo = (status: string[], at: number): ConversationEvent[] => [
  event('turn_started', { turnId: 't1' }, at - 10),
  event(
    'tool_started',
    {
      turnId: 't1',
      toolUseId: `todo-${at}`,
      name: 'TodoWrite',
      input: { todos: status.map((each, index) => ({ content: `Step ${index}`, status: each })) },
    },
    at,
  ),
]

function deps(over: {
  events?: ConversationEvent[]
  session?: Partial<ConversationSessionSummary>
  agents?: Record<string, unknown>
}): ChatGlanceDeps {
  return {
    chatOf: (id) => (id === 'ws' ? { name: 'Storefront', agents: (over.agents ?? agents) as never } : null),
    sessionsOf: () => (over.session ? [{ updatedAt: 1, ...over.session } as ConversationSessionSummary] : []),
    keyOf: (workspaceId, agentId) => ({ workspaceRoot: '/repo', workspaceId, agentId }),
    runtime: {
      readConversationSync: async () => ({
        ok: true,
        kind: 'events',
        events: over.events ?? [],
        head: 0,
        generation: 'g',
      }),
      listThreads: async () => ({
        ok: true,
        threads: [
          { agentId: 'top', createdAt: 1, title: 'First' },
          { agentId: 'second', createdAt: 2, title: 'Look at the tests' },
        ] as never,
      }),
    },
  }
}

test('a sub-agent at work says its name, how far its list is and when it last did something', async () => {
  const glance = await readChatGlance(
    deps({
      events: todo(['completed', 'completed', 'in_progress', 'pending'], 5_000),
      session: { status: 'active', phase: 'running' },
    }),
    { workspaceId: 'ws', agentId: 'child' },
  )
  expect(glance).toEqual({
    agentId: 'child',
    title: 'Speed up product images',
    providerId: 'codex',
    state: 'working',
    tasks: { completed: 2, total: 4 },
    activityAt: 5_000,
  })
})

test('a sub-agent that ended says how it ended', async () => {
  const ended = { ...agents.child, subagentEnd: { at: 9_000, status: 'completed' as const } }
  const glance = await readChatGlance(deps({ agents: { ...agents, child: ended } }), {
    workspaceId: 'ws',
    agentId: 'child',
  })
  expect(glance).toMatchObject({ state: 'done', activityAt: 9_000 })
  expect(glance).not.toHaveProperty('tasks')
})

test('a link with no agent is to the chat, by its title, and a chat at rest is idle', async () => {
  expect(await readChatGlance(deps({}), { workspaceId: 'ws' })).toEqual({
    agentId: 'top',
    title: 'Storefront',
    providerId: 'claude-agent',
    state: 'idle',
  })
  const waiting = deps({ session: { status: 'awaiting_approval', phase: 'waiting_for_approval' } })
  expect(await readChatGlance(waiting, { workspaceId: 'ws' })).toMatchObject({ state: 'needs_input' })
})

test('a second agent of a chat goes by its own first message, as its tab does', async () => {
  const two = deps({ agents: { ...agents, second: { name: 'Mira', conversation } } })
  expect(await readChatGlance(two, { workspaceId: 'ws', agentId: 'second' })).toMatchObject({
    title: 'Look at the tests',
  })
})

test('a chat or an agent that is not here has no glance', async () => {
  expect(await readChatGlance(deps({}), { workspaceId: 'gone' })).toBeNull()
  expect(await readChatGlance(deps({}), { workspaceId: 'ws', agentId: 'gone' })).toBeNull()
  expect(await readChatGlance(deps({}), { workspaceId: 'ws', agentId: 'constructor' })).toBeNull()
})
