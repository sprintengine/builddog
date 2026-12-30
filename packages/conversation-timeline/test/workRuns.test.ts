import { expect, test } from 'vitest'

import type { TranscriptEntry, TranscriptToolEntry } from '../src/conversationProjection.js'
import { runningStepWords } from '../src/stepOutcome.js'
import { atWork, foldWork, placeOfWork, thinkingTime, turnWork, workingRunId, type WorkBlock } from '../src/workRuns.js'

type Assistant = Extract<TranscriptEntry, { kind: 'assistant' }>

const tool = (id: string, over: Partial<TranscriptToolEntry> = {}): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId: 't',
  name: 'Read',
  status: 'done',
  ...over,
})
const turn = (over: Partial<Assistant> = {}): Assistant => ({
  kind: 'assistant',
  turnId: 't',
  text: '',
  reasoning: '',
  status: 'streaming',
  ...over,
})
const blocksOf = (entry: Assistant, tools: TranscriptToolEntry[]) =>
  foldWork(turnWork(entry, tools, atWork(entry)), placeOfWork)
const shape = (blocks: WorkBlock<TranscriptToolEntry>[]) =>
  blocks.map((block) => {
    if (block.kind === 'words') return `says ${block.text}`
    if (block.kind === 'run')
      return block.items.map((item) => (item.kind === 'thought' ? `(${item.thought.text})` : item.id)).join('+')
    return `${block.kind} ${block.kind === 'reads' ? block.steps.map((step) => step.id).join('+') : block.step.id}`
  })

test('thoughts and steps between two pieces of the agent’s words are one run, in order', () => {
  const entry = turn({
    status: 'complete',
    text: 'Done.',
    reasoning: 'All green.',
    reasoningSegments: [
      { text: 'Look first.', beforeToolUseId: 'a' },
      { text: 'Now run it.', beforeToolUseId: 'c' },
    ],
    intermediateText: [{ text: 'Running the tests.', beforeToolUseId: 'd' }],
  })
  expect(shape(blocksOf(entry, [tool('a'), tool('b'), tool('c'), tool('d')]))).toEqual([
    '(Look first.)+a+b+(Now run it.)+c',
    'says Running the tests.',
    'd+(All green.)',
  ])
})

test('what is for the person stays outside the runs, and a call that failed is a step of one', () => {
  const start = { name: 'subagent.start', serverName: 'builddog' }
  const tools = [
    tool('a'),
    tool('agent', { name: 'Task', subagentLane: true }),
    tool('b'),
    tool('picture', { name: 'GenerateImage' }),
    tool('start', start),
    tool('k1', { knowledge: { kind: 'read', files: [] } as unknown as TranscriptToolEntry['knowledge'] }),
    tool('k2', { knowledge: { kind: 'read', files: [] } as unknown as TranscriptToolEntry['knowledge'] }),
    tool('ask', { knowledge: { kind: 'search' } as unknown as TranscriptToolEntry['knowledge'] }),
    tool('no-start', { ...start, outputStatus: 'error' }),
    tool('c'),
  ]
  expect(shape(blocksOf(turn(), tools))).toEqual([
    'a',
    'agent agent',
    'b',
    'apart picture',
    'apart start',
    'reads k1+k2',
    'search ask',
    'no-start+c',
  ])
})

test('a thought keeps its id when the step that it led to begins, so an opened run and thought stay open', () => {
  const thinking = blocksOf(turn({ startedAt: 1, reasoning: 'Read it.', reasoningLive: true }), [])
  const stepped = blocksOf(turn({ startedAt: 1, reasoningSegments: [{ text: 'Read it.', beforeToolUseId: 'a' }] }), [
    tool('a', { status: 'running' }),
  ])
  expect(stepped[0]!.id).toBe(thinking[0]!.id)
  const first = (blocks: typeof thinking) => (blocks[0]!.kind === 'run' ? blocks[0]!.items[0]! : null)
  expect(first(stepped)!.id).toBe(first(thinking)!.id)
  expect(first(thinking)).toMatchObject({ thought: { live: true } })
  expect(first(stepped)).not.toMatchObject({ thought: { live: true } })
})

test('the run at work is the last thing in the turn, unless the turn waits for an agent', () => {
  const at = (tools: TranscriptToolEntry[], over: Partial<Assistant> = {}) => {
    const blocks = blocksOf(turn(over), tools)
    const id = workingRunId(blocks, tools)
    return id === null ? null : shape(blocks.filter((block) => block.id === id))[0]
  }
  expect(at([tool('a')])).toBe('a')
  // Words after its last step: a new run begins only with what comes next.
  expect(at([tool('a'), tool('p', { name: 'GenerateImage' })])).toBeNull()
  const agent = tool('agent', { name: 'Task', subagentLane: true, status: 'running' })
  expect(at([agent, tool('a')])).toBeNull()
  expect(at([agent, tool('a', { status: 'running' })])).toBe('a')
  expect(at([{ ...agent, agent: { background: true } as TranscriptToolEntry['agent'] }, tool('a')])).toBe('a')
})

test('the time of a run of thinking is told only when all of it was timed', () => {
  const thought = (id: string, durationMs?: number) => ({
    kind: 'thought' as const,
    id,
    thought: { id, text: 'x', ...(durationMs === undefined ? {} : { durationMs }) },
  })
  expect(thinkingTime([thought('a', 1000), thought('b', 2500)])).toBe(3500)
  expect(thinkingTime([thought('a', 1000), thought('b')])).toBeUndefined()
  expect(thinkingTime([thought('a', 1000), { kind: 'step', id: 's', step: tool('s') }])).toBeUndefined()
})

test('the line of a running step says what it does now, a command’s too', () => {
  const words = (name: string, input: unknown, over: object = {}) =>
    runningStepWords({ name, input, status: 'running', ...over } as Parameters<typeof runningStepWords>[0])
  expect(words('Read', { path: 'src/parser.ts' })).toBe('Reading parser.ts…')
  expect(words('Bash', { command: 'npm test' })).toBe('Running npm script test…')
  expect(words('Bash', { command: 'git status' })).toBe('Running git status…')
  expect(words('Bash', { command: 'rg port src' })).toBe('Searching for "port"…')
  expect(words('Bash', {}, { drafting: true })).toBe('Writing a command…')
})
