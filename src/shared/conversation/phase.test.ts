import { test } from 'vitest'
import assert from 'node:assert/strict'
import type { ConversationSessionSummary } from '../conversation-runtime'
import {
  conversationSummaryPhase,
  conversationTurnInProgress,
  conversationTurnOpen,
  terminalAgentWorking,
} from './phase'

test('the phase a session reports is read before its status', () => {
  assert.equal(
    conversationSummaryPhase({
      sessionId: 'conversation-1',
      workspaceId: 'workspace-1',
      agentId: 'agent-1',
      providerId: 'provider-1',
      modelId: 'model-1',
      status: 'active',
      phase: 'waiting_for_input',
      createdAt: 1,
      updatedAt: 2,
    }),
    'waiting_for_input',
  )
})

test('background agents keep a finished conversation working', () => {
  const summary = {
    sessionId: 'conversation-1',
    workspaceId: 'workspace-1',
    agentId: 'agent-1',
    providerId: 'provider-1',
    modelId: 'model-1',
    status: 'ready' as const,
    createdAt: 1,
    updatedAt: 2,
  }
  assert.equal(conversationSummaryPhase({ ...summary, phase: 'completed', backgroundAgents: 2 }), 'running')
  assert.equal(conversationSummaryPhase({ ...summary, phase: 'idle', backgroundAgents: 1 }), 'running')
  assert.equal(conversationSummaryPhase({ ...summary, phase: 'completed' }), 'completed')
  // A person still has to answer, whatever the agents are doing.
  assert.equal(
    conversationSummaryPhase({ ...summary, phase: 'waiting_for_approval', backgroundAgents: 1 }),
    'waiting_for_approval',
  )
})

test('a turn is in progress while a chat starts, runs or waits on the person', () => {
  const summary = (status: ConversationSessionSummary['status'], extra: Partial<ConversationSessionSummary> = {}) => ({
    sessionId: 'conversation-1',
    workspaceId: 'workspace-1',
    agentId: 'agent-1',
    providerId: 'provider-1',
    modelId: 'model-1',
    status,
    createdAt: 1,
    updatedAt: 2,
    ...extra,
  })
  assert.equal(conversationTurnInProgress(summary('starting')), true)
  assert.equal(conversationTurnInProgress(summary('active')), true)
  assert.equal(conversationTurnInProgress(summary('awaiting_approval')), true)
  assert.equal(conversationTurnInProgress(summary('ready', { phase: 'waiting_for_input' })), true)
  assert.equal(conversationTurnInProgress(summary('ready', { backgroundAgents: 1 })), true)
  assert.equal(conversationTurnInProgress(summary('ready')), false)
  assert.equal(conversationTurnInProgress(summary('stopped')), false)
  assert.equal(conversationTurnInProgress(summary('failed')), false)
  // A turn open, not the background work a finished one left running.
  assert.equal(conversationTurnOpen(summary('active')), true)
  assert.equal(conversationTurnOpen(summary('awaiting_approval', { phase: 'waiting_for_input' })), true)
  assert.equal(conversationTurnOpen(summary('active', { phase: 'waiting_for_input' })), true)
  // A question that the agent did not wait for stays up after its turn.
  assert.equal(conversationTurnOpen(summary('ready', { phase: 'waiting_for_input' })), false)
  assert.equal(conversationTurnOpen(summary('ready', { backgroundAgents: 1 })), false)
  assert.equal(conversationTurnOpen(summary('ready', { backgroundTasks: [{ taskId: 'm-1', kind: 'monitor' }] })), false)
  assert.equal(conversationTurnOpen(summary('ready')), false)
})

test('an agent terminal is held from being ended mid-turn and while it starts', () => {
  const idle = { kind: 'idle' }
  assert.equal(terminalAgentWorking({ processAlive: true, activity: { kind: 'working' } }), true)
  // At rest by its activity, but its first message may be on its way to it.
  assert.equal(terminalAgentWorking({ processAlive: true, activity: idle, agentState: { phase: 'starting' } }), true)
  assert.equal(terminalAgentWorking({ processAlive: true, activity: idle, agentState: { phase: 'stalled' } }), false)
  assert.equal(terminalAgentWorking({ processAlive: false, agentState: { phase: 'starting' } }), false)
})
