import { describe, expect, test } from 'vitest'

import { copy } from '../../../../../shared/copy'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'
import { deriveConversationTimelineRows } from './conversationTimeline'
import { dogReplyParts, dogStepLabel, dogThreadRows } from './dogThread'

const t = copy.panels.agentChat.dogThread

const user = (id: string, text: string, studio = false): TranscriptEntry => ({
  kind: 'user',
  id,
  text,
  ...(studio ? { origin: { kind: 'studio' as const, reason: 'agent-notice' as const } } : {}),
})

const turn = (
  turnId: string,
  text: string,
  extra: Partial<Extract<TranscriptEntry, { kind: 'assistant' }>> = {},
): Extract<TranscriptEntry, { kind: 'assistant' }> => ({
  kind: 'assistant',
  turnId,
  text,
  reasoning: '',
  status: 'complete',
  ...extra,
})

const tool = (
  id: string,
  turnId: string,
  name: string,
  extra: Partial<TranscriptToolEntry> = {},
): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId,
  name,
  status: 'done',
  ...extra,
})

const surfaceShow = (id: string, turnId: string) =>
  tool(id, turnId, 'mcp__sprintengine-studio__surface_show', { input: { surfaceId: 'srf_1', components: [] } })

describe('dogThreadRows', () => {
  test('keeps the two people talking and leaves out his work', () => {
    const entries: TranscriptEntry[] = [
      user('u1', 'What is running?'),
      turn('t1', 'Two agents are at work.', {
        reasoning: 'Let me look.',
        intermediateText: [{ text: 'Checking.', beforeToolUseId: 'a' }],
      }),
      tool('a', 't1', 'mcp__sprintengine-studio__agent_status'),
      tool('b', 't1', 'Read'),
      user('n1', 'An agent finished.', true),
      user(
        'm1',
        '[Sent by the agent in "Fix login" (workspaceId w1, agentId a1) through BuildDog, not by the person.]\n\nAre you there?',
      ),
      // A turn that only worked, with nothing to say, is left out.
      turn('t2', ''),
      tool('c', 't2', 'Bash'),
      { kind: 'compaction', id: 'k1' } as TranscriptEntry,
      user('u2', 'Thanks'),
    ]
    const rows = dogThreadRows(deriveConversationTimelineRows(entries, false))
    expect(rows.map((row) => row.id)).toEqual(['user:u1', 'assistant:t1', 'user:u2'])
  })

  test('keeps a turn that showed a card, one that failed and one that was stopped', () => {
    const entries: TranscriptEntry[] = [
      turn('t1', ''),
      surfaceShow('s', 't1'),
      turn('t2', '', { status: 'failed', failureReason: 'boom' }),
      turn('t3', '', { status: 'interrupted' }),
    ]
    const rows = dogThreadRows(deriveConversationTimelineRows(entries, false))
    expect(rows.map((row) => row.id)).toEqual(['assistant:t1', 'assistant:t2', 'assistant:t3'])
  })

  test('says what he is doing now in a single line, and nothing once his turn is over', () => {
    const working: TranscriptEntry[] = [
      user('u1', 'Find the failing test'),
      turn('t1', '', { status: 'streaming' }),
      tool('a', 't1', 'Read', { status: 'running' }),
    ]
    const rows = dogThreadRows(deriveConversationTimelineRows(working, true))
    expect(rows.filter((row) => row.kind === 'working').map((row) => row.kind === 'working' && row.label)).toEqual([
      t.readingFiles,
    ])

    const thinking = dogThreadRows(
      deriveConversationTimelineRows([user('u1', 'Hi'), turn('t1', '', { status: 'streaming' })], true),
    )
    expect(thinking.at(-1)).toMatchObject({ kind: 'working', label: t.thinking })

    const done = dogThreadRows(deriveConversationTimelineRows([user('u1', 'Hi'), turn('t1', 'Hello')], false))
    expect(done.some((row) => row.kind === 'working')).toBe(false)
  })

  test('keeps the same working row while nothing about it changes', () => {
    const entries: TranscriptEntry[] = [
      turn('t1', '', { status: 'streaming' }),
      tool('a', 't1', 'Bash', { status: 'running' }),
    ]
    const first = deriveConversationTimelineRows(entries, true)
    const again = deriveConversationTimelineRows(entries, true, first)
    expect(dogThreadRows(again).at(-1)).toBe(dogThreadRows(first).at(-1))
  })
})

describe('dogReplyParts', () => {
  test('his words and his cards in the order that they came, with no other step', () => {
    const entry = turn('t1', 'Pick one above.', {
      intermediateText: [
        { text: 'Looking now.', beforeToolUseId: 'a' },
        { text: 'Here are the options:', beforeToolUseId: 's' },
      ],
    })
    const tools = [tool('a', 't1', 'Grep'), surfaceShow('s', 't1')]
    expect(dogReplyParts(entry, tools)).toEqual([
      { kind: 'text', key: 'a:0', text: 'Looking now.' },
      { kind: 'text', key: 's:0', text: 'Here are the options:' },
      { kind: 'card', tool: tools[1] },
    ])
  })
})

describe('dogStepLabel', () => {
  test.each([
    ['Read', t.readingFiles],
    ['Glob', t.readingFiles],
    ['Grep', t.searchingFiles],
    ['Edit', t.editingFiles],
    ['Bash', t.runningACommand],
    ['WebSearch', t.searchingTheWeb],
    ['Task', t.checkingAgents],
    ['TodoWrite', t.planning],
    ['mcp__sprintengine-studio__agent_launch', t.checkingAgents],
    ['mcp__sprintengine-studio__conversation_read', t.checkingAgents],
    ['sprintengine-studio.subagent_status', t.checkingAgents],
    ['mcp__sprintengine-studio__schedule_list', t.checkingBuildDog],
    ['mcp__other-server__lookup', t.working],
    ['SomethingNew', t.working],
  ])('%s reads as %s', (name, label) => {
    expect(dogStepLabel(tool('x', 't1', name, { status: 'running' }))).toBe(label)
  })

  test('a BuildDog tool named beside its server reads as one', () => {
    expect(dogStepLabel(tool('x', 't1', 'agent_status', { serverName: 'sprintengine-studio' }))).toBe(t.checkingAgents)
  })

  test('a question that he drew waits on the person', () => {
    const ask = tool('x', 't1', 'mcp__sprintengine-studio__surface_ask', {
      status: 'running',
      input: { surfaceId: 'srf_1', components: [] },
    })
    expect(dogStepLabel(ask)).toBe(t.waitingForYou)
  })
})
