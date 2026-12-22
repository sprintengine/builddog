import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { AgentState } from '../shared/agent-state'
import type { ConversationSessionSummary } from '../shared/conversation-runtime'
import { createSubagentSignIns, type SubagentSignInDeps } from './subagent-sign-in'

const WORKSPACE = 'ws-1'
const PARENT = 'agent-parent'
const SIGNED_OUT = { kind: 'auth_expired' as const, retryable: false }
const chat = (agentId: string) => ({ workspaceId: WORKSPACE, agentId })

function waiting(cli = 'codex', over: Partial<AgentState> = {}): AgentState {
  return {
    cli,
    subagentOf: { agentId: PARENT, startedAt: 1, task: 'Review' },
    subagentEnd: { at: 100, status: 'failed', error: 'Not signed in.', failure: SIGNED_OUT },
    ...over,
  } as AgentState
}

function harness(agents: Record<string, AgentState>, over: Partial<SubagentSignInDeps> = {}) {
  const sent: { agentId: string; message: string; commandId: string }[] = []
  const failed: { agentId: string; message: string; task?: string }[] = []
  const signIns = createSubagentSignIns({
    agentsOf: (workspaceId) => (workspaceId === WORKSPACE ? agents : null),
    session: ({ agentId }) => ({ sessionId: `conv-${agentId}`, status: 'ready' }) as ConversationSessionSummary,
    cliOf: (agent) => agent.cli ?? null,
    setupOf: () => 'own',
    lastMessage: async () => 'Review the change',
    rest: async () => undefined,
    beginRound: ({ agentId }) => {
      const agent = agents[agentId]
      if (!agent?.subagentEnd) return null
      const { subagentEnd: _ended, ...rest } = agent
      agents[agentId] = { ...rest, subagentRound: { n: 2, startedAt: 200 } } as AgentState
      return 200
    },
    send: async ({ agentId }, message, commandId) => {
      sent.push({ agentId, message, commandId })
      return { ok: true }
    },
    fail: ({ agentId }, message, { task }) => void failed.push({ agentId, message, task }),
    log: () => undefined,
    ...over,
  })
  return { signIns, sent, failed }
}

test('two windows that both finish a sign-in start the task once', async () => {
  const h = harness({ [PARENT]: { cli: 'claude-code' } as AgentState, a: waiting() })
  await Promise.all([h.signIns.signedIn(chat('a')), h.signIns.signedIn(chat('a'))])
  await h.signIns.signedIn(chat('a'))
  assert.deepEqual(
    h.sent.map(({ agentId, message }) => [agentId, message]),
    [['a', 'Review the change']],
  )
})

test('one sign-in serves every sub-agent of the parent that waits for that CLI, and no other', async () => {
  const h = harness({
    [PARENT]: { cli: 'claude-code' } as AgentState,
    a: waiting(),
    b: waiting('codex', {
      subagentEnd: { at: 100, status: 'failed', failure: SIGNED_OUT, unsentTask: 'Never sent' },
    } as Partial<AgentState>),
    grok: waiting('grok'),
    crashed: waiting('codex', { subagentEnd: { at: 100, status: 'failed', error: 'Crashed.' } }),
    elsewhere: waiting('codex', { subagentOf: { agentId: 'another', startedAt: 1 } }),
  })
  await h.signIns.signedIn(chat('a'))
  assert.deepEqual(h.sent.map(({ agentId, message }) => `${agentId}: ${message}`).sort(), [
    'a: Review the change',
    'b: Never sent',
  ])
  assert.notEqual(h.sent[0]!.commandId, h.sent[1]!.commandId, 'two sends, though both ended at the same moment')
})

test('a sub-agent that was stopped, given another task or deleted while the task was read is left alone', async () => {
  const cases: ((agents: Record<string, AgentState>) => void)[] = [
    (agents) => {
      agents.a = waiting('codex', { subagentEnd: { at: 100, status: 'failed', error: 'Not signed in.' } })
    },
    (agents) => {
      agents.a = waiting('codex', { subagentEnd: undefined, subagentRound: { n: 2, startedAt: 150 } })
    },
    (agents) => {
      delete agents.a
    },
  ]
  for (const change of cases) {
    const agents: Record<string, AgentState> = { [PARENT]: { cli: 'claude-code' } as AgentState, a: waiting() }
    const h = harness(agents, {
      lastMessage: async () => {
        change(agents)
        return 'Review the change'
      },
    })
    await h.signIns.signedIn(chat('a'))
    assert.deepEqual(h.sent, [])
  }
})

test('a person who has written to it since has moved it on', async () => {
  const h = harness(
    { [PARENT]: { cli: 'claude-code' } as AgentState, a: waiting() },
    { session: () => ({ sessionId: 's', status: 'ready', lastUserMessageAt: 101 }) as ConversationSessionSummary },
  )
  await h.signIns.signedIn(chat('a'))
  assert.deepEqual(h.sent, [])
})

test('a task that is refused again ends the round, and is kept where the chat does not have it', async () => {
  const end = { at: 100, status: 'failed' as const, failure: SIGNED_OUT }
  const refused = async (agent: AgentState) => {
    const h = harness(
      { [PARENT]: { cli: 'claude-code' } as AgentState, a: agent },
      { send: async () => ({ ok: false, message: 'Still not signed in.', failure: SIGNED_OUT }) },
    )
    await h.signIns.signedIn(chat('a'))
    return h.failed.map(({ task }) => task)
  }
  assert.deepEqual(await refused(waiting('codex', { subagentEnd: { ...end, unsentTask: 'Never sent' } })), [
    'Never sent',
  ])
  assert.deepEqual(await refused(waiting()), [undefined])
})
