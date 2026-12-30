import { deriveConversationTimelineRows } from '../src/conversationTimeline.js'
import { foldWork, placeOfWork, turnWork, workingRunId } from '../src/workRuns.js'
import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { ConversationEvent, ConversationEventType } from '../src/protocol.js'
import { projectConversation, type TranscriptEntry } from '../src/conversationProjection.js'
import { deriveConversationRows } from '../src/conversationRows.js'
import { applyEvent, createConversationProjectionState } from '../src/incrementalConversationProjection.js'

// The narrow screen's rows (the phone's), and what the projection reads for
// them. The phone's own suite pins the rows case by case
// (mobile/src/features/conversations/*.regression.test.js); these pin the
// projection rules every client now shares, and that both folds agree.

function event(type: ConversationEventType, index: number, payload: Record<string, unknown> = {}): ConversationEvent {
  return {
    id: `event-${index}`,
    seq: index,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'provider',
    modelId: 'model',
    type,
    createdAt: index * 10,
    payload,
  }
}

const toolsOf = (entries: TranscriptEntry[]) =>
  entries.filter((entry): entry is Extract<TranscriptEntry, { kind: 'tool' }> => entry.kind === 'tool')

test('an event that names no turn joins the turn running, and a message that names none is answered by the next turn', () => {
  const projection = projectConversation([
    event('user_message', 1, { text: 'go', commandId: 'send-1' }),
    event('turn_started', 2, { turnId: 't' }),
    event('content_delta', 3, { text: 'Looking.' }),
    event('tool_started', 4, { toolUseId: 'read', name: 'Read' }),
    event('approval_requested', 5, { requestId: 'r' }),
  ])
  assert.deepEqual(
    projection.entries.map((entry) => entry.kind),
    ['user', 'assistant', 'tool', 'approval'],
  )
  const [user, assistant] = projection.entries
  assert.equal(user.kind === 'user' && user.commandId, 'send-1')
  assert.equal(user.kind === 'user' && user.seq, 1, "the turn's checkpoint opens from its message")
  assert.equal(assistant.kind === 'assistant' && assistant.intermediateText?.[0]?.text, 'Looking.')
  assert.equal(projection.entries[3].kind === 'approval' && projection.entries[3].turnId, 't')
  // Before any turn begins, the message alone is work begun.
  assert.equal(projectConversation([event('user_message', 1, { text: 'go' })]).activeTurn, true)
})

test('a start sent again keeps the call it names finished, with its output and input', () => {
  const tools = toolsOf(
    projectConversation([
      event('turn_started', 1, { turnId: 't' }),
      event('tool_started', 2, { turnId: 't', toolUseId: 'x', name: 'Read', input: { path: 'a.ts' } }),
      event('tool_output', 3, { turnId: 't', toolUseId: 'x', status: 'declined', output: 'no' }),
      event('tool_started', 4, { turnId: 't', toolUseId: 'x', name: 'Read' }),
    ]).entries,
  )
  assert.equal(tools.length, 1)
  assert.equal(tools[0].status, 'done')
  assert.equal(tools[0].outputStatus, 'declined')
  assert.equal(tools[0].output, 'no')
  assert.deepEqual(tools[0].input, { path: 'a.ts' })
  assert.equal(tools[0].startedAt, 20)
})

test("a turn's finished steps say what they changed, each file once", () => {
  const assistant = projectConversation([
    event('turn_started', 1, { turnId: 't' }),
    event('tool_output', 2, {
      turnId: 't',
      toolUseId: 'a',
      partial: true,
      fileChanges: [{ path: '/repo/c.ts', additions: 9, deletions: 0 }],
    }),
    event('tool_output', 3, {
      turnId: 't',
      toolUseId: 'a',
      fileChanges: [{ path: '/repo/a.ts', additions: 3, deletions: 1 }],
    }),
    event('tool_output', 4, {
      turnId: 't',
      toolUseId: 'a',
      fileChanges: [{ path: '/repo/a.ts', additions: 3, deletions: 1 }],
    }),
    event('tool_output', 5, { turnId: 't', toolUseId: 'b', fileChanges: [{ path: '/repo/a.ts', additions: 1 }] }),
  ]).entries.find((entry) => entry.kind === 'assistant')
  assert.deepEqual(assistant?.kind === 'assistant' && assistant.reportedChanges, { files: 1, addedLines: 4 })
})

test("a session's end settles its work for the client that asks, and only for it", () => {
  const events = [
    event('turn_started', 1, { turnId: 't' }),
    event('tool_started', 2, { turnId: 't', toolUseId: 'x', name: 'Bash' }),
    event('approval_requested', 3, { turnId: 't', requestId: 'r' }),
    event('session_closed', 4),
  ]
  const window = projectConversation(events)
  assert.equal(window.activeTurn, true, "the window waits for the turn's own end")
  const phone = projectConversation(events, [], { sessionEndSettlesWork: true })
  assert.equal(phone.activeTurn, false)
  assert.equal(phone.awaitingApproval, false)
  const [tool] = toolsOf(phone.entries)
  assert.equal(tool.outputStatus, 'stopped')
  const assistant = phone.entries.find((entry) => entry.kind === 'assistant')
  assert.equal(assistant?.kind === 'assistant' && assistant.completedAt, undefined, 'settled, not ended')
})

test('the incremental fold agrees with the whole fold on what the phone reads differently', () => {
  const options = { sessionEndSettlesWork: true }
  const events = [
    event('user_message', 1, { text: 'go' }),
    event('turn_started', 2, { turnId: 't' }),
    event('reasoning_delta', 3, { text: 'Hmm.' }),
    event('content_delta', 4, { turnId: 't', text: 'Reading.' }),
    event('tool_started', 5, { toolUseId: 'x', name: 'Edit' }),
    event('tool_output', 6, { toolUseId: 'x', fileChanges: [{ path: '/repo/a.ts', additions: 2, deletions: 1 }] }),
    event('tool_started', 7, { toolUseId: 'x', name: 'Edit' }),
    event('content_delta', 8, { turnId: 't', text: 'Done.' }),
    event('session_closed', 9),
  ]
  let state = createConversationProjectionState([], [], options)
  for (let index = 0; index < events.length; index++) {
    state = applyEvent(state, events[index]!)
    assert.deepEqual(
      state.projection,
      projectConversation(events.slice(0, index + 1), [], options),
      `after event ${index}`,
    )
  }
})

test('the rows lay a turn out as it happened: its message, what it said, its steps, its agents, its reply and its footer', () => {
  const projection = projectConversation([
    event('user_message', 1, { turnId: 't', text: 'fix it', commandId: 'c' }),
    event('turn_started', 2, { turnId: 't' }),
    event('content_delta', 3, { turnId: 't', text: 'Looking.' }),
    event('tool_started', 4, { turnId: 't', toolUseId: 'read', name: 'Read', kind: 'file_read' }),
    event('tool_output', 5, { turnId: 't', toolUseId: 'read', status: 'ok' }),
    event('tool_started', 6, {
      turnId: 't',
      toolUseId: 'task',
      name: 'Task',
      subagentLane: true,
      input: { description: 'Map it' },
    }),
    event('content_delta', 7, { turnId: 't', text: 'Fixed.' }),
    event('turn_completed', 8, {
      turnId: 't',
      checkpointAvailable: true,
      checkpointSummary: { files: 1, addedLines: 2, removedLines: 0 },
    }),
  ])
  const rows = deriveConversationRows(projection)
  assert.deepEqual(
    rows.rows.map((row) => (row.kind === 'message' ? `${row.role}:${row.text}` : row.kind)),
    ['user:fix it', 'assistant:Looking.', 'tools', 'agent', 'assistant:Fixed.', 'meta', 'diff'],
  )
  const meta = rows.rows[5]
  assert.equal(meta.kind === 'meta' && meta.steps, 1, 'the footer counts the steps, not the agent')
  assert.equal(meta.kind === 'meta' && meta.failed, undefined)
  assert.deepEqual(
    rows.lanes.map((lane) => [lane.id, lane.task, lane.status]),
    [['task', 'Map it', 'running']],
  )
  assert.equal(rows.acknowledged.has('c'), true)
  assert.deepEqual(
    rows.changedTurns.map((turn) => turn.turnSeq),
    [1],
  )
})

/** A run as the test reads it: its steps by id, its thinking in brackets. */
function workOf(row: Extract<ReturnType<typeof deriveConversationRows>['rows'][number], { kind: 'tools' }>): string {
  if (!row.items) return row.tools.map((tool) => tool.id).join('+')
  return row.items.map((item) => (item.kind === 'thought' ? `(${item.thought.text})` : item.id)).join('+')
}

test('what the agent says between two runs of steps stands between them, outside either', () => {
  const events = [
    event('user_message', 1, { turnId: 't', text: 'fix it' }),
    event('turn_started', 2, { turnId: 't' }),
    event('content_delta', 3, { turnId: 't', text: 'Reading the config first.' }),
    event('tool_started', 4, { turnId: 't', toolUseId: 'a', name: 'Read', kind: 'file_read' }),
    event('tool_output', 5, { turnId: 't', toolUseId: 'a', status: 'ok' }),
    event('tool_started', 6, { turnId: 't', toolUseId: 'b', name: 'Read', kind: 'file_read' }),
    event('tool_output', 7, { turnId: 't', toolUseId: 'b', status: 'ok' }),
    event('reasoning_delta', 8, { turnId: 't', text: 'The port is hard-coded.' }),
    event('tool_started', 9, { turnId: 't', toolUseId: 'c', name: 'Bash', kind: 'command' }),
    event('tool_output', 10, { turnId: 't', toolUseId: 'c', status: 'error', exitCode: 1 }),
    event('content_delta', 11, { turnId: 't', text: 'The answer is 8080.' }),
    event('turn_completed', 12, { turnId: 't', status: 'complete' }),
  ]
  const rows = deriveConversationRows(projectConversation(events)).rows
  assert.deepEqual(
    rows.map((row) => (row.kind === 'message' ? row.text : row.kind === 'tools' ? workOf(row) : row.kind)),
    ['fix it', 'Reading the config first.', 'a+b+(The port is hard-coded.)+c', 'The answer is 8080.', 'meta'],
  )
  assert.ok(
    rows.every((row) => !('live' in row && row.live)),
    'nothing is at work in a settled turn',
  )
  const meta = rows.at(-1)!
  assert.equal(meta.kind === 'meta' && meta.steps, 3)
  assert.equal(meta.kind === 'meta' && meta.failed, 1, 'a step that went wrong still counts on the footer')
})

test('a working turn is one run that grows under the same id until the agent speaks', () => {
  const events = [
    event('user_message', 1, { turnId: 't', text: 'fix it' }),
    event('turn_started', 2, { turnId: 't' }),
    event('reasoning_delta', 3, { turnId: 't', text: 'Read the test first.' }),
  ]
  const runs = () =>
    deriveConversationRows(projectConversation(events)).rows.flatMap((row) =>
      row.kind === 'tools' ? [{ id: row.id, work: workOf(row), live: row.live === true }] : [],
    )
  const id = 'tools:thought:t:start'
  assert.deepEqual(runs(), [{ id, work: '(Read the test first.)', live: true }])
  events.push(event('tool_started', 4, { turnId: 't', toolUseId: 'read', name: 'Read', kind: 'file_read' }))
  assert.deepEqual(runs(), [{ id, work: '(Read the test first.)+read', live: true }])
  events.push(event('tool_output', 5, { turnId: 't', toolUseId: 'read', status: 'ok' }))
  events.push(event('reasoning_delta', 6, { turnId: 't', text: 'The fixture is stale.' }))
  assert.deepEqual(runs(), [{ id, work: '(Read the test first.)+read+(The fixture is stale.)', live: true }])
  events.push(event('content_delta', 7, { turnId: 't', text: 'Fixed.' }))
  events.push(event('turn_completed', 8, { turnId: 't', status: 'complete' }))
  assert.deepEqual(runs(), [{ id, work: '(Read the test first.)+read+(The fixture is stale.)', live: false }])
})

test('loading an earlier part of a turn renames no thought but the first of the page, and gives no old name away', () => {
  // A picture stands in view, so each thought opens a run of its own.
  const step = (id: string, seq: number) => [
    event('reasoning_delta', seq, { turnId: 't', text: `Before ${id}.` }),
    event('tool_started', seq + 1, { turnId: 't', toolUseId: id, name: 'GenerateImage' }),
    event('tool_output', seq + 2, { turnId: 't', toolUseId: id, status: 'ok' }),
  ]
  const events = [
    event('user_message', 1, { turnId: 't', text: 'fix it' }),
    event('turn_started', 2, { turnId: 't' }),
    ...['a', 'b', 'c', 'd'].flatMap((id, index) => step(id, 3 + index * 3)),
    event('reasoning_delta', 15, { turnId: 't', text: 'Last.' }),
  ]
  /** Each run's row id by the thought that it opens with, from the page that begins at `seq`. */
  const page = (seq: number) => {
    const { rows } = deriveConversationRows(projectConversation(events.filter((each) => each.seq! >= seq)))
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, 'every row has a name of its own')
    return new Map(
      rows.flatMap((row) => {
        const first = row.kind === 'tools' ? row.items?.[0] : undefined
        return first?.kind === 'thought' ? [[first.thought.text, row.id] as const] : []
      }),
    )
  }
  const pages = [page(9), page(6), page(1)]
  assert.deepEqual(
    pages.map((names) => names.size),
    [3, 4, 5],
  )
  for (const [index, names] of pages.entries())
    for (const later of pages.slice(index + 1)) {
      const [cut, ...kept] = [...names]
      for (const [text, id] of kept) assert.equal(later.get(text), id, `${text} keeps its name`)
      assert.ok(![...later.values()].includes(cut![1]), 'nobody takes the name of the one that the page cut off')
    }
})

test('a turn that only waits for an agent is at work in no run, on the phone as on the desktop', () => {
  const agent = { name: 'Task', kind: 'subagent', subagentLane: true, input: { description: 'Map it' } }
  const started = [
    event('user_message', 1, { turnId: 't', text: 'fix it' }),
    event('turn_started', 2, { turnId: 't' }),
    event('tool_started', 3, { turnId: 't', toolUseId: 'task', ...agent }),
    event('tool_started', 4, { turnId: 't', toolUseId: 'read', name: 'Read', kind: 'file_read' }),
  ]
  const finished = [...started, event('tool_output', 5, { turnId: 't', toolUseId: 'read', status: 'ok' })]
  const background = [
    ...finished,
    event('subagent_status', 6, { toolUseId: 'task', status: 'running', background: true }),
  ]
  /** Whether each of them draws a run as the one that the agent is in now. */
  const live = (events: ReturnType<typeof event>[]) => {
    const projection = projectConversation(events)
    const phone = deriveConversationRows(projection).rows.some((row) => row.kind === 'tools' && row.live === true)
    const turn = deriveConversationTimelineRows(projection.entries, projection.activeTurn).find(
      (row) => row.kind === 'assistant',
    )
    assert.ok(turn?.kind === 'assistant')
    const own = turnWork(turn.entry, turn.tools, true).filter((part) => part.kind !== 'step' || !part.step.subagentLane)
    return { phone, desktop: workingRunId(foldWork(own, placeOfWork), turn.tools) !== null }
  }
  assert.deepEqual(live(started), { phone: true, desktop: true }, 'the read is going')
  assert.deepEqual(live(finished), { phone: false, desktop: false }, 'only the agent is going')
  assert.deepEqual(live(background), { phone: true, desktop: true }, 'nothing waits for an agent in the background')
})

test("a workflow's agents are lanes to open, not cards under its call", () => {
  const projection = projectConversation([
    event('user_message', 1, { text: 'build', commandId: 'send-1' }),
    event('turn_started', 2, { turnId: 't' }),
    event('tool_started', 3, { toolUseId: 'toolu_flow', name: 'Workflow', turnId: 't' }),
    event('tool_started', 4, {
      toolUseId: 'workflow:task_1:0',
      name: 'Agent',
      kind: 'subagent',
      subagentLane: true,
      parentToolUseId: 'toolu_flow',
      input: { description: 'item-a' },
    }),
    event('tool_started', 5, { toolUseId: 'toolu_read', name: 'Read', parentToolUseId: 'workflow:task_1:0' }),
  ])
  const rows = deriveConversationRows(projection)
  assert.equal(
    rows.rows.some((row) => row.kind === 'agent'),
    false,
  )
  assert.deepEqual(
    rows.lanes.map((lane) => [lane.id, lane.parentId, lane.task]),
    [['workflow:task_1:0', 'toolu_flow', 'item-a']],
  )
})

test("a step's row carries the pictures that it returned, so each is asked for by its place", () => {
  const projection = projectConversation([
    event('turn_started', 1, { turnId: 't' }),
    event('tool_started', 2, { turnId: 't', toolUseId: 'x', name: 'browser_screenshot' }),
    event('tool_output', 3, { turnId: 't', toolUseId: 'x', status: 'ok', images: ['/a.png', '/b.png'] }),
  ])
  const tools = deriveConversationRows(projection).rows.flatMap((row) => (row.kind === 'tools' ? row.tools : []))
  assert.deepEqual(tools[0]?.images, ['/a.png', '/b.png'])
})

test('a question that no turn waits on stays open once its turn, or its session, has ended', () => {
  const asked = [
    event('turn_started', 1, { turnId: 't' }),
    event('approval_requested', 2, { turnId: 't', requestId: 'open', kind: 'question', blocking: false }),
    event('approval_requested', 3, { turnId: 't', requestId: 'waiting', kind: 'question' }),
  ]
  const completed = event('turn_completed', 4, { turnId: 't' })
  const waitingOn = (events: ConversationEvent[]) =>
    deriveConversationRows(projectConversation(events, [], { sessionEndSettlesWork: true })).pending.map(({ id }) => id)
  assert.deepEqual(waitingOn(asked), ['open', 'waiting'])
  assert.deepEqual(waitingOn([...asked, completed]), ['open'])
  assert.deepEqual(waitingOn([...asked, event('session_closed', 4)]), ['open'])
  assert.deepEqual(waitingOn([...asked, completed, event('session_closed', 5)]), ['open'])
  // Answered, or gone with a turn that failed, it is no longer asked.
  assert.deepEqual(waitingOn([...asked, completed, event('approval_resolved', 5, { requestId: 'open' })]), [])
  assert.deepEqual(waitingOn([...asked, event('turn_failed', 4, { turnId: 't' })]), [])
})
