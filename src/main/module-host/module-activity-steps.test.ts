import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { MAX_STEP_TEXT_CHARS, activityStepsPage, createActivityStepsReader } from './module-activity-steps'

type Row = [type: ConversationEvent['type'], payload: Record<string, unknown>]

/** A log of these rows, one second apart, from sequence 1. */
function log(rows: Row[]): ConversationEvent[] {
  return rows.map(([type, payload], index) => ({
    id: `e${index + 1}`,
    seq: index + 1,
    sessionId: 's',
    workspaceId: 'ws-1',
    agentId: 'a1',
    providerId: 'claude-agent',
    modelId: 'opus',
    type,
    createdAt: (index + 1) * 1000,
    payload,
  }))
}
const read = (rows: Row[]) => createActivityStepsReader().read(log(rows))
const started = (id: string, tool: string, input: object = {}, more: object = {}): Row => [
  'tool_started',
  { turnId: 't1', toolUseId: id, tool, input, ...more },
]
const ended = (id: string, more: object = {}): Row => [
  'tool_output',
  { turnId: 't1', toolUseId: id, output: 'ok', status: 'ok', ...more },
]
const said = (text: string): Row => ['content_delta', { turnId: 't1', text }]
const thought = (text: string): Row => ['reasoning_delta', { turnId: 't1', text }]
const asked = (text: string, turnId = 't1', more: object = {}): Row => ['user_message', { turnId, text, ...more }]
const done: Row = ['turn_completed', { turnId: 't1' }]

test('a step is the words before the calls, and the calls until the agent next said something', () => {
  const items = read([
    asked('Fix the test'),
    said('I will look at '),
    said('the test.'),
    started('c1', 'Read', { file_path: 'src/app.test.ts' }),
    ended('c1'),
    started('c2', 'Read', { file_path: 'src/app.ts' }),
    ended('c2'),
    said('The wait is too short.'),
    started('c3', 'Edit', { file_path: 'src/app.ts', old_string: 'one', new_string: 'one\ntwo' }),
    ended('c3'),
    said('Fixed.'),
    done,
  ])
  assert.deepEqual(
    items.steps.map((step) => [step.id, step.said, step.summary, step.calls.map((call) => call.id), step.state]),
    [
      ['c1', 'I will look at the test.', 'Read 2 files', ['c1', 'c2'], 'done'],
      ['c3', 'The wait is too short.', 'Edited app.ts', ['c3'], 'done'],
    ],
  )
  const [looked, edited] = items.steps
  assert.deepEqual([looked!.startedAt, looked!.endedAt], [4000, 7000])
  assert.deepEqual([looked!.added, looked!.failed, looked!.laneId], [undefined, 0, null])
  assert.ok(edited!.added! > 0)
  assert.equal(edited!.calls[0]!.files[0]!.path, 'src/app.ts')
  assert.deepEqual(
    items.turns.map(({ id, state, reply }) => ({ id, state, reply })),
    [{ id: 't1', state: 'completed', reply: 'Fixed.' }],
  )
  assert.deepEqual(items.messages, [{ id: 'e1', seq: 1, turnId: 't1', laneId: null, at: 1000, text: 'Fix the test' }])
})

test('thinking that the chat shows before a call is the step’s `thought`, apart from what it said', () => {
  const { steps, turns } = read([
    asked('Go'),
    thought('\n\n'),
    started('c1', 'Bash', { command: 'npm test' }),
    ended('c1', { exitCode: 1, status: 'error' }),
    thought('I am reading the failure next.'),
    started('c2', 'Read', { path: 'a.ts' }),
    ended('c2'),
    thought('That is all.'),
    done,
  ])
  assert.deepEqual(
    steps.map((step) => [step.id, step.said, step.thought, step.failed]),
    [
      ['c1', undefined, undefined, 1],
      ['c2', undefined, 'I am reading the failure next.', 0],
    ],
  )
  assert.equal(turns[0]!.thought, 'That is all.')
  assert.equal(turns[0]!.reply, undefined)
})

test('a step runs until its calls end and the agent moves on', () => {
  const rows: Row[] = [asked('Go'), ['turn_started', { turnId: 't1' }], started('c1', 'Bash', { command: 'npm test' })]
  const reader = createActivityStepsReader()
  const events = log(rows)
  const running = reader.read(events).steps[0]!
  assert.deepEqual([running.state, running.calls[0]!.status, running.endedAt], ['running', 'running', undefined])

  events.push(...log([...rows, ended('c1')]).slice(-1))
  const between = reader.read(events).steps[0]!
  assert.deepEqual([between.state, between.calls[0]!.status], ['running', 'ok'], 'another call may still join it')

  events.push(...log([...rows, ended('c1'), said('All green.')]).slice(-1))
  const after = reader.read(events)
  assert.equal(after.steps[0]!.state, 'done')
  assert.deepEqual([after.turns[0]!.state, after.turns[0]!.reply], ['running', 'All green.'])
})

test('a call that did not go through changed no lines; a reported change gives its files and counts', () => {
  const { steps } = read([
    asked('Go'),
    started('c1', 'Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' }),
    ended('c1', { status: 'declined' }),
    started('c2', 'patch', {}, { kind: 'file_edit' }),
    ended('c2', {
      truncated: true,
      fileChanges: [
        { path: 'b.ts', kind: 'modified', addedLines: 3, removedLines: 1 },
        { path: 'c.ts', kind: 'added', addedLines: 5, removedLines: 0 },
      ],
    }),
    done,
  ])
  const [declined, patched] = steps[0]!.calls
  assert.deepEqual([declined!.status, declined!.added, declined!.files], ['declined', undefined, [{ path: 'a.ts' }]])
  assert.deepEqual(patched!.files, [
    { path: 'b.ts', added: 3, removed: 1 },
    { path: 'c.ts', added: 5, removed: 0 },
  ])
  assert.deepEqual([patched!.added, patched!.removed, patched!.outputCut], [8, 1, true])
  assert.deepEqual([steps[0]!.added, steps[0]!.removed], [8, 1])
})

test('a sub-agent is a lane with steps of its own, tied to the step that started it', () => {
  const inside = { parentToolUseId: 'lane' }
  const items = read([
    asked('Go'),
    said('I will send an agent.'),
    started('lane', 'Agent', { description: 'Map the code', subagent_type: 'Explore' }, { subagentLane: true }),
    ['subagent_message', { ...inside, text: 'Looking for the entry point.' }],
    started('in1', 'Grep', { pattern: 'main' }, inside),
    ended('in1', inside),
    started('nested', 'Agent', { description: 'Count' }, { ...inside, subagentLane: true }),
    ended('nested', { ...inside, output: 'Three.' }),
    ended('lane', { output: 'It starts in main.ts.' }),
    said('Found it.'),
    done,
  ])
  assert.deepEqual(
    items.lanes.map(({ id, parentId, stepId, turnId, name, kind, state, reply }) => ({
      id,
      parentId,
      stepId,
      turnId,
      name,
      kind,
      state,
      reply,
    })),
    [
      {
        id: 'lane',
        parentId: null,
        stepId: 'lane',
        turnId: 't1',
        name: 'Map the code',
        kind: 'Explore',
        state: 'completed',
        reply: 'It starts in main.ts.',
      },
      {
        id: 'nested',
        parentId: 'lane',
        stepId: 'in1',
        turnId: 't1',
        name: 'Count',
        kind: undefined,
        state: 'completed',
        reply: 'Three.',
      },
    ],
  )
  assert.deepEqual(
    items.steps.map((step) => [step.id, step.laneId, step.said, step.calls.length]),
    [
      ['lane', null, 'I will send an agent.', 1],
      ['in1', 'lane', 'Looking for the entry point.', 2],
    ],
  )
})

test('a lane from an earlier page says that its start is not here', () => {
  const { lanes, turns } = read([
    asked('Next'),
    ['subagent_message', { parentToolUseId: 'old', text: 'Still going.' }],
    done,
  ])
  assert.deepEqual(
    turns.map((turn) => turn.id),
    ['t1'],
  )
  assert.equal(lanes.length, 1)
  assert.deepEqual(
    [lanes[0]!.id, lanes[0]!.turnId, lanes[0]!.stepId, lanes[0]!.startedAt],
    ['old', null, null, undefined],
  )
})

test('the person’s messages keep their place, and what Studio sent is not theirs', () => {
  const { messages, turns } = read([
    asked('Start'),
    ['turn_completed', { turnId: 't1', steered: true }],
    asked('Also the docs', 't2', { attachments: [{ id: 'i1', name: 'a.png', mimeType: 'image/png', size: 3 }] }),
    ['turn_failed', { turnId: 't2', reason: 'interrupted' }],
    asked('Agent finished', 't3', { origin: { kind: 'studio', reason: 'agent-notice' } }),
    ['turn_failed', { turnId: 't3', reason: 'provider', message: 'The service is down.' }],
    ['user_message', { text: 'Waiting' }],
  ])
  assert.deepEqual(
    messages.map((message) => [message.text, message.turnId]),
    [
      ['Start', 't1'],
      ['Also the docs', 't2'],
      ['Waiting', null],
    ],
  )
  assert.deepEqual(
    turns.map((turn) => [turn.id, turn.state, turn.steered]),
    [
      ['t1', 'completed', true],
      ['t2', 'interrupted', undefined],
      ['t3', 'failed', undefined],
    ],
  )
  assert.ok(turns[2]!.error)
})

test('what the person wrote to a sub-agent is their message, in its lane and in the turn that passed it on', () => {
  const { messages, turns } = read([
    asked('Go'),
    started('lane', 'Agent', { description: 'Map the code' }, { subagentLane: true }),
    ['turn_completed', { turnId: 't1', steered: true }],
    asked('Pass this on to agent 7: Skip the tests', 't2', {
      origin: { kind: 'studio', reason: 'agent-message' },
      subagentMessage: { toolUseId: 'lane', text: 'Skip the tests' },
    }),
    ['turn_started', { turnId: 't2' }],
    asked('Agent finished', 't3', { origin: { kind: 'studio', reason: 'agent-notice' } }),
  ])
  assert.deepEqual(
    messages.map(({ id, text, laneId, turnId }) => ({ id, text, laneId, turnId })),
    [
      { id: 'e1', text: 'Go', laneId: null, turnId: 't1' },
      { id: 'e4', text: 'Skip the tests', laneId: 'lane', turnId: 't2' },
    ],
  )
  assert.ok(turns.some((turn) => turn.id === 't2'))
})

test('a long text is cut and says so', () => {
  const { turns } = read([asked('Go'), said('x'.repeat(MAX_STEP_TEXT_CHARS + 1)), done])
  assert.equal(turns[0]!.reply!.length, MAX_STEP_TEXT_CHARS)
  assert.equal(turns[0]!.replyCut, true)
})

test('the page before a rewind skips the turns that the rewind took out of view', () => {
  const events = log([
    asked('One'),
    done,
    asked('Two', 't2'),
    ['turn_completed', { turnId: 't2' }],
    ['session_updated', { rewoundFromSeq: 3 }],
    asked('Two again', 't3'),
  ])
  const page = activityStepsPage(createActivityStepsReader(), {
    events: events.slice(4),
    hasMore: true,
    beforeCursor: 5,
  })
  assert.equal(page.before, 3)
  assert.deepEqual(
    page.messages.map((message) => message.text),
    ['Two again'],
  )
})
