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
    rows.map((row) =>
      row.kind === 'message'
        ? row.text
        : row.kind === 'tools'
          ? row.tools.map((tool) => tool.id).join('+')
          : row.kind === 'reasoning'
            ? `thought:${row.text}`
            : row.kind,
    ),
    [
      'fix it',
      'Reading the config first.',
      'a+b',
      'thought:The port is hard-coded.',
      'c',
      'The answer is 8080.',
      'meta',
    ],
  )
  assert.ok(
    rows.every((row) => !('box' in row && row.box)),
    'a settled turn has no open box',
  )
  const meta = rows.at(-1)!
  assert.equal(meta.kind === 'meta' && meta.steps, 3)
  assert.equal(meta.kind === 'meta' && meta.failed, 1, 'a step that went wrong still counts on the footer')
})

test("a working turn's newest thinking is the open box where it happened, and the steps after it come below", () => {
  const working = [
    event('user_message', 1, { turnId: 't', text: 'fix it' }),
    event('turn_started', 2, { turnId: 't' }),
    event('reasoning_delta', 3, { turnId: 't', text: 'Read the test first.' }),
    event('tool_started', 4, { turnId: 't', toolUseId: 'read', name: 'Read', kind: 'file_read' }),
    event('tool_output', 5, { turnId: 't', toolUseId: 'read', status: 'ok' }),
    event('reasoning_delta', 6, { turnId: 't', text: 'The fixture is stale.' }),
  ]
  const kinds = (rows: ReturnType<typeof deriveConversationRows>['rows']) =>
    rows.map((row) => (row.kind === 'reasoning' ? (row.box ? `box:${row.text}` : `thought:${row.text}`) : row.kind))
  // Thinking now: the newest stretch is the box, at the bottom.
  assert.deepEqual(kinds(deriveConversationRows(projectConversation(working)).rows), [
    'message',
    'thought:Read the test first.',
    'tools',
    'box:The fixture is stale.',
  ])
  // A step after it: the box stays where it was and the step comes in below.
  const stepped = [
    ...working,
    event('tool_started', 7, { turnId: 't', toolUseId: 'edit', name: 'Edit', kind: 'file_edit' }),
  ]
  const live = deriveConversationRows(projectConversation(stepped)).rows
  assert.deepEqual(kinds(live), [
    'message',
    'thought:Read the test first.',
    'tools',
    'box:The fixture is stale.',
    'tools',
  ])
  const box = live[3]!
  assert.deepEqual(box.kind === 'reasoning' && box.texts, ['The fixture is stale.'])

  const settled = deriveConversationRows(
    projectConversation([
      ...stepped,
      event('content_delta', 8, { turnId: 't', text: 'Fixed.' }),
      event('turn_completed', 9, { turnId: 't', status: 'complete' }),
    ]),
  ).rows
  assert.deepEqual(kinds(settled), [
    'message',
    'thought:Read the test first.',
    'tools',
    'thought:The fixture is stale.',
    'tools',
    'message',
    'meta',
  ])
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
