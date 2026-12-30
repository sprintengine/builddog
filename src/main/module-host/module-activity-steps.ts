// A chat's events grouped into the steps that an extension reads (SDK
// `getActivityService`, `steps` and `followSteps`).
//
// The events are folded by the timeline package, exactly as the chat view folds
// them, and the runs of work are split where the agent thought or wrote
// (`partitionWorkTimeline`; the chat itself splits them only at its words). So the words of a step are the words that the chat
// shows above those calls, whichever agent wrote them: nothing here reads a
// provider's own events, and a field that its agent did not give is absent.

import type { ConversationEvent } from '../../shared/conversation-runtime'
import type {
  ActivityCall,
  ActivityLane,
  ActivityMessage,
  ActivityStep,
  ActivityStepItems,
  ActivityStepsPage,
  ActivityTurn,
} from '../../shared/modules/activity-service'
import {
  isEarlierLaneTurn,
  type ReasoningSegment,
  type TranscriptEntry,
  type TranscriptToolEntry,
  createConversationProjectionState,
  laneOf,
  lineCountedStep,
  partitionWorkTimeline,
  placeAgentMessages,
  presentAgentFailure,
  stepLineCounts,
  stepWentWrong,
  syncConversationProjection,
  toolPresentationInput,
} from '../../../packages/conversation-timeline/src/public'
import {
  presentToolItem,
  presentedToolKind,
  summarizeToolGroup,
} from '../../../packages/conversation-protocol/src/public'
import { quotesToPlainText } from '../../shared/chat-quotes'
import { copy } from '../../shared/copy'

/** The most characters of any one text (`said`, `thought`, `reply`, a message). */
export const MAX_STEP_TEXT_CHARS = 32_768
const MAX_CALL_FILES = 100
const MAX_LINE_CHARS = 300

type AssistantEntry = Extract<TranscriptEntry, { kind: 'assistant' }>
type UserEntry = Extract<TranscriptEntry, { kind: 'user' }>
type TurnItems = Pick<ActivityStepItems, 'steps' | 'lanes'> & { turn: ActivityTurn | null }

/**
 * Folds one chat's events, however often they are read again as the chat goes
 * on. An item that did not change keeps its identity from one read to the next.
 */
export type ActivityStepsReader = { read(events: readonly ConversationEvent[]): ActivityStepItems }

export function createActivityStepsReader(): ActivityStepsReader {
  // One array for good: the fold starts over when it is handed another.
  const noLocalSends: [] = []
  let state = createConversationProjectionState([], noLocalSends)
  const turns = new WeakMap<AssistantEntry, { tools: TranscriptToolEntry[]; steered: boolean; items: TurnItems }>()
  const messages = new WeakMap<UserEntry, { turnId: string | null; message: ActivityMessage | null }>()

  return {
    read(events) {
      state = syncConversationProjection(state, events, noLocalSends)
      const { entries } = state.projection
      const steered = steeredTurns(events)
      const toolsOf = new Map<string, TranscriptToolEntry[]>()
      for (const entry of entries) {
        if (entry.kind !== 'tool') continue
        const tools = toolsOf.get(entry.turnId)
        if (tools) tools.push(entry)
        else toolsOf.set(entry.turnId, [entry])
      }
      const items: ActivityStepItems = { turns: [], messages: [], steps: [], lanes: [] }
      entries.forEach((entry, index) => {
        if (entry.kind === 'user') {
          const turnId = turnAfter(entries, index)
          let known = messages.get(entry)
          if (!known || known.turnId !== turnId)
            messages.set(entry, (known = { turnId, message: messageOf(entry, turnId) }))
          if (known.message) items.messages.push(known.message)
        } else if (entry.kind === 'assistant') {
          const tools = toolsOf.get(entry.turnId) ?? []
          const wasSteered = steered.has(entry.turnId)
          let known = turns.get(entry)
          if (!known || known.steered !== wasSteered || !sameTools(known.tools, tools))
            turns.set(entry, (known = { tools, steered: wasSteered, items: turnItems(entry, tools, wasSteered) }))
          if (known.items.turn) items.turns.push(known.items.turn)
          items.steps.push(...known.items.steps)
          items.lanes.push(...known.items.lanes)
        }
      })
      items.steps = inOrder(items.steps)
      items.lanes = inOrder(items.lanes)
      return items
    },
  }
}

function sameTools(a: readonly TranscriptToolEntry[], b: readonly TranscriptToolEntry[]): boolean {
  return a.length === b.length && a.every((tool, index) => tool === b[index])
}

/** The turns that ended because the person's next message joined the work. */
function steeredTurns(events: readonly ConversationEvent[]): Set<string> {
  const steered = new Set<string>()
  for (const { type, payload } of events)
    if (type === 'turn_completed' && payload?.steered === true && typeof payload.turnId === 'string')
      steered.add(payload.turnId)
  return steered
}

/** The turn that a message opened: the one drawn under it. Null for one still waiting for its turn. */
function turnAfter(entries: readonly TranscriptEntry[], index: number): string | null {
  for (let next = index + 1; next < entries.length; next += 1) {
    const entry = entries[next]!
    if (entry.kind === 'user') return null
    if (entry.kind === 'assistant') return entry.turnId
  }
  return null
}

/** By the time they started. One that has no time stays behind the one before it. */
function inOrder<T extends { startedAt?: number }>(items: T[]): T[] {
  let last = 0
  return items
    .map((item) => ({ item, at: (last = item.startedAt ?? last) }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item)
}

type Text = { text: string; cut?: true }

function textOf(...parts: readonly string[]): Text | null {
  const text = parts
    .filter((part) => part.trim())
    .join('\n\n')
    .trim()
  if (!text) return null
  return text.length > MAX_STEP_TEXT_CHARS ? { text: text.slice(0, MAX_STEP_TEXT_CHARS), cut: true } : { text }
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, MAX_LINE_CHARS)

/**
 * The person's message; null for one that Studio sent by itself. What the
 * person wrote to a sub-agent is sent by Studio too, which asks the chat to
 * pass it on, but the words in `subagentMessage` are the person's.
 */
function messageOf(entry: UserEntry, turnId: string | null): ActivityMessage | null {
  if (entry.origin && !entry.subagentMessage) return null
  const text = textOf(quotesToPlainText(entry.subagentMessage?.text ?? entry.text))
  const images = entry.storedAttachments?.length ?? 0
  return {
    id: entry.id,
    ...(entry.seq === undefined ? {} : { seq: entry.seq }),
    turnId,
    laneId: entry.subagentMessage?.toolUseId ?? null,
    ...(entry.createdAt === undefined ? {} : { at: entry.createdAt }),
    text: text?.text ?? '',
    ...(text?.cut ? { textCut: true } : {}),
    ...(images ? { images } : {}),
  }
}

const TURN_STATES = {
  streaming: 'running',
  complete: 'completed',
  failed: 'failed',
  interrupted: 'interrupted',
} as const

function turnItems(entry: AssistantEntry, tools: TranscriptToolEntry[], steered: boolean): TurnItems {
  // A lane whose start is on an earlier page is drawn in a turn of its own that
  // the log does not have.
  const turnId = isEarlierLaneTurn(entry.turnId) ? null : entry.turnId
  const reply = textOf(entry.text)
  const thought = textOf(entry.reasoning)
  const found: TurnItems = { turn: null, steps: [], lanes: [] }
  if (turnId === null) {
    for (const tool of tools) collectLane(tool, { turnId, parentId: null, stepId: null }, found)
    return found
  }
  const state = TURN_STATES[entry.status]
  found.turn = {
    id: turnId,
    state,
    ...(entry.modelId ? { model: entry.modelId } : {}),
    ...(entry.startedAt === undefined ? {} : { startedAt: entry.startedAt }),
    ...(entry.completedAt === undefined || state === 'running' ? {} : { endedAt: entry.completedAt }),
    ...(reply ? { reply: reply.text } : {}),
    ...(reply?.cut ? { replyCut: true } : {}),
    ...(thought ? { thought: thought.text } : {}),
    ...(thought?.cut ? { thoughtCut: true } : {}),
    ...(state === 'failed' ? { error: failureOf(entry) } : {}),
    ...(steered ? { steered: true } : {}),
  }
  collectSteps(
    {
      turnId,
      laneId: null,
      tools,
      prose: entry.intermediateText,
      reasoning: entry.reasoningSegments,
      open: state === 'running' && !reply && !thought,
    },
    found,
  )
  return found
}

function failureOf(entry: AssistantEntry): string {
  const { title, sentence } = presentAgentFailure(
    { failure: entry.failure, reason: entry.failureReason, detail: entry.failureDetail },
    { agentName: copy.main.moduleHost.moduleActivity.theAgent },
  )
  return `${title}. ${sentence}`.slice(0, MAX_STEP_TEXT_CHARS)
}

type Run = {
  turnId: string | null
  laneId: string | null
  tools: TranscriptToolEntry[]
  prose?: { text: string; beforeToolUseId: string }[]
  reasoning?: ReasoningSegment[]
  /** The words that reached the log cut short already. */
  cutTexts?: ReadonlySet<string>
  /** Whether the agent may still make the next call of the last step. */
  open: boolean
}

function collectSteps(run: Run, found: TurnItems): void {
  const written = <T extends { text: string }>(parts: T[] | undefined) => parts?.filter((part) => part.text.trim())
  const parts = partitionWorkTimeline(run.tools, written(run.prose), written(run.reasoning))
  parts.forEach((part, index) => {
    const tools = part.tools.flatMap(withCallsInside)
    const step = stepOf(part, tools, run, run.open && index === parts.length - 1)
    found.steps.push(step)
    for (const tool of tools)
      if (tool.subagentLane) collectLane(tool, { turnId: run.turnId, parentId: run.laneId, stepId: step.id }, found)
  })
}

/** A call, with the calls made inside it unless it is a lane, whose calls are its own steps. */
function withCallsInside(tool: TranscriptToolEntry): TranscriptToolEntry[] {
  return tool.subagentLane ? [tool] : [tool, ...(tool.children ?? []).flatMap(withCallsInside)]
}

function stepOf(
  part: ReturnType<typeof partitionWorkTimeline>[number],
  tools: TranscriptToolEntry[],
  run: Run,
  open: boolean,
): ActivityStep {
  const calls = tools.map(callOf)
  const said = textOf(...part.text)
  const saidCut = said?.cut || part.text.some((text) => run.cutTexts?.has(text))
  const thought = textOf(...(part.reasoning ?? []).map((segment) => segment.text))
  const settled = tools.filter((tool) => tool.status !== 'running')
  const running = open || settled.length < tools.length
  const ends = calls.flatMap((call) => (call.endedAt === undefined ? [] : [call.endedAt]))
  const startedAt = calls.find((call) => call.startedAt !== undefined)?.startedAt
  return {
    id: calls[0]!.id,
    turnId: run.turnId,
    laneId: run.laneId,
    ...(said ? { said: said.text } : {}),
    ...(saidCut ? { saidCut: true } : {}),
    ...(thought ? { thought: thought.text } : {}),
    ...(thought?.cut ? { thoughtCut: true } : {}),
    summary:
      calls.length === 1 || settled.length === 0
        ? calls.at(-1)!.summary
        : summarizeToolGroup(settled.map(toolPresentationInput)),
    calls,
    ...linesOf(calls),
    failed: calls.filter((call) => call.failed).length,
    state: running ? 'running' : 'done',
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(running || ends.length === 0 ? {} : { endedAt: Math.max(...ends) }),
  }
}

/** The lines that several changes added and removed; nothing where no count is known. */
function linesOf(changes: readonly { added?: number; removed?: number }[]): { added?: number; removed?: number } {
  const known = changes.filter((change) => change.added !== undefined || change.removed !== undefined)
  if (known.length === 0) return {}
  return {
    added: known.reduce((sum, change) => sum + (change.added ?? 0), 0),
    removed: known.reduce((sum, change) => sum + (change.removed ?? 0), 0),
  }
}

function callOf(tool: TranscriptToolEntry): ActivityCall {
  const item = toolPresentationInput(tool)
  const kind = presentedToolKind(item)
  const status = tool.status === 'running' ? 'running' : (tool.outputStatus ?? 'ok')
  // A change that did not go through changed no lines.
  const changed = status === 'ok'
  const counted = changed ? stepLineCounts(lineCountedStep(tool)) : undefined
  const reported = (tool.changedFiles ?? []).slice(0, MAX_CALL_FILES)
  const path = kind === 'file_read' || kind === 'file_edit' || kind === 'file_write' ? inputPath(tool) : undefined
  const files = reported.length
    ? reported.map((file) => (changed ? { ...file } : { path: file.path }))
    : path
      ? [{ path, ...counted }]
      : []
  return {
    id: tool.id,
    name: tool.name,
    kind,
    summary: oneLine(presentToolItem(item).title),
    status,
    failed: stepWentWrong(tool),
    ...(tool.startedAt === undefined ? {} : { startedAt: tool.startedAt }),
    ...(tool.completedAt === undefined || status === 'running' ? {} : { endedAt: tool.completedAt }),
    files,
    ...(counted ?? (changed ? linesOf(tool.changedFiles ?? []) : {})),
    ...(tool.truncated ? { outputCut: true } : {}),
  }
}

function inputPath(tool: TranscriptToolEntry): string | undefined {
  const input = tool.input
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const path = input.path ?? input.file_path ?? input.filePath
  return typeof path === 'string' && path ? path : undefined
}

function collectLane(
  tool: TranscriptToolEntry,
  from: { turnId: string | null; parentId: string | null; stepId: string | null },
  found: TurnItems,
): void {
  const { task, subagentType } = laneOf(tool)
  const state = laneState(tool)
  const placed = placeAgentMessages(tool)
  const after = placed.afterSteps.map((message) => message.text)
  const reply = textOf(state === 'running' ? '' : (tool.output ?? '')) ?? textOf(...after)
  const name = oneLine(task)
  found.lanes.push({
    id: tool.id,
    ...from,
    ...(name ? { name } : {}),
    ...(subagentType ? { kind: subagentType } : {}),
    state,
    // The stand-in for a lane from an earlier page has the time that it was
    // first heard of here, which is not when it started.
    ...(tool.startedAt === undefined || from.turnId === null ? {} : { startedAt: tool.startedAt }),
    ...(tool.completedAt === undefined || state === 'running' ? {} : { endedAt: tool.completedAt }),
    ...(reply ? { reply: reply.text } : {}),
    ...(reply?.cut || (reply && tool.truncated && state !== 'running') ? { replyCut: true } : {}),
    ...(tool.agent?.error ? { error: tool.agent.error } : {}),
  })
  collectSteps(
    {
      turnId: from.turnId,
      laneId: tool.id,
      tools: tool.children ?? [],
      prose: placed.beforeSteps,
      cutTexts: new Set(tool.messages?.flatMap((message) => (message.truncated ? [message.text] : []))),
      open: state === 'running' && after.length === 0,
    },
    found,
  )
}

function laneState(tool: TranscriptToolEntry): ActivityLane['state'] {
  if (tool.agent) return tool.agent.state
  if (tool.status === 'running') return 'running'
  if (tool.outputStatus === 'error') return 'failed'
  return tool.outputStatus === 'stopped' || tool.outputStatus === 'declined' ? 'stopped' : 'completed'
}

/** A page of a chat's steps, from the page of its log that `reader` folds. */
export function activityStepsPage(
  reader: ActivityStepsReader,
  page: { events: readonly ConversationEvent[]; hasMore: boolean; beforeCursor: number | null },
): ActivityStepsPage {
  // "Edit from here" takes the turns from its message on out of view, and its
  // event is here while those turns may be on earlier pages, which could not
  // know. The page before this one is therefore the one before that message.
  const rewound = page.events.flatMap(({ payload }) =>
    typeof payload?.rewoundFromSeq === 'number' ? [payload.rewoundFromSeq] : [],
  )
  const before = page.hasMore && page.beforeCursor !== null ? Math.min(page.beforeCursor, ...rewound) : null
  return { ...reader.read(page.events), hasMore: before !== null, before }
}
