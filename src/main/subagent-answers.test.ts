import { expect, test } from 'vitest'

import type { ConversationSubagentAnsweredPayload } from '../../packages/conversation-protocol/src/events'
import type { AgentState } from '../shared/agent-state'
import type { ConversationEvent } from '../shared/conversation-runtime'
import { createSubagentAnswers } from './subagent-answers'

const QUESTIONS = [
  { question: 'Which provider?', multiSelect: false, allowFreeText: true, options: [{ label: 'Stripe' }] },
]

function setUp(before?: () => Promise<ConversationEvent[]>) {
  let tell: (event: ConversationEvent) => void = () => undefined
  const kept: { parent: { workspaceId: string; agentId: string }; answered: ConversationSubagentAnsweredPayload }[] = []
  const agents: Record<string, Partial<AgentState>> = {
    main: { name: 'Storefront' },
    pay: { name: 'Choose a provider', subagentOf: { agentId: 'main', startedAt: 1, task: '' } },
  }
  createSubagentAnswers({
    onEvent: (listener) => {
      tell = listener
      return () => undefined
    },
    agentOf: ({ agentId }) => agents[agentId] as AgentState | undefined,
    ...(before ? { before } : {}),
    keep: (parent, answered) => void kept.push({ parent, answered }),
  })
  const say = (agentId: string, type: ConversationEvent['type'], payload: Record<string, unknown>) =>
    tell({ workspaceId: 'w', agentId, providerId: 'codex', type, payload } as ConversationEvent)
  return { kept, say }
}

test('a thread’s question is kept with its answer in the chat that started the thread', () => {
  const { kept, say } = setUp()
  say('pay', 'approval_requested', { requestId: 'r1', kind: 'question', questions: QUESTIONS })
  expect(kept).toEqual([])
  say('pay', 'approval_resolved', { requestId: 'r1', approved: true, answers: { 'Which provider?': 'Stripe' } })
  expect(kept).toEqual([
    {
      parent: { workspaceId: 'w', agentId: 'main' },
      answered: {
        subagentId: 'pay',
        name: 'Choose a provider',
        providerId: 'codex',
        requestId: 'r1',
        approved: true,
        questions: QUESTIONS,
        answers: { 'Which provider?': 'Stripe' },
      },
    },
  ])
})

test('an approval is kept as what it was for', () => {
  const { kept, say } = setUp()
  say('pay', 'approval_requested', { requestId: 'r2', kind: 'tool', summary: 'Run npm publish' })
  say('pay', 'approval_resolved', { requestId: 'r2', approved: false })
  expect(kept[0]?.answered).toMatchObject({ summary: 'Run npm publish', approved: false })
})

test('nothing is kept of a request nobody answered, or of one in a chat that is no sub-agent', () => {
  const { kept, say } = setUp()
  say('pay', 'approval_requested', { requestId: 'r3', kind: 'question', questions: QUESTIONS })
  say('pay', 'approval_resolved', { requestId: 'r3', approved: false, cancelled: true })
  say('pay', 'approval_requested', { requestId: 'r4', kind: 'tool', summary: 'Read a file' })
  say('pay', 'approval_resolved', { requestId: 'r4', approved: true, autoApproved: true })
  say('main', 'approval_requested', { requestId: 'r5', kind: 'question', questions: QUESTIONS })
  say('main', 'approval_resolved', { requestId: 'r5', approved: true })
  expect(kept).toEqual([])
})

test('a question that the thread did not wait for is kept when it is answered after the turn', () => {
  const { kept, say } = setUp()
  const ask = (requestId: string, turnId: string) =>
    say('pay', 'approval_requested', { requestId, turnId, kind: 'question', blocking: false, questions: QUESTIONS })
  ask('r6', 't1')
  say('pay', 'turn_completed', { turnId: 't1' })
  // A turn that failed takes its own questions with it, and leaves the older one.
  ask('r7', 't2')
  say('pay', 'turn_failed', { turnId: 't2' })
  say('pay', 'approval_resolved', { requestId: 'r7', approved: true, answers: { 'Which provider?': 'Adyen' } })
  say('pay', 'approval_resolved', { requestId: 'r6', approved: true, answers: { 'Which provider?': 'Stripe' } })
  expect(kept.map(({ answered }) => [answered.requestId, answered.answers])).toEqual([
    ['r6', { 'Which provider?': 'Stripe' }],
  ])
})

test('a question asked before a restart is kept with its answer, from the thread’s log', async () => {
  const log: ConversationEvent[] = []
  let reads = 0
  const { kept, say } = setUp(async () => {
    reads += 1
    return log
  })
  const past = (type: ConversationEvent['type'], payload: Record<string, unknown>) =>
    log.push({ workspaceId: 'w', agentId: 'pay', providerId: 'codex', type, payload } as ConversationEvent)
  const ask = (requestId: string, turnId: string) =>
    past('approval_requested', { requestId, turnId, kind: 'question', blocking: false, questions: QUESTIONS })
  ask('r8', 't1')
  past('turn_completed', { turnId: 't1' })
  ask('r9', 't2')
  past('turn_failed', { turnId: 't2' })
  // This server started here. The log holds each answer by the time that it is told.
  for (const requestId of ['r8', 'r9']) {
    const answer = { requestId, approved: true, answers: { 'Which provider?': 'Stripe' } }
    past('approval_resolved', answer)
    say('pay', 'approval_resolved', answer)
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(kept.map(({ answered }) => [answered.requestId, answered.questions, answered.answers])).toEqual([
    ['r8', QUESTIONS, { 'Which provider?': 'Stripe' }],
  ])
  expect(reads).toBe(2)

  // One that was heard being asked needs no log.
  say('pay', 'approval_requested', { requestId: 'r10', kind: 'question', questions: QUESTIONS })
  say('pay', 'approval_resolved', { requestId: 'r10', approved: true })
  expect(kept).toHaveLength(2)
  expect(reads).toBe(2)
})
