// A Claude Code workflow, read from what the SDK reports and nothing else
// (owner, 2026-12-03): a script the agent ran with the Workflow tool, which
// the SDK reports as one `local_workflow` task. Its phases and agents come
// from the `workflow_progress` list on that task's `task_progress` and
// notification frames, and each agent's own steps from its transcript in the
// run's folder, which the Workflow call's launch answer names
// (`transcriptDir`). Nothing here asks an agent to report anything, and no
// engine of our own runs.
//
// What this hands the provider is events to stamp and deliver:
// `workflow_updated` with the workflow as a whole, and for each agent a lane
// under the Workflow call (`tool_started` with `subagentLane`), its steps and
// words as a spawned agent's are, its state as `subagent_status`, and its
// answer as the lane's output once it ends. A workflow agent cannot be sent a
// message (the runtime gives no way to), so its lane says it cannot continue.
//
// The list is undeclared in the SDK's types, so it is read defensively: an
// entry of a shape this does not know is left out, and a workflow whose
// runtime sends no list at all keeps `agentsReported: false`, which a reader
// shows as one row and says so.

import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'

import type {
  ConversationEventType,
  ConversationWorkflow,
  ConversationWorkflowAgent,
  ConversationWorkflowAgentState,
  ConversationWorkflowStatus,
} from '../../shared/conversation-runtime'
import {
  mergeWorkflowAgent,
  settleWorkflow,
  workflowAgentEnded,
  workflowLaneId,
} from '../../../packages/conversation-timeline/src/workflows'
import { inferConversationToolKind } from '../../shared/conversation/toolKind'
import { asRecord } from '../../shared/records'

/** An event for the provider to stamp with its session and deliver. */
export type WorkflowEventSpec = { type: ConversationEventType; payload: Record<string, unknown> }

/** Reads at most `maxBytes` of a file from `offset`, or null when it cannot be read. */
export type ReadFileFrom = (path: string, offset: number, maxBytes: number) => Promise<Buffer | null>

type TranscriptTail = {
  /** How far the transcript has been read: always the end of a whole line. */
  offset: number
  /** Inside a line too long to read whole, which is passed over to its end. */
  skipping?: boolean
  /** The last read reached the end of what was written: nothing is left unread. */
  atEnd?: boolean
  /** The first user message: what the agent was asked. */
  prompt?: string
  /** The latest thing it said: its answer once it ends. */
  lastText?: string
}

type TrackedAgent = {
  snapshot: ConversationWorkflowAgent
  agentId?: string
  promptPreview?: string
  /** The lane was announced. */
  laneOpen: boolean
  /** The state its lane last reported. */
  laneState?: ConversationWorkflowAgentState
  /** Its end was told to its lane, with its answer. */
  laneSettled: boolean
  endedSeenAt?: number
  tail: TranscriptTail
  /** The prompt the lane's announcement carried. */
  announcedPrompt?: string
  /** A retry opened the lane again after it had ended: its next status says so. */
  reopened?: boolean
}

type TrackedWorkflow = {
  taskId: string
  toolUseId?: string
  name?: string
  description?: string
  status: ConversationWorkflowStatus
  startedAt?: number
  endedAt?: number
  usage?: ConversationWorkflow['usage']
  phases: Map<number, string>
  agents: Map<number, TrackedAgent>
  agentsReported: boolean
  transcriptDir?: string
  transcriptsReadable?: boolean
  lastEmitted?: string
  lastMaterial?: string
  lastEmitAt: number
}

/** How often a workflow whose only change is its counts is reported again. */
export const WORKFLOW_COUNT_REPORT_MS = 5_000
/** How long after an agent ends its transcript is trusted to hold its final answer. */
export const WORKFLOW_SETTLE_MS = 500
/** How much of one transcript a single read takes in. */
const READ_CHUNK_BYTES = 1024 * 1024
/** How long one message an agent said may be, as a spawned agent's is. */
const AGENT_TEXT_CHARS = 32 * 1024

const defaultReadFileFrom: ReadFileFrom = async (path, offset, maxBytes) => {
  let handle
  try {
    handle = await open(path, 'r')
    const size = (await handle.stat()).size
    if (size <= offset) return Buffer.alloc(0)
    const length = Math.min(size - offset, maxBytes)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, offset)
    return buffer.subarray(0, bytesRead)
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

const defaultFolderReadable = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function optional<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }
}

/**
 * One `workflow_agent` entry as the runtime reports it, in our words. An
 * agent reported `start` with no `startedAt` is queued: waiting for a slot.
 * One the person skipped is skipped; any other error is a failure, which a
 * Stop later turns into cancelled. Null for an entry this does not know.
 */
export function readSdkWorkflowAgent(value: unknown, taskId: string): ConversationWorkflowAgent | null {
  const entry = asRecord(value)
  if (!entry || entry.type !== 'workflow_agent') return null
  const index = entry.index
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) return null
  const startedAt = num(entry.startedAt)
  let state: ConversationWorkflowAgentState
  switch (entry.state) {
    case 'start':
      state = startedAt === undefined ? 'queued' : 'running'
      break
    case 'progress':
      state = 'running'
      break
    case 'done':
      state = 'done'
      break
    case 'error':
      state = entry.skipped === true ? 'skipped' : 'failed'
      break
    default:
      return null
  }
  const tool = text(entry.lastToolName)
  const summary = text(entry.lastToolSummary)
  const phaseIndex = entry.phaseIndex
  return {
    index,
    laneId: workflowLaneId(taskId, index),
    label: text(entry.label) ?? `#${index}`,
    state,
    ...(typeof phaseIndex === 'number' && Number.isSafeInteger(phaseIndex) ? { phaseIndex } : {}),
    ...optional('model', text(entry.model)),
    ...optional('attempt', num(entry.attempt)),
    ...optional('tokens', num(entry.tokens)),
    ...optional('toolCalls', num(entry.toolCalls)),
    ...optional('durationMs', num(entry.durationMs)),
    ...optional('queuedAt', num(entry.queuedAt)),
    ...optional('startedAt', startedAt),
    ...optional('lastStep', tool ? (summary ? `${tool}: ${summary}` : tool) : undefined),
    ...optional('resultPreview', text(entry.resultPreview)),
    ...optional('error', state === 'failed' ? text(entry.error) : undefined),
  }
}

/** A tool result's words, from its blocks of text. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block) => {
      const record = asRecord(block)
      return record?.type === 'text' && typeof record.text === 'string' ? record.text : ''
    })
    .filter(Boolean)
    .join('\n')
}

/**
 * One line of an agent's transcript as the events of its lane: what it said
 * as `subagent_message`, each tool it called as a `tool_started` inside the
 * lane, and each result as that step's `tool_output`. The first message it
 * was handed is its prompt, kept on `tail` rather than told. Lines of other
 * kinds say nothing here.
 */
export function transcriptLineEvents(line: string, laneId: string, tail: TranscriptTail): WorkflowEventSpec[] {
  let record: Record<string, unknown> | null
  try {
    record = asRecord(JSON.parse(line))
  } catch {
    return []
  }
  const message = asRecord(record?.message)
  if (!record || !message) return []
  const content = message.content
  const events: WorkflowEventSpec[] = []
  if (record.type === 'user') {
    if (typeof content === 'string') {
      if (tail.prompt === undefined && content.trim()) tail.prompt = content
      return []
    }
    if (!Array.isArray(content)) return []
    for (const block of content.map(asRecord)) {
      if (block?.type === 'text' && tail.prompt === undefined && typeof block.text === 'string' && block.text.trim()) {
        tail.prompt = block.text
        continue
      }
      if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      events.push({
        type: 'tool_output',
        payload: {
          toolCallId: block.tool_use_id,
          toolUseId: block.tool_use_id,
          output: resultText(block.content),
          status: block.is_error === true ? 'error' : 'ok',
          isError: block.is_error === true,
          parentToolUseId: laneId,
        },
      })
    }
    return events
  }
  if (record.type !== 'assistant' || !Array.isArray(content)) return []
  for (const block of content.map(asRecord)) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      tail.lastText = block.text
      const truncated = block.text.length > AGENT_TEXT_CHARS
      events.push({
        type: 'subagent_message',
        payload: {
          parentToolUseId: laneId,
          text: truncated ? block.text.slice(0, AGENT_TEXT_CHARS) : block.text,
          ...(truncated ? { truncated } : {}),
        },
      })
      continue
    }
    if (block?.type !== 'tool_use' || typeof block.name !== 'string' || typeof block.id !== 'string') continue
    const input = asRecord(block.input) ?? {}
    const lane = block.name === 'Agent' || block.name === 'Task'
    const subagentType = lane && typeof input.subagent_type === 'string' ? input.subagent_type.trim() : ''
    events.push({
      type: 'tool_started',
      payload: {
        toolCallId: block.id,
        toolUseId: block.id,
        tool: block.name,
        name: block.name,
        kind: inferConversationToolKind(block.name),
        input: JSON.parse(
          JSON.stringify({
            ...input,
            ...(typeof input.file_path === 'string' ? { path: input.file_path } : {}),
            ...(typeof input.old_string === 'string' ? { oldText: input.old_string } : {}),
            ...(typeof input.new_string === 'string' ? { newText: input.new_string } : {}),
          }),
        ),
        parentToolUseId: laneId,
        ...(lane ? { subagentLane: true, ...(subagentType ? { subagentType } : {}) } : {}),
      },
    })
  }
  // Words followed by a call are not its answer: an agent that ends on a call
  // (a structured result) answers with what the runtime reports of it.
  const last = asRecord(content.at(-1))
  if (last?.type === 'tool_use') delete tail.lastText
  return events
}

const LANE_STATUS: Readonly<Record<ConversationWorkflowAgentState, string>> = {
  queued: 'running',
  running: 'running',
  done: 'completed',
  failed: 'failed',
  cancelled: 'stopped',
  skipped: 'stopped',
}

/**
 * The workflows one session's child runs, from the frames the SDK sends about
 * them, and the reading of their agents' transcripts.
 */
export class ClaudeWorkflows {
  private readonly workflows = new Map<string, TrackedWorkflow>()
  /** Launch answers that arrived before their task said what it was. */
  private readonly launches = new Map<string, { transcriptDir?: string; toolUseId: string }>()
  private readonly now: () => number
  private readonly readFileFrom: ReadFileFrom
  private readonly folderReadable: (path: string) => Promise<boolean>

  constructor(
    options: {
      now?: () => number
      readFileFrom?: ReadFileFrom
      folderReadable?: (path: string) => Promise<boolean>
    } = {},
  ) {
    this.now = options.now ?? Date.now
    this.readFileFrom = options.readFileFrom ?? defaultReadFileFrom
    this.folderReadable = options.folderReadable ?? defaultFolderReadable
  }

  /** The workflow's task a Workflow call started, for Stop: by the call's id. */
  taskIdForCall(toolUseId: string): string | undefined {
    for (const workflow of this.workflows.values())
      if (workflow.toolUseId === toolUseId && workflow.status === 'running') return workflow.taskId
    return undefined
  }

  /** Whether any workflow still has something to read or report. */
  get busy(): boolean {
    for (const workflow of this.workflows.values()) {
      if (workflow.status === 'running') return true
      for (const agent of workflow.agents.values()) if (agent.laneOpen && !agent.laneSettled) return true
    }
    return false
  }

  /**
   * The Workflow call's launch answer (its structured result): the run's
   * folder, where each agent's transcript is written.
   */
  noteLaunch(toolUseId: string, structured: unknown): WorkflowEventSpec[] {
    const result = asRecord(structured)
    const taskId = text(result?.taskId)
    if (!result || !taskId || result.status !== 'async_launched') return []
    const transcriptDir = text(result.transcriptDir)
    const workflow = this.workflows.get(taskId)
    if (!workflow) {
      // A background agent's launch answers the same way; only a workflow's
      // names a run.
      if (result.taskType !== 'local_workflow' && !text(result.runId) && !transcriptDir) return []
      this.launches.set(taskId, { toolUseId, ...(transcriptDir ? { transcriptDir } : {}) })
      return []
    }
    workflow.toolUseId ??= toolUseId
    if (transcriptDir) workflow.transcriptDir = transcriptDir
    return [...this.report(workflow, true), ...this.laneEvents(workflow)]
  }

  /**
   * A `task_*` system message: the events it means, or null when it is not
   * about a workflow.
   */
  noteTaskMessage(message: Record<string, unknown>): WorkflowEventSpec[] | null {
    const taskId = text(message.task_id)
    if (!taskId) return null
    let workflow = this.workflows.get(taskId)
    if (!workflow) {
      if (message.subtype !== 'task_started' || message.task_type !== 'local_workflow') return null
      const launch = this.launches.get(taskId)
      this.launches.delete(taskId)
      workflow = {
        taskId,
        status: 'running',
        startedAt: this.now(),
        phases: new Map(),
        agents: new Map(),
        agentsReported: false,
        lastEmitAt: 0,
        ...optional('toolUseId', text(message.tool_use_id) ?? launch?.toolUseId),
        ...optional('transcriptDir', launch?.transcriptDir),
      }
      this.workflows.set(taskId, workflow)
    }
    this.apply(workflow, message)
    return [...this.report(workflow), ...this.laneEvents(workflow)]
  }

  /**
   * The child is gone, and its workflows with it: each still running is
   * stopped, and every lane still open is closed, a workflow's that ended a
   * moment ago included, since nothing more will be read for it.
   */
  endAll(): WorkflowEventSpec[] {
    const events: WorkflowEventSpec[] = []
    for (const workflow of this.workflows.values()) {
      if (workflow.status === 'running') {
        workflow.status = 'stopped'
        workflow.endedAt = this.now()
        events.push(...this.report(workflow, true))
      }
      events.push(...this.laneEvents(workflow, true))
    }
    return events
  }

  /**
   * Read on in each agent's transcript: its new steps and words, and its
   * answer once it has ended and its transcript has had time to say so.
   */
  async poll(): Promise<WorkflowEventSpec[]> {
    const events: WorkflowEventSpec[] = []
    for (const workflow of this.workflows.values()) {
      // The run's folder may not exist the moment the run starts: it is
      // asked again until it does, and said to be unreadable only once an
      // agent has started and it is still missing.
      if (workflow.transcriptDir && workflow.transcriptsReadable !== true) {
        const readable = await this.folderReadable(workflow.transcriptDir)
        const started = [...workflow.agents.values()].some((agent) => agent.agentId !== undefined)
        const said = readable ? true : started ? false : undefined
        if (said !== undefined && said !== workflow.transcriptsReadable) {
          workflow.transcriptsReadable = said
          events.push(...this.report(workflow, true))
        }
      }
      for (const agent of workflow.agents.values()) {
        if (!agent.laneOpen || agent.laneSettled) continue
        if (workflow.transcriptDir && workflow.transcriptsReadable && agent.agentId)
          events.push(...(await this.readTranscript(workflow, agent)))
        events.push(...this.settleLane(workflow, agent))
      }
    }
    return events
  }

  private async readTranscript(workflow: TrackedWorkflow, agent: TrackedAgent): Promise<WorkflowEventSpec[]> {
    const path = join(workflow.transcriptDir!, `agent-${agent.agentId}.jsonl`)
    const chunk = await this.readFileFrom(path, agent.tail.offset, READ_CHUNK_BYTES)
    // A read shorter than a whole chunk took in everything written so far.
    agent.tail.atEnd = !chunk || chunk.length < READ_CHUNK_BYTES
    if (!chunk || chunk.length === 0) return []
    // Only whole lines are read: the rest waits for its end to be written,
    // and is read again from its start then, so no character is cut.
    const end = chunk.lastIndexOf(0x0a)
    if (end < 0) {
      // A line longer than a whole read: passed over, to the next one.
      if (chunk.length >= READ_CHUNK_BYTES) {
        agent.tail.offset += chunk.length
        agent.tail.skipping = true
      }
      return []
    }
    agent.tail.offset += end + 1
    const lines = chunk.subarray(0, end).toString('utf8').split('\n')
    if (agent.tail.skipping) {
      lines.shift()
      agent.tail.skipping = false
    }
    const events: WorkflowEventSpec[] = []
    for (const line of lines)
      if (line.trim()) events.push(...transcriptLineEvents(line, agent.snapshot.laneId, agent.tail))
    // The whole prompt, once the transcript gives it, replaces the preview.
    if (agent.tail.prompt && agent.tail.prompt !== agent.announcedPrompt)
      events.unshift(this.laneStart(workflow, agent))
    return events
  }

  /** An ended agent's answer, once its transcript has had time to hold it. */
  private settleLane(workflow: TrackedWorkflow, agent: TrackedAgent): WorkflowEventSpec[] {
    const state = agent.snapshot.state
    if (state === 'queued' || state === 'running') return []
    agent.endedSeenAt ??= this.now()
    const readable = workflow.transcriptDir !== undefined && workflow.transcriptsReadable === true && agent.agentId
    // Its answer is the transcript's last words, so the lane settles only
    // once the transcript has been read to its end after the wait.
    if (readable && (this.now() - agent.endedSeenAt < WORKFLOW_SETTLE_MS || agent.tail.atEnd !== true)) return []
    agent.laneSettled = true
    const answer = agent.tail.lastText ?? agent.snapshot.resultPreview ?? agent.snapshot.error ?? ''
    const status = state === 'done' ? 'ok' : state === 'failed' ? 'error' : 'stopped'
    return [
      {
        type: 'tool_output',
        payload: {
          toolCallId: agent.snapshot.laneId,
          toolUseId: agent.snapshot.laneId,
          output: answer,
          status,
          isError: state === 'failed',
          backgroundResult: true,
          ...optional('parentToolUseId', workflow.toolUseId),
        },
      },
    ]
  }

  // Folds one frame into the workflow.
  private apply(workflow: TrackedWorkflow, message: Record<string, unknown>): void {
    const name = text(message.workflow_name)
    if (name) workflow.name = name
    // A task_progress frame's description names the latest agent, not the
    // workflow: only the start's describes the workflow itself.
    if (message.subtype === 'task_started') {
      const description = text(message.description)
      if (description) workflow.description = description
    }
    const usage = asRecord(message.usage)
    if (usage)
      workflow.usage = {
        totalTokens: num(usage.total_tokens) ?? 0,
        toolUses: num(usage.tool_uses) ?? 0,
        durationMs: num(usage.duration_ms) ?? 0,
      }
    const list = message.workflow_progress
    if (Array.isArray(list)) {
      for (const value of list) {
        const entry = asRecord(value)
        if (entry?.type === 'workflow_phase') {
          const index = entry.index
          const title = text(entry.title)
          if (typeof index === 'number' && Number.isSafeInteger(index) && title) workflow.phases.set(index, title)
          continue
        }
        const read = readSdkWorkflowAgent(entry, workflow.taskId)
        if (!read) continue
        workflow.agentsReported = true
        const phaseIndex = entry?.phaseIndex
        const phaseTitle = text(entry?.phaseTitle)
        if (typeof phaseIndex === 'number' && phaseTitle && !workflow.phases.has(phaseIndex))
          workflow.phases.set(phaseIndex, phaseTitle)
        const known = workflow.agents.get(read.index)
        const merged = mergeWorkflowAgent(known?.snapshot, read)
        const tracked: TrackedAgent = known ?? {
          snapshot: merged,
          laneOpen: false,
          laneSettled: false,
          tail: { offset: 0 },
        }
        tracked.snapshot = merged
        const agentId = text(entry?.agentId)
        // A retry runs as a new agent with a transcript of its own, and its
        // lane, settled on the attempt before, is open again.
        if (agentId && agentId !== tracked.agentId) {
          const retry = tracked.agentId !== undefined
          tracked.agentId = agentId
          tracked.tail = { offset: 0, ...optional('prompt', tracked.tail.prompt) }
          if (retry && !workflowAgentEnded(merged.state)) {
            tracked.reopened = tracked.laneSettled || tracked.laneState !== undefined
            tracked.laneSettled = false
            tracked.laneState = undefined
            tracked.endedSeenAt = undefined
          }
        }
        // When it ended, by this machine's clock: what tells a failure the
        // workflow's Stop caused from one that came before it.
        if (workflowAgentEnded(merged.state) && merged.endedAt === undefined)
          tracked.snapshot = { ...merged, endedAt: this.now() }
        const preview = text(entry?.promptPreview)
        if (preview) tracked.promptPreview = preview
        workflow.agents.set(read.index, tracked)
      }
    }
    // Between full lists the runtime sends only each agent's count of calls.
    if (Array.isArray(message.workflow_agent_tool_calls))
      for (const value of message.workflow_agent_tool_calls) {
        const entry = asRecord(value)
        const agent = typeof entry?.index === 'number' ? workflow.agents.get(entry.index) : undefined
        const calls = num(entry?.toolCalls)
        if (agent && calls !== undefined) agent.snapshot = { ...agent.snapshot, toolCalls: calls }
      }
    const ended = this.endOf(message)
    if (ended && workflow.status === 'running') {
      workflow.status = ended
      workflow.endedAt = num(asRecord(message.patch)?.end_time) ?? this.now()
    }
  }

  // How a frame says the workflow ended, if it does.
  private endOf(message: Record<string, unknown>): ConversationWorkflowStatus | null {
    const status =
      message.subtype === 'task_notification'
        ? message.status
        : message.subtype === 'task_updated'
          ? asRecord(message.patch)?.status
          : undefined
    if (status === 'completed') return 'completed'
    if (status === 'failed') return 'failed'
    if (status === 'stopped' || status === 'killed') return 'stopped'
    return null
  }

  private snapshot(workflow: TrackedWorkflow): ConversationWorkflow {
    return settleWorkflow({
      taskId: workflow.taskId,
      ...optional('toolUseId', workflow.toolUseId),
      ...optional('name', workflow.name),
      ...optional('description', workflow.description),
      status: workflow.status,
      ...optional('startedAt', workflow.startedAt),
      ...optional('endedAt', workflow.endedAt),
      ...optional('usage', workflow.usage),
      phases: [...workflow.phases].map(([index, title]) => ({ index, title })).sort((a, b) => a.index - b.index),
      agents: [...workflow.agents.values()].map((agent) => agent.snapshot).sort((a, b) => a.index - b.index),
      agentsReported: workflow.agentsReported,
      ...optional('transcriptsReadable', workflow.transcriptsReadable),
    })
  }

  // The workflow as a whole, when a reader would see it differently: at once
  // for a change of state, and at most every few seconds for counts alone.
  private report(workflow: TrackedWorkflow, force = false): WorkflowEventSpec[] {
    const snapshot = this.snapshot(workflow)
    // Settled here too, so the tracked agents read as the reader will.
    for (const agent of snapshot.agents) {
      const tracked = workflow.agents.get(agent.index)
      if (tracked && tracked.snapshot.state !== agent.state) tracked.snapshot = agent
    }
    const whole = JSON.stringify(snapshot)
    if (whole === workflow.lastEmitted) return []
    const material = JSON.stringify({
      status: snapshot.status,
      phases: snapshot.phases,
      reported: snapshot.agentsReported,
      readable: snapshot.transcriptsReadable,
      agents: snapshot.agents.map((agent) => [
        agent.index,
        agent.state,
        agent.phaseIndex,
        agent.attempt,
        agent.lastStep,
      ]),
      toolUseId: snapshot.toolUseId,
      name: snapshot.name,
    })
    const now = this.now()
    if (!force && material === workflow.lastMaterial && now - workflow.lastEmitAt < WORKFLOW_COUNT_REPORT_MS) return []
    workflow.lastEmitted = whole
    workflow.lastMaterial = material
    workflow.lastEmitAt = now
    return [{ type: 'workflow_updated', payload: snapshot as unknown as Record<string, unknown> }]
  }

  // Each agent's lane: announced once it starts, its state told as it moves.
  // A queued agent has no lane yet: there is nothing in it to read.
  private laneEvents(workflow: TrackedWorkflow, closing = false): WorkflowEventSpec[] {
    if (!workflow.toolUseId) return []
    const events: WorkflowEventSpec[] = []
    for (const agent of workflow.agents.values()) {
      const state = agent.snapshot.state
      if (!agent.laneOpen) {
        if (state === 'queued') continue
        agent.laneOpen = true
        events.push(this.laneStart(workflow, agent))
      }
      if (agent.laneState !== state) {
        agent.laneState = state
        events.push({
          type: 'subagent_status',
          payload: {
            toolUseId: agent.snapshot.laneId,
            status: LANE_STATUS[state],
            background: true,
            description: agent.snapshot.label,
            canContinue: false,
            ...(agent.snapshot.tokens !== undefined || agent.snapshot.durationMs !== undefined
              ? {
                  usage: {
                    totalTokens: agent.snapshot.tokens ?? 0,
                    toolUses: agent.snapshot.toolCalls ?? 0,
                    durationMs: agent.snapshot.durationMs ?? 0,
                  },
                }
              : {}),
            ...(state !== 'running' && state !== 'queued' ? { endedAt: this.now() } : {}),
            ...(state === 'failed' && agent.snapshot.error ? { error: agent.snapshot.error } : {}),
            // A lane that ended reopens only when told it was resumed.
            ...(agent.reopened && state === 'running' ? { resumed: true } : {}),
          },
        })
        if (state === 'running') agent.reopened = false
      }
      // The child is gone: nothing more will be read, so the lane ends now.
      if (closing && !agent.laneSettled && state !== 'queued') {
        agent.endedSeenAt = this.now() - WORKFLOW_SETTLE_MS
        events.push(...this.settleLane({ ...workflow, transcriptsReadable: false }, agent))
      }
    }
    return events
  }

  private laneStart(workflow: TrackedWorkflow, agent: TrackedAgent): WorkflowEventSpec {
    const prompt = agent.tail.prompt ?? agent.promptPreview
    agent.announcedPrompt = prompt
    return {
      type: 'tool_started',
      payload: {
        toolCallId: agent.snapshot.laneId,
        toolUseId: agent.snapshot.laneId,
        // not-copy: the name of the CLI's tool for agents, which the chat's rows compare.
        tool: 'Agent',
        // not-copy: the name of the CLI's tool for agents, which the chat's rows compare.
        name: 'Agent',
        kind: 'subagent',
        subagentLane: true,
        input: { description: agent.snapshot.label, ...(prompt ? { prompt } : {}) },
        parentToolUseId: workflow.toolUseId,
        ...optional('startedAt', agent.snapshot.startedAt),
      },
    }
  }
}
