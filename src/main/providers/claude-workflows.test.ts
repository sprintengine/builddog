import { test } from 'vitest'
import assert from 'node:assert/strict'

import { ClaudeWorkflows, readSdkWorkflowAgent, transcriptLineEvents, type WorkflowEventSpec } from './claude-workflows'
import { workflowLaneId } from '../../../packages/conversation-timeline/src/workflows'
import type { ConversationWorkflow } from '../../shared/conversation-runtime'

const DIR = '/Users/dev/.claude/projects/app/session/subagents/workflows/wf_1'

function harness(files: Record<string, string> = {}, folder = true) {
  let clock = 1_000
  const workflows = new ClaudeWorkflows({
    now: () => clock,
    readFileFrom: async (path, offset) => {
      const body = files[path]
      if (body === undefined) return null
      return Buffer.from(body, 'utf8').subarray(offset)
    },
    folderReadable: async () => folder,
  })
  return {
    workflows,
    files,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

const started = {
  type: 'system',
  subtype: 'task_started',
  task_id: 'task_1',
  task_type: 'local_workflow',
  tool_use_id: 'toolu_flow',
  workflow_name: 'app-shell-build',
  description: 'Build the items as reviewed pull requests',
}

function progress(list: unknown[], extra: Record<string, unknown> = {}) {
  return {
    type: 'system',
    subtype: 'task_progress',
    task_id: 'task_1',
    tool_use_id: 'toolu_flow',
    usage: { total_tokens: 1200, tool_uses: 3, duration_ms: 9000 },
    workflow_progress: list,
    ...extra,
  }
}

const phase = (index: number, title: string) => ({ type: 'workflow_phase', index, title })
const sdkAgent = (index: number, state: string, extra: Record<string, unknown> = {}) => ({
  type: 'workflow_agent',
  index,
  label: `item-${index}`,
  phaseIndex: 1,
  phaseTitle: 'Build',
  state,
  ...extra,
})

function lastWorkflow(events: readonly WorkflowEventSpec[]): ConversationWorkflow {
  const found = [...events].reverse().find((event) => event.type === 'workflow_updated')
  assert.ok(found, 'a workflow_updated was reported')
  return found.payload as unknown as ConversationWorkflow
}

test('an entry started with no start time is queued; one with a start time runs', () => {
  assert.equal(readSdkWorkflowAgent(sdkAgent(0, 'start', { queuedAt: 5 }), 'task_1')?.state, 'queued')
  assert.equal(readSdkWorkflowAgent(sdkAgent(0, 'start', { startedAt: 6 }), 'task_1')?.state, 'running')
  assert.equal(readSdkWorkflowAgent(sdkAgent(0, 'progress', { startedAt: 6 }), 'task_1')?.state, 'running')
  assert.equal(readSdkWorkflowAgent(sdkAgent(0, 'done'), 'task_1')?.state, 'done')
  assert.equal(readSdkWorkflowAgent(sdkAgent(0, 'error', { error: 'stalled' }), 'task_1')?.state, 'failed')
  assert.equal(readSdkWorkflowAgent(sdkAgent(0, 'error', { skipped: true }), 'task_1')?.state, 'skipped')
  assert.equal(readSdkWorkflowAgent(sdkAgent(0, 'dreaming'), 'task_1'), null)
  assert.equal(readSdkWorkflowAgent({ type: 'workflow_log', index: 0 }, 'task_1'), null)
  assert.equal(
    readSdkWorkflowAgent(
      sdkAgent(0, 'progress', { startedAt: 6, lastToolName: 'Bash', lastToolSummary: 'gh pr checks 793' }),
      'task_1',
    )?.lastStep,
    'Bash: gh pr checks 793',
  )
})

test('a frame that is not about a workflow is left to the rest of the provider', () => {
  const { workflows } = harness()
  assert.equal(
    workflows.noteTaskMessage({ type: 'system', subtype: 'task_started', task_id: 'a', task_type: 'local_bash' }),
    null,
  )
  assert.equal(workflows.noteTaskMessage({ type: 'system', subtype: 'task_progress', task_id: 'unknown' }), null)
})

test('a workflow with no agent list is reported as such, for the reader to fall back', () => {
  const { workflows } = harness()
  const workflow = lastWorkflow(workflows.noteTaskMessage(started)!)
  assert.equal(workflow.name, 'app-shell-build')
  assert.equal(workflow.description, 'Build the items as reviewed pull requests')
  assert.equal(workflow.agentsReported, false)
  assert.deepEqual(workflow.agents, [])
})

test('phases and agents come from workflow_progress; a running agent gets a lane under the Workflow call', () => {
  const { workflows } = harness()
  workflows.noteTaskMessage(started)
  const events = workflows.noteTaskMessage(
    progress([
      phase(1, 'Build'),
      phase(2, 'Final'),
      sdkAgent(0, 'progress', { startedAt: 10, agentId: 'a0', promptPreview: 'Build item 0', model: 'opus' }),
      sdkAgent(1, 'start', { queuedAt: 11 }),
    ]),
  )!
  const workflow = lastWorkflow(events)
  assert.deepEqual(
    workflow.phases.map((entry) => entry.title),
    ['Build', 'Final'],
  )
  assert.deepEqual(
    workflow.agents.map((entry) => [entry.index, entry.state]),
    [
      [0, 'running'],
      [1, 'queued'],
    ],
  )
  const lane = events.find((event) => event.type === 'tool_started')
  assert.ok(lane)
  assert.equal(lane.payload.toolUseId, workflowLaneId('task_1', 0))
  assert.equal(lane.payload.parentToolUseId, 'toolu_flow')
  assert.equal(lane.payload.subagentLane, true)
  assert.deepEqual(lane.payload.input, { description: 'item-0', prompt: 'Build item 0' })
  const status = events.find((event) => event.type === 'subagent_status')
  assert.equal(status?.payload.status, 'running')
  assert.equal(status?.payload.canContinue, false)
  // The queued agent has no lane yet.
  assert.equal(events.filter((event) => event.type === 'tool_started').length, 1)
})

test('a later frame never moves an agent back, and counts alone are reported at most every few seconds', () => {
  const { workflows, advance } = harness()
  workflows.noteTaskMessage(started)
  workflows.noteTaskMessage(progress([sdkAgent(0, 'done', { resultPreview: 'Merged #811.' })]))
  const late = workflows.noteTaskMessage(progress([sdkAgent(0, 'progress', { startedAt: 10 })]))!
  assert.equal(late.filter((event) => event.type === 'workflow_updated').length, 0)
  const counts = workflows.noteTaskMessage(
    progress([], { usage: { total_tokens: 5000, tool_uses: 9, duration_ms: 20000 } }),
  )!
  assert.equal(counts.filter((event) => event.type === 'workflow_updated').length, 0)
  advance(6_000)
  const later = workflows.noteTaskMessage(
    progress([], { usage: { total_tokens: 6000, tool_uses: 10, duration_ms: 26000 } }),
  )!
  assert.equal(lastWorkflow(later).usage?.totalTokens, 6000)
  assert.equal(lastWorkflow(later).agents[0].state, 'done')
})

test('the tool-call counts that come between full lists update their agent', () => {
  const { workflows, advance } = harness()
  workflows.noteTaskMessage(started)
  workflows.noteTaskMessage(progress([sdkAgent(0, 'progress', { startedAt: 10, toolCalls: 2 })]))
  advance(6_000)
  const events = workflows.noteTaskMessage({
    type: 'system',
    subtype: 'task_progress',
    task_id: 'task_1',
    workflow_agent_tool_calls: [{ index: 0, toolCalls: 7 }],
  })!
  assert.equal(lastWorkflow(events).agents[0].toolCalls, 7)
})

test('a Stop ends the workflow with its unfinished and Stop-failed agents cancelled', () => {
  const { workflows } = harness()
  workflows.noteTaskMessage(started)
  workflows.noteTaskMessage(
    progress([
      sdkAgent(0, 'done'),
      sdkAgent(1, 'progress', { startedAt: 10 }),
      sdkAgent(2, 'start'),
      sdkAgent(3, 'error', { error: 'Workflow aborted' }),
    ]),
  )
  const events = workflows.noteTaskMessage({
    type: 'system',
    subtype: 'task_notification',
    task_id: 'task_1',
    status: 'stopped',
  })!
  const workflow = lastWorkflow(events)
  assert.equal(workflow.status, 'stopped')
  assert.deepEqual(
    workflow.agents.map((entry) => entry.state),
    ['done', 'cancelled', 'cancelled', 'cancelled'],
  )
  const ended = events.filter((event) => event.type === 'subagent_status').map((event) => event.payload.status)
  assert.ok(ended.includes('stopped'))
  assert.equal(workflows.taskIdForCall('toolu_flow'), undefined)
})

test('Stop finds the workflow by the call that started it while it runs', () => {
  const { workflows } = harness()
  workflows.noteTaskMessage(started)
  assert.equal(workflows.taskIdForCall('toolu_flow'), 'task_1')
  assert.equal(workflows.taskIdForCall('toolu_other'), undefined)
})

test('a transcript line becomes the lane steps and words; the first message is the prompt', () => {
  const lane = workflowLaneId('task_1', 0)
  const tail = { offset: 0 }
  assert.deepEqual(
    transcriptLineEvents(
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'Build item 0 fully' } }),
      lane,
      tail,
    ),
    [],
  )
  assert.equal((tail as { prompt?: string }).prompt, 'Build item 0 fully')
  const said = transcriptLineEvents(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'Reading the brief.' },
          { type: 'tool_use', id: 'toolu_read', name: 'Read', input: { file_path: '/Users/dev/app/items.json' } },
          {
            type: 'tool_use',
            id: 'toolu_kid',
            name: 'Agent',
            input: { description: 'Review', prompt: 'Review it', subagent_type: 'general' },
          },
        ],
      },
    }),
    lane,
    tail,
  )
  assert.deepEqual(
    said.map((event) => event.type),
    ['subagent_message', 'tool_started', 'tool_started'],
  )
  assert.equal(said[1].payload.parentToolUseId, lane)
  assert.equal((said[1].payload.input as Record<string, unknown>).path, '/Users/dev/app/items.json')
  assert.equal(said[2].payload.subagentLane, true)
  const result = transcriptLineEvents(
    JSON.stringify({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'toolu_read', content: [{ type: 'text', text: '{}' }] }],
      },
    }),
    lane,
    tail,
  )
  assert.equal(result[0].type, 'tool_output')
  assert.equal(result[0].payload.output, '{}')
  assert.deepEqual(transcriptLineEvents('not json', lane, tail), [])
  assert.deepEqual(transcriptLineEvents(JSON.stringify({ type: 'progress' }), lane, tail), [])
})

test('an agent transcript is read on as it grows, and its answer closes the lane once it has settled', async () => {
  const path = `${DIR}/agent-a0.jsonl`
  const { workflows, files, advance } = harness({
    [path]: `${JSON.stringify({ type: 'user', message: { content: 'Build item 0 fully' } })}\n{"type":"assis`,
  })
  workflows.noteTaskMessage(started)
  workflows.noteLaunch('toolu_flow', {
    status: 'async_launched',
    taskId: 'task_1',
    taskType: 'local_workflow',
    transcriptDir: DIR,
  })
  workflows.noteTaskMessage(
    progress([sdkAgent(0, 'progress', { startedAt: 10, agentId: 'a0', promptPreview: 'Build…' })]),
  )
  assert.equal(workflows.busy, true)
  const first = await workflows.poll()
  // The whole prompt replaces the preview the lane opened with.
  const restart = first.find((event) => event.type === 'tool_started')
  assert.equal((restart?.payload.input as Record<string, unknown>).prompt, 'Build item 0 fully')
  files[path] += `${'tant","message":{"content":[{"type":"text","text":"Merged #811 into the branch."}]}}'}\n`
  const second = await workflows.poll()
  assert.deepEqual(
    second.map((event) => event.type),
    ['subagent_message'],
  )
  workflows.noteTaskMessage(progress([sdkAgent(0, 'done', { agentId: 'a0', resultPreview: 'Merged #8…' })]))
  // Not yet: the transcript is given a moment to hold the last words.
  assert.equal((await workflows.poll()).filter((event) => event.type === 'tool_output').length, 0)
  advance(600)
  const settled = await workflows.poll()
  const output = settled.find((event) => event.type === 'tool_output')
  assert.equal(output?.payload.output, 'Merged #811 into the branch.')
  assert.equal(output?.payload.toolUseId, workflowLaneId('task_1', 0))
  assert.equal(output?.payload.backgroundResult, true)
})

test('a run folder that cannot be read is said, and the lanes end on what the runtime reported', async () => {
  const { workflows } = harness({}, false)
  workflows.noteTaskMessage(started)
  workflows.noteLaunch('toolu_flow', { status: 'async_launched', taskId: 'task_1', transcriptDir: DIR })
  workflows.noteTaskMessage(progress([sdkAgent(0, 'done', { agentId: 'a0', resultPreview: 'Merged #811.' })]))
  const events = await workflows.poll()
  assert.equal(lastWorkflow(events).transcriptsReadable, false)
  assert.equal(events.find((event) => event.type === 'tool_output')?.payload.output, 'Merged #811.')
})

test('a launch answer that comes before its task is kept for it', () => {
  const { workflows } = harness()
  assert.deepEqual(
    workflows.noteLaunch('toolu_flow', {
      status: 'async_launched',
      taskId: 'task_1',
      taskType: 'local_workflow',
      transcriptDir: DIR,
    }),
    [],
  )
  // A background agent's launch answer is not a workflow's.
  assert.deepEqual(workflows.noteLaunch('toolu_agent', { status: 'async_launched', taskId: 'task_9' }), [])
  const events = workflows.noteTaskMessage({ ...started, tool_use_id: undefined })!
  assert.equal(lastWorkflow(events).toolUseId, 'toolu_flow')
})

test('the child ending stops a running workflow and closes its lanes', () => {
  const { workflows } = harness()
  workflows.noteTaskMessage(started)
  workflows.noteTaskMessage(progress([sdkAgent(0, 'progress', { startedAt: 10, agentId: 'a0' })]))
  const events = workflows.endAll()
  assert.equal(lastWorkflow(events).status, 'stopped')
  assert.equal(lastWorkflow(events).agents[0].state, 'cancelled')
  assert.equal(events.find((event) => event.type === 'tool_output')?.payload.status, 'stopped')
  assert.equal(workflows.busy, false)
})

test('a retry after a failure opens the lane again, and its answer replaces the failed attempt', async () => {
  const pathA = `${DIR}/agent-a1.jsonl`
  const pathB = `${DIR}/agent-b1.jsonl`
  const { workflows, advance } = harness({
    [pathA]: '',
    [pathB]: `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Second try worked.' }] } })}\n`,
  })
  workflows.noteTaskMessage(started)
  workflows.noteLaunch('toolu_flow', {
    status: 'async_launched',
    taskId: 'task_1',
    taskType: 'local_workflow',
    transcriptDir: DIR,
  })
  workflows.noteTaskMessage(progress([sdkAgent(0, 'error', { agentId: 'a1', attempt: 1, error: 'stalled' })]))
  await workflows.poll()
  advance(600)
  const first = await workflows.poll()
  assert.equal(first.find((event) => event.type === 'tool_output')?.payload.output, 'stalled')
  const retry = workflows.noteTaskMessage(
    progress([sdkAgent(0, 'progress', { agentId: 'b1', attempt: 2, startedAt: 20 })]),
  )!
  const reopened = retry.find((event) => event.type === 'subagent_status')
  assert.equal(reopened?.payload.status, 'running')
  // A lane that ended reopens only when told it was resumed.
  assert.equal(reopened?.payload.resumed, true)
  workflows.noteTaskMessage(progress([sdkAgent(0, 'done', { agentId: 'b1', attempt: 2 })]))
  await workflows.poll()
  advance(600)
  const settled = await workflows.poll()
  assert.equal(settled.find((event) => event.type === 'tool_output')?.payload.output, 'Second try worked.')
})

test("words followed by a call are not the answer: the runtime's preview is", () => {
  const tail: { offset: number; lastText?: string } = { offset: 0 }
  transcriptLineEvents(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'Let me report.' },
          { type: 'tool_use', id: 'toolu_out', name: 'StructuredOutput', input: {} },
        ],
      },
    }),
    'lane',
    tail,
  )
  assert.equal(tail.lastText, undefined)
})

test('a run folder that is missing at first is asked again, and said unreadable only once an agent started', async () => {
  let there = false
  const workflows = new ClaudeWorkflows({
    now: () => 1_000,
    readFileFrom: async () => null,
    folderReadable: async () => there,
  })
  workflows.noteTaskMessage(started)
  workflows.noteLaunch('toolu_flow', {
    status: 'async_launched',
    taskId: 'task_1',
    taskType: 'local_workflow',
    transcriptDir: DIR,
  })
  workflows.noteTaskMessage(progress([sdkAgent(0, 'start', { queuedAt: 5 })]))
  assert.equal((await workflows.poll()).filter((event) => event.type === 'workflow_updated').length, 0)
  there = true
  workflows.noteTaskMessage(progress([sdkAgent(0, 'progress', { startedAt: 6, agentId: 'a0' })]))
  assert.equal(lastWorkflow(await workflows.poll()).transcriptsReadable, true)
})

test('the child ending closes the lanes of a workflow that finished a moment before', () => {
  const { workflows } = harness()
  workflows.noteTaskMessage(started)
  workflows.noteLaunch('toolu_flow', {
    status: 'async_launched',
    taskId: 'task_1',
    taskType: 'local_workflow',
    transcriptDir: DIR,
  })
  workflows.noteTaskMessage(progress([sdkAgent(0, 'done', { agentId: 'a0', resultPreview: 'Done.' })]))
  workflows.noteTaskMessage({ type: 'system', subtype: 'task_notification', task_id: 'task_1', status: 'completed' })
  const events = workflows.endAll()
  assert.equal(events.find((event) => event.type === 'tool_output')?.payload.output, 'Done.')
  assert.equal(workflows.busy, false)
})

test('an ended agent settles only once its transcript has been read to its end', async () => {
  const lane = workflowLaneId('task_1', 0)
  const line = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Early words.' }] } })}\n`
  const last = `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Final answer.' }] } })}\n`
  let clock = 1_000
  let reads = 0
  const workflows = new ClaudeWorkflows({
    now: () => clock,
    // The first read fills a whole chunk, so more is left to read.
    readFileFrom: async (_path, offset, maxBytes) => {
      reads += 1
      if (offset === 0) return Buffer.concat([Buffer.from(line), Buffer.alloc(maxBytes - line.length, 0x20)])
      return Buffer.from(last)
    },
    folderReadable: async () => true,
  })
  workflows.noteTaskMessage(started)
  workflows.noteLaunch('toolu_flow', {
    status: 'async_launched',
    taskId: 'task_1',
    taskType: 'local_workflow',
    transcriptDir: DIR,
  })
  workflows.noteTaskMessage(progress([sdkAgent(0, 'done', { agentId: 'a0' })]))
  await workflows.poll()
  clock += 600
  const settled = await workflows.poll()
  assert.ok(reads >= 2)
  const output = settled.find((event) => event.type === 'tool_output' && event.payload.toolUseId === lane)
  assert.equal(output?.payload.output, 'Final answer.')
})
