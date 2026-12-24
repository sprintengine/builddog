import { describe, expect, test } from 'vitest'

import { copy } from '../../../../../shared/copy'
import type { TranscriptEntry, TranscriptToolEntry } from './conversationProjection'
import { deriveConversationTimelineRows } from './conversationTimeline'
import {
  LONG_STEP_MS,
  residentLineFor,
  residentReplyParts,
  residentStatusLine,
  residentStepActivity,
  residentThreadRows,
  type ResidentWorkingRow,
} from './residentThread'

const t = copy.panels.agentChat.residentThread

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
  tool(id, turnId, 'mcp__builddog__surface_show', { input: { surfaceId: 'srf_1', components: [] } })

describe('residentThreadRows', () => {
  test('keeps the two people talking and leaves out its work', () => {
    const entries: TranscriptEntry[] = [
      user('u1', 'What is running?'),
      turn('t1', 'Two agents are at work.', {
        reasoning: 'Let me look.',
        intermediateText: [{ text: 'Checking.', beforeToolUseId: 'a' }],
      }),
      tool('a', 't1', 'mcp__builddog__agent_status'),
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
    const rows = residentThreadRows(deriveConversationTimelineRows(entries, false))
    expect(rows.map((row) => row.id)).toEqual(['user:u1', 'assistant:t1', 'user:u2'])
  })

  test('keeps a turn that showed a card, one that failed and one that was stopped', () => {
    const entries: TranscriptEntry[] = [
      turn('t1', ''),
      surfaceShow('s', 't1'),
      turn('t2', '', { status: 'failed', failureReason: 'boom' }),
      turn('t3', '', { status: 'interrupted' }),
    ]
    const rows = residentThreadRows(deriveConversationTimelineRows(entries, false))
    expect(rows.map((row) => row.id)).toEqual(['assistant:t1', 'assistant:t2', 'assistant:t3'])
  })

  test('says what it is doing now in a single line, and nothing once its turn is over', () => {
    const working: TranscriptEntry[] = [
      user('u1', 'Find the failing test'),
      turn('t1', '', { status: 'streaming' }),
      tool('a', 't1', 'Read', { status: 'running' }),
    ]
    const rows = residentThreadRows(deriveConversationTimelineRows(working, true))
    const lines = rows.flatMap((row) => (row.kind === 'working' ? [row.label] : []))
    expect(lines).toHaveLength(1)
    expect(t.readingFiles).toContain(lines[0])

    const thinking = residentThreadRows(
      deriveConversationTimelineRows([user('u1', 'Hi'), turn('t1', '', { status: 'streaming' })], true),
    )
    const last = thinking.at(-1)
    expect(last?.kind).toBe('working')
    expect(t.thinking).toContain(last?.kind === 'working' ? last.label : null)

    const done = residentThreadRows(deriveConversationTimelineRows([user('u1', 'Hi'), turn('t1', 'Hello')], false))
    expect(done.some((row) => row.kind === 'working')).toBe(false)
  })

  test('keeps the same working row while nothing about it changes', () => {
    const entries: TranscriptEntry[] = [
      turn('t1', '', { status: 'streaming' }),
      tool('a', 't1', 'Bash', { status: 'running' }),
    ]
    const first = deriveConversationTimelineRows(entries, true)
    const again = deriveConversationTimelineRows(entries, true, first)
    expect(residentThreadRows(again).at(-1)).toBe(residentThreadRows(first).at(-1))
  })
})

describe('residentReplyParts', () => {
  test('its words and its cards in the order that they came, with no other step', () => {
    const entry = turn('t1', 'Pick one above.', {
      intermediateText: [
        { text: 'Looking now.', beforeToolUseId: 'a' },
        { text: 'Here are the options:', beforeToolUseId: 's' },
      ],
    })
    const tools = [tool('a', 't1', 'Grep'), surfaceShow('s', 't1')]
    expect(residentReplyParts(entry, tools)).toEqual([
      { kind: 'text', key: 'a:0', text: 'Looking now.' },
      { kind: 'text', key: 's:0', text: 'Here are the options:' },
      { kind: 'card', tool: tools[1] },
    ])
  })
})

describe('residentStepActivity', () => {
  test.each([
    ['Read', 'readingFiles'],
    ['Glob', 'readingFiles'],
    ['Grep', 'searchingFiles'],
    ['Edit', 'editingFiles'],
    ['Bash', 'runningACommand'],
    ['WebSearch', 'searchingTheWeb'],
    ['Task', 'checkingAgents'],
    ['TodoWrite', 'planning'],
    ['mcp__builddog__agent_launch', 'checkingAgents'],
    ['mcp__builddog__conversation_read', 'checkingAgents'],
    ['builddog.subagent_status', 'checkingAgents'],
    ['mcp__builddog__schedule_list', 'checkingBuildDog'],
    ['mcp__other-server__lookup', 'working'],
    ['SomethingNew', 'working'],
  ] as const)('%s reads as %s', (name, activity) => {
    expect(residentStepActivity(tool('x', 't1', name, { status: 'running' }))).toBe(activity)
  })

  test('a BuildDog tool named beside its server reads as one', () => {
    expect(residentStepActivity(tool('x', 't1', 'agent_status', { serverName: 'builddog' }))).toBe('checkingAgents')
  })

  test('a question that it drew waits on the person', () => {
    const ask = tool('x', 't1', 'mcp__builddog__surface_ask', {
      status: 'running',
      input: { surfaceId: 'srf_1', components: [] },
    })
    expect(residentStepActivity(ask)).toBe('waitingForYou')
  })
})

describe('residentStatusLine', () => {
  const streaming = (tools: TranscriptToolEntry[], startedAt = 1_000) => ({
    entry: turn('t1', '', { status: 'streaming', startedAt }),
    tools,
  })

  test('a step keeps its line, and the line comes from the list for its kind', () => {
    const read = streaming([tool('a', 't1', 'Read', { status: 'running', startedAt: 5_000 })])
    const first = residentStatusLine('tool', read)
    expect(t.readingFiles).toContain(first.label)
    expect(residentStatusLine('tool', read)).toEqual(first)
    expect(residentStatusLine('tool', { ...read, tools: [...read.tools] }).label).toBe(first.label)
  })

  test('the line is chosen by the step id, and every line in a list is used', () => {
    expect(residentLineFor(t.thinking, 'step-1')).toBe(residentLineFor(t.thinking, 'step-1'))
    const used = new Set(Array.from({ length: 50 }, (_, index) => residentLineFor(t.thinking, `step-${index}`)))
    expect([...used].sort()).toEqual([...t.thinking].sort())
  })

  test('a tool step turns into a long one 30 seconds after it started', () => {
    const line = residentStatusLine(
      'tool',
      streaming([tool('a', 't1', 'Bash', { status: 'running', startedAt: 5_000 })]),
    )
    expect(line.long?.at).toBe(5_000 + LONG_STEP_MS)
    expect(t.longStep).toContain(line.long?.label)
  })

  test('thinking counts from the end of the last step, else from the start of the turn', () => {
    expect(residentStatusLine('thinking', streaming([], 2_000)).long?.at).toBe(2_000 + LONG_STEP_MS)
    const afterStep = streaming([tool('a', 't1', 'Read', { completedAt: 9_000 })], 2_000)
    expect(residentStatusLine('thinking', afterStep).long?.at).toBe(9_000 + LONG_STEP_MS)
    // Each stretch of thinking between two steps is a step of its own.
    expect(residentLineFor(t.thinking, 't1:thinking:1')).toBe(residentStatusLine('thinking', afterStep).label)
  })

  test('waiting on the person, typing, and a step with no start never run long', () => {
    const ask = tool('x', 't1', 'mcp__builddog__surface_ask', {
      status: 'running',
      startedAt: 5_000,
      input: { surfaceId: 'srf_1', components: [] },
    })
    const waiting = residentStatusLine('tool', streaming([ask]))
    expect(t.waitingForYou).toContain(waiting.label)
    expect(waiting.long).toBeUndefined()
    const typing = residentStatusLine('responding', streaming([]))
    expect(t.typing).toContain(typing.label)
    expect(typing.long).toBeUndefined()
    expect(residentStatusLine('tool', streaming([tool('a', 't1', 'Bash', { status: 'running' })])).long).toBeUndefined()
  })

  test('a turn that has only just started thinks on its own turn, before it has a row', () => {
    // The previous turn is done; the new one has started but has nothing to show yet.
    const previous = { entry: turn('t0', 'Hello'), tools: [tool('a', 't0', 'Read')] }
    const gap = residentStatusLine('thinking', previous, { turnId: 't1', startedAt: 20_000 })
    expect(gap.label).toBe(residentLineFor(t.thinking, 't1:thinking:0'))
    expect(gap.long?.at).toBe(20_000 + LONG_STEP_MS)
    // Once the turn has a row, the line and its clock stay the same.
    const later = residentStatusLine('thinking', streaming([], 20_000), { turnId: 't1', startedAt: 20_000 })
    expect(later).toEqual(gap)
  })

  test('the thread carries the long line on its working row', () => {
    const entries: TranscriptEntry[] = [
      turn('t1', '', { status: 'streaming', startedAt: 1_000 }),
      tool('a', 't1', 'Bash', { status: 'running', startedAt: 4_000 }),
    ]
    const row = residentThreadRows(deriveConversationTimelineRows(entries, true)).at(-1) as ResidentWorkingRow
    expect(row.kind).toBe('working')
    expect(t.runningACommand).toContain(row.label)
    expect(row.long?.at).toBe(4_000 + LONG_STEP_MS)
  })
})
