// A conversation as one flat list of rows, for a narrow screen: the person's
// messages, what the agent thought and said, its steps in runs, the agents it
// sent off as cards of their own, and each finished turn's footer, all in the
// order they happened. It reads
// the projection every client folds (`projectConversation`), so a chat's
// events become entries in one place; this is only how a narrow screen lays
// those entries out. The phone draws it.
//
// Where the phone and the window draw the same thing differently, the
// difference is an option here (`ConversationRowsOptions`), never a reading of
// the events of its own.

import {
  atWork,
  foldWork,
  placeOfWork,
  stepStandsApart,
  turnWork,
  workingRunId,
  type WorkItem,
  type WorkWords,
} from './workRuns.js'
import { blocksWithoutWork, compactedByItself } from './projectChatRows.js'
import { presentAgentFailure, type AgentFailureAction } from './agentFailure.js'
import type { AgentFailureKind } from './protocol.js'
import { isStudioCompactionReason } from './protocol.js'
import type {
  ConversationProjection,
  SubagentAnswerEntry,
  TranscriptAgentMessage,
  TranscriptAgentState,
  TranscriptEntry,
  TranscriptToolEntry,
  TurnChanges,
  TurnRetry,
} from './conversationProjection.js'
import type { ConversationStoredImageAttachment } from './attachments.js'
import { toolObject } from './conversationTimeline.js'
import { asRecord } from './records.js'
import { outcomeWentWrong } from './stepOutcome.js'
import type { PromptCacheReading } from './promptCache.js'
import {
  presentedToolKind,
  type ConversationAgentNotice,
  type ConversationAttachedFile,
  type ConversationStudioMessageReason,
  type ConversationKnowledgeStep,
  type ConversationQuestion,
  type PresentableTool,
} from './protocol.js'

/** One step as a row draws it: the shared presentation's input, and what the row adds. */
export type RowTool = PresentableTool & {
  id: string
  output?: string
  /** The pictures the step returned beside its words, by their paths on the chat's machine: read by the step and their place here. */
  images?: string[]
  /** The input came without its file-change bodies; the detail has them. */
  inputTruncated?: boolean
  /** The lines that the step's file change added and removed, as its event carried them. */
  addedLines?: number
  removedLines?: number
  /** When the call started, by the desktop's clock: it places an agent's words between its steps. */
  startedAt?: number
  /** The agent lane this call ran inside, when an agent made it. */
  parentToolUseId?: string
  /** The step used the chat's knowledge base, as the machine that ran it marked it. */
  knowledge?: ConversationKnowledgeStep
}

/** One agent the chat spawned: its Task/Agent call, and everything reported about it since. */
export type AgentLane = {
  /** The spawning call's tool use id; every report about the agent names it. */
  id: string
  turn: string
  /** The lane this agent was spawned from, when an agent spawned it. */
  parentId?: string
  subagentType?: string
  /** What the model sent it to do. */
  task: string
  status: 'running' | 'done'
  outcome?: 'ok' | 'error' | 'stopped' | 'declined'
  agent?: TranscriptAgentState
  startedAt: number
  completedAt?: number
  /** What it came back with: the spawning call's own output, or a background agent's result. */
  report?: string
  /** What it said between its steps, in order. */
  messages: TranscriptAgentMessage[]
  /** What the person wrote to it, passed on through the chat, in order. */
  sent?: TranscriptAgentMessage[]
  /** The tool calls it made itself, in the order they started. */
  steps: RowTool[]
}

/** A picture the person sent, as their bubble draws it. */
export type SentImage = { id: string; name?: string; ref?: string }

export type PlanStatus = 'pending' | 'approved' | 'denied' | 'cancelled'
/**
 * A run of work: everything that the agent thought and did between two pieces
 * of its own words, drawn as one line that opens (`workRuns.ts`). A step that
 * stands in view, and a step that used the knowledge base, is a row of its own.
 */
type ToolsRow = {
  kind: 'tools'
  id: string
  /** Its steps; empty for a run of nothing but thinking. */
  tools: RowTool[]
  /** Its thinking and its steps in the order they happened, when it holds any thinking. */
  items?: WorkItem<RowTool>[]
  /** The agent is at work in this run now. */
  live?: true
  turn?: string
}
type QuestionRow = {
  kind: 'question'
  id: string
  questions: ConversationQuestion[]
  /** Each question's answer by its text; absent for one that got none. */
  answers?: Record<string, string>
  status: Exclude<PlanStatus, 'pending'>
}
type PlanRow = { kind: 'plan'; id: string; requestId: string; plan: string; status: PlanStatus }

export type ConversationRow =
  | {
      kind: 'message'
      id: string
      role: 'user' | 'assistant'
      text: string
      at: number
      commandId?: string
      turn?: string
      /** The files the person attached by path; only a person's message has them. */
      files?: ConversationAttachedFile[]
      /** The pictures the person sent with it; only a person's message has them. */
      images?: SentImage[]
      /**
       * A turn that failed, as the person reads it (presentAgentFailure): a
       * title, one sentence of what to do, and the provider's own words under
       * it. `text` says the title and the sentence for a view that draws only
       * the words.
       */
      failure?: {
        kind: AgentFailureKind
        title: string
        sentence: string
        actions: AgentFailureAction[]
        detail?: string
      }
    }
  /**
   * A message Studio sent the chat itself: its words without the name they
   * open with, drawn as Studio's quiet row and never as the person's bubble.
   * `turn` is the turn it opened. A launch notice carries each agent's news
   * (`notices`), which a view draws as a row per agent in place of the words.
   */
  | {
      kind: 'studio'
      id: string
      text: string
      at: number
      reason?: ConversationStudioMessageReason
      turn?: string
      notices?: ConversationAgentNotice[]
    }
  | ToolsRow
  /** An agent the chat spawned: its own card, standing between the turn's steps. */
  | { kind: 'agent'; id: string; lane: AgentLane }
  /** The provider summarised the conversation to free context. */
  | {
      kind: 'compaction'
      id: string
      trigger?: 'manual' | 'auto'
      /** Studio compacted the idle chat itself, just before its prompt cache expired. */
      beforeCacheExpiry?: true
      /** The chat's own agent asked for it, to be done once its turn ended. */
      askedByAgent?: true
      /** The person cleared the agent's context: it has none of what is above. */
      cleared?: true
      preTokens?: number
      postTokens?: number
    }
  /** The chat was handed off to a fresh session, pointed at a file of its messages, instead of being compacted. */
  | { kind: 'handoff'; id: string; preTokens?: number; sessionLost?: true; movedTo?: string; fromMachine?: string }
  /** A side question the person asked about the chat, with the answer it got. */
  | { kind: 'sideQuestion'; id: string; question: string; answer: string; truncated?: true }
  /** What a sub-agent of the chat asked, with what the person answered. */
  | ({ kind: 'subagentAnswer' } & Omit<SubagentAnswerEntry, 'kind' | 'createdAt'>)
  /** What a command the CLI ran by itself printed (`/context`, `/usage`); a `note` is the desktop's own remark. */
  | { kind: 'command'; id: string; command?: string; output: string; note?: boolean }
  /**
   * A finished turn's footer: the model it ran on, how long it took, and how
   * many steps it ran (`steps`) and how many of them went wrong (`failed`),
   * each when there were any. `reply` when the turn said anything, which its
   * footer offers to copy.
   */
  | {
      kind: 'meta'
      id: string
      modelId?: string
      durationMs?: number
      at: number
      turn?: string
      reply?: true
      steps?: number
      failed?: number
    }
  /** A plan the agent proposed; it stays in the transcript after it is answered. */
  | PlanRow
  /** A question once it is settled, with what the person picked. While it waits it is in `pending`. */
  | QuestionRow
  /**
   * What a finished turn changed. `turnSeq` opens the files and their diffs
   * when the desktop kept a checkpoint; without one the counts are all there is.
   */
  | { kind: 'diff'; id: string; turnSeq?: number; changes?: TurnChanges }

/**
 * One turn the agent answered in, by the desktop's clock: when it began, and
 * when it ended once it has. A turn still running is `streaming`; one that
 * ended without saying so (its session stopped) has neither an end nor that.
 */
export type ReplyClock = { turn: string; startedAt: number; endedAt?: number; streaming: boolean }
/** A finished turn that changed files: its counts, and its checkpoint when the desktop kept one. */
export type ChangedTurn = { id: string; at: number; turnSeq?: number; changes?: TurnChanges }
/** A request waiting on the person: its id, and the request as the projection holds it. */
export type PendingRequest = { id: string; entry: Extract<TranscriptEntry, { kind: 'approval' }> }

export type ConversationRows = {
  rows: ConversationRow[]
  /** The provider is waiting to retry a failed call in the turn running now. */
  retrying: TurnRetry | null
  pending: PendingRequest[]
  /** The command ids of the sends the log holds. */
  acknowledged: Set<string>
  /** A turn is in flight or a background agent still runs. */
  busy: boolean
  /** A turn is in flight: a send now waits for it to end. */
  turnBusy: boolean
  workingSince: number | undefined
  /** Every agent the chat spawned, nested ones included, in the order they started. */
  lanes: AgentLane[]
  plans: Record<string, { plan: string; status: PlanStatus }>
  agentTypes: Record<string, string>
  promptCache: PromptCacheReading | null
  /** Every turn that changed files, oldest first. */
  changedTurns: ChangedTurn[]
  /** Every turn the agent answered in, oldest first, with when it began and ended. */
  replies: ReplyClock[]
}

/** How a narrow screen lays the rows out, where clients differ. */
export type ConversationRowsOptions = {
  /** A step that stands in view on its own, as an agent's card does (a Studio subagent's start): never in a run, and not counted as a step. */
  staysInView?: (tool: RowTool) => boolean
  /** A step whose result is for the person to look at: never in a run, and not counted as a step. */
  shownToUser?: (tool: RowTool) => boolean
  /** The pictures a message carries, from what the log kept of them. */
  sentImages?: (attachments: readonly ConversationStoredImageAttachment[]) => SentImage[]
  /** A Studio notice's words without the name they open with. */
  studioNoticeText?: (text: string) => string
  /**
   * Leave out how the agent got there, as the chat of a project's own agent does (`projectChatRows.ts`). A step that is
   * for the person and that this screen has no card for is then a row of its own, so that it is not lost.
   */
  hideWork?: boolean
  /** Who a failed turn's words name ("Codex"); "The agent" when the view does not say. */
  agentName?: string
}

const defaultShownToUser = (tool: RowTool) => tool.name === 'GenerateImage' && tool.status !== 'error'
const defaultSentImages = (attachments: readonly ConversationStoredImageAttachment[]): SentImage[] =>
  attachments.map((attachment) => ({
    id: attachment.id,
    ...(attachment.name ? { name: attachment.name } : {}),
    ref: attachment.ref,
  }))

// A step's kind as the shared presentation names it.
function rowKind(tool: Pick<TranscriptToolEntry, 'name' | 'toolKind'>): PresentableTool['kind'] {
  return presentedToolKind({ name: tool.name, kind: tool.toolKind })
}

// The lane check on a laid-out step, which is kept: it reads the step's kind
// without asking the presentation again.
function isLaneStep(tool: TranscriptToolEntry): boolean {
  return tool.subagentLane === true || rowTool(tool).kind === 'subagent'
}

function stepStatus(tool: TranscriptToolEntry): RowTool['status'] {
  return tool.status === 'running' ? 'running' : (tool.outputStatus ?? 'ok')
}

// A lane's outcome: how its call ended, else "ok" for one that ended with no
// word on it, except a background agent whose end history never recorded.
function laneOutcome(tool: TranscriptToolEntry): AgentLane['outcome'] {
  if (tool.status === 'running') return undefined
  if (tool.outputStatus) return tool.outputStatus
  return tool.agent?.state === 'unknown' ? undefined : 'ok'
}

// Each entry's step, kept while the entry is the same object: an entry is
// never changed in place (a fold that changes one builds a new one), and the
// incremental fold keeps every entry it did not change, so a streamed word
// lays out no step again.
const rowTools = new WeakMap<TranscriptToolEntry, RowTool>()

function rowTool(tool: TranscriptToolEntry): RowTool {
  const kept = rowTools.get(tool)
  if (kept) return kept
  const step = buildRowTool(tool)
  rowTools.set(tool, step)
  return step
}

function buildRowTool(tool: TranscriptToolEntry): RowTool {
  // A lane's own call reads as the lane does wherever it is drawn as a step.
  const kind = rowKind(tool)
  const lane = tool.subagentLane === true || kind === 'subagent'
  const status = lane && tool.status !== 'running' ? (laneOutcome(tool) ?? 'ok') : stepStatus(tool)
  return {
    id: tool.id,
    name: tool.name,
    kind,
    input: tool.input,
    summary: tool.summary ?? '',
    status,
    ...(tool.startedAt !== undefined ? { startedAt: tool.startedAt } : {}),
    ...(tool.output !== undefined ? { output: tool.output } : {}),
    ...(tool.images?.length ? { images: tool.images } : {}),
    ...(tool.exitCode !== undefined ? { exitCode: tool.exitCode } : {}),
    ...(tool.inputTruncated ? { inputTruncated: true } : {}),
    ...(tool.addedLines !== undefined ? { addedLines: tool.addedLines } : {}),
    ...(tool.removedLines !== undefined ? { removedLines: tool.removedLines } : {}),
    ...(tool.parentToolUseId && tool.parentToolUseId !== tool.id ? { parentToolUseId: tool.parentToolUseId } : {}),
    ...(tool.subagentType ? { subagentType: tool.subagentType } : {}),
    ...(tool.displayTitle ? { displayTitle: tool.displayTitle } : {}),
    ...(tool.serverName ? { serverName: tool.serverName } : {}),
    ...(tool.drafting ? { drafting: true } : {}),
    ...(tool.knowledge ? { knowledge: tool.knowledge } : {}),
  }
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

// What the model sent an agent to do: the short description every Task call
// carries, else the one-line summary the provider wrote for the call, else
// what the agent said of itself.
function laneTask(tool: TranscriptToolEntry): string {
  const described = textOf(asRecord(tool.input)?.description).trim()
  if (described) return described
  return toolObject(tool) || tool.agent?.description || ''
}

// A lane is laid out once for as long as its entry stays the same, as its steps are.
const agentLanes = new WeakMap<TranscriptToolEntry, AgentLane>()

/** A lane header as the agent that it stands for. */
export function laneOf(tool: TranscriptToolEntry): AgentLane {
  const kept = agentLanes.get(tool)
  if (kept) return kept
  const lane = buildLane(tool)
  agentLanes.set(tool, lane)
  return lane
}

function buildLane(tool: TranscriptToolEntry): AgentLane {
  const subagentType = tool.subagentType || textOf(asRecord(tool.input)?.subagent_type).trim()
  const outcome = laneOutcome(tool)
  return {
    id: tool.id,
    turn: tool.turnId,
    ...(tool.parentToolUseId ? { parentId: tool.parentToolUseId } : {}),
    ...(subagentType ? { subagentType } : {}),
    task: laneTask(tool),
    status: tool.status === 'running' ? 'running' : 'done',
    ...(outcome ? { outcome } : {}),
    ...(tool.agent ? { agent: tool.agent } : {}),
    startedAt: tool.startedAt ?? 0,
    ...(tool.completedAt !== undefined && tool.status !== 'running' ? { completedAt: tool.completedAt } : {}),
    ...(tool.output ? { report: tool.output } : {}),
    messages: tool.messages ?? [],
    ...(tool.sent?.length ? { sent: tool.sent } : {}),
    steps: (tool.children ?? []).map(rowTool),
  }
}

/**
 * The rows a narrow screen draws for a projected conversation, with what the
 * screen around them reads: the requests waiting, the agents, the turns' clocks.
 */
export function deriveConversationRows(
  projection: ConversationProjection,
  options: ConversationRowsOptions = {},
): ConversationRows {
  const shownToUser = options.shownToUser ?? defaultShownToUser
  const hideWork = options.hideWork === true
  const staysInView = options.staysInView ?? (() => false)
  const sentImages = options.sentImages ?? defaultSentImages
  const noticeText = options.studioNoticeText ?? ((text: string) => text)
  const entries = projection.entries
  const rows: ConversationRow[] = []
  const pending: PendingRequest[] = []
  const acknowledged = new Set<string>()
  const plans: Record<string, { plan: string; status: PlanStatus }> = {}
  const changedTurns: ChangedTurn[] = []
  const replies: ReplyClock[] = []
  const lanes: AgentLane[] = []
  let retrying: TurnRetry | null = null
  // When this spell of work began: the message, or the turn, that opened the
  // earliest turn still running.
  let turnSince: number | undefined
  // The latest message's place in the log, which a turn's checkpoint opens
  // from when its end names none.
  let messageSeq: number | undefined

  const collectLanes = (tool: TranscriptToolEntry) => {
    if (isLaneStep(tool)) lanes.push(laneOf(tool))
    for (const child of tool.children ?? []) collectLanes(child)
  }
  const requestOf = (approval: Extract<TranscriptEntry, { kind: 'approval' }>, live: boolean) => {
    // Once its turn has ended, a request can no longer be answered, except a
    // question that no turn waits on: its answer goes to the agent as a message.
    // A turn that a steer moved on is still live as the turn that follows it.
    const status: PlanStatus =
      approval.status === 'pending' && !live && approval.blocking !== false ? 'cancelled' : approval.status
    if (status === 'pending') pending.push({ id: approval.requestId, entry: approval })
    if (approval.requestKind === 'question' && approval.questions?.length && status !== 'pending') {
      rows.push({
        kind: 'question',
        id: `question:${approval.requestId}`,
        questions: approval.questions,
        ...(status === 'approved' && approval.answers ? { answers: approval.answers } : {}),
        status,
      })
      return
    }
    if (approval.requestKind !== 'plan') return
    plans[approval.requestId] = { plan: approval.plan ?? '', status }
    rows.push({
      kind: 'plan',
      id: `plan:${approval.requestId}`,
      requestId: approval.requestId,
      plan: approval.plan ?? '',
      status,
    })
  }
  // Calls nested under a call that is not an agent are its turn's steps. A
  // workflow's agents are read on its board, not laid out under its call: a
  // workflow of twenty agents would otherwise be twenty cards here.
  const withNested = (tool: TranscriptToolEntry): TranscriptToolEntry[] =>
    isLaneStep(tool) || tool.name === 'Workflow' ? [tool] : [tool, ...(tool.children ?? []).flatMap(withNested)]
  const standsApart = (tool: TranscriptToolEntry) =>
    staysInView(rowTool(tool)) || shownToUser(rowTool(tool)) || (hideWork && stepStandsApart(tool))
  // A turn's work as rows: its runs, and what stands between them.
  const placeWork = (
    parts: readonly (WorkItem<TranscriptToolEntry> | WorkWords)[],
    working: boolean,
    turn: string,
    at: number,
  ) => {
    const nested = parts.flatMap((part): (WorkItem<TranscriptToolEntry> | WorkWords)[] =>
      part.kind === 'step'
        ? withNested(part.step).map((step) => ({ kind: 'step' as const, id: step.id, step }))
        : [part],
    )
    const blocks = foldWork(nested, (tool) => (isLaneStep(tool) ? 'agent' : placeOfWork(tool, standsApart)))
    // An agent's card ends the run before it here, but a step that started
    // beside the agent makes a run after the card, and the turn is not in that
    // run while it only waits for the agent. The agents are looked for among
    // the nested calls too, since each of those has a card here as well.
    const agents = nested.flatMap((part) => (part.kind === 'step' ? [part.step] : []))
    const live = working ? workingRunId(blocks, agents) : null
    for (const block of hideWork ? blocksWithoutWork(blocks) : blocks) {
      if (block.kind === 'words')
        rows.push({ kind: 'message', id: block.id, role: 'assistant', text: block.text, at, turn })
      else if (block.kind === 'agent') rows.push({ kind: 'agent', id: `agent:${block.id}`, lane: laneOf(block.step) })
      else if (block.kind === 'run')
        rows.push({
          kind: 'tools',
          id: `tools:${block.items[0]!.id}`,
          tools: block.steps.map(rowTool),
          ...(block.items.length > block.steps.length
            ? {
                items: block.items.map((item) => (item.kind === 'step' ? { ...item, step: rowTool(item.step) } : item)),
              }
            : {}),
          ...(block.id === live ? { live: true as const } : {}),
          turn,
        })
      else
        rows.push({
          kind: 'tools',
          id: `tools:${block.id}`,
          tools: block.kind === 'reads' ? block.steps.map(rowTool) : [rowTool(block.step)],
          turn,
        })
    }
  }

  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!
    if (entry.kind === 'compaction') {
      if (hideWork && compactedByItself(entry)) continue
      rows.push({
        kind: 'compaction',
        id: entry.id,
        ...(entry.trigger ? { trigger: entry.trigger } : {}),
        ...(entry.beforeCacheExpiry ? { beforeCacheExpiry: true as const } : {}),
        ...(entry.askedByAgent ? { askedByAgent: true as const } : {}),
        ...(entry.cleared ? { cleared: true as const } : {}),
        ...(entry.preTokens !== undefined ? { preTokens: entry.preTokens } : {}),
        ...(entry.postTokens !== undefined ? { postTokens: entry.postTokens } : {}),
      })
      continue
    }
    if (entry.kind === 'handoff') {
      rows.push({
        kind: 'handoff',
        id: entry.id,
        ...(entry.preTokens !== undefined ? { preTokens: entry.preTokens } : {}),
        ...(entry.sessionLost ? { sessionLost: true as const } : {}),
        ...(entry.movedTo !== undefined ? { movedTo: entry.movedTo } : {}),
        ...(entry.fromMachine ? { fromMachine: entry.fromMachine } : {}),
      })
      continue
    }
    if (entry.kind === 'sideQuestion') {
      rows.push({
        kind: 'sideQuestion',
        id: entry.id,
        question: entry.question,
        answer: entry.answer,
        ...(entry.truncated ? { truncated: true as const } : {}),
      })
      continue
    }
    if (entry.kind === 'subagentAnswer') {
      const { createdAt: _at, ...asked } = entry
      rows.push(asked)
      continue
    }
    if (entry.kind === 'commandOutput') {
      rows.push({
        kind: 'command',
        id: entry.id,
        output: entry.output,
        ...(entry.command ? { command: entry.command } : {}),
        ...(entry.note ? { note: true } : {}),
      })
      continue
    }
    if (entry.kind === 'user') {
      if (entry.seq !== undefined) messageSeq = entry.seq
      if (entry.commandId) acknowledged.add(entry.commandId)
      // The turn it opened: the next turn in the entries, past what the turn
      // printed and compacted before its reply.
      let next = index + 1
      while (next < entries.length && (entries[next]!.kind === 'compaction' || entries[next]!.kind === 'commandOutput'))
        next++
      const opened = entries[next]
      const turn = opened?.kind === 'assistant' ? opened.turnId : undefined
      if (
        projection.activeTurn &&
        entry.createdAt !== undefined &&
        (!opened || opened.kind !== 'assistant' || opened.status === 'streaming')
      )
        turnSince = Math.min(turnSince ?? Infinity, entry.createdAt)
      // Studio's own `/compact` is said by the divider its compaction draws.
      if (isStudioCompactionReason(entry.origin?.reason)) continue
      const at = entry.createdAt ?? 0
      if (entry.origin) {
        rows.push({
          kind: 'studio',
          id: entry.id,
          text: entry.subagentMessage
            ? `You wrote to a subagent, and this chat was asked to pass it on: ${entry.subagentMessage.text}`
            : noticeText(entry.text),
          at,
          ...(entry.origin.reason ? { reason: entry.origin.reason } : {}),
          ...(turn ? { turn } : {}),
          ...(entry.origin.notices?.length ? { notices: entry.origin.notices } : {}),
        })
        continue
      }
      const images = entry.storedAttachments?.length ? sentImages(entry.storedAttachments) : []
      rows.push({
        kind: 'message',
        id: entry.id,
        role: 'user',
        text: entry.text,
        at,
        commandId: entry.commandId ?? '',
        ...(entry.files?.length ? { files: entry.files } : {}),
        ...(images.length ? { images } : {}),
      })
      continue
    }
    if (entry.kind === 'approval') {
      // A request that named no turn.
      requestOf(entry, true)
      continue
    }
    if (entry.kind !== 'assistant') {
      // A call outside its turn's run (none are, today): drawn as a step.
      collectLanes(entry)
      placeWork([{ kind: 'step', id: entry.id, step: entry }], false, entry.turnId, 0)
      continue
    }
    const turn = entry.turnId
    const live = entry.status === 'streaming'
    const tools: TranscriptToolEntry[] = []
    let cursor = index + 1
    while (cursor < entries.length) {
      const next = entries[cursor]!
      if (next.kind !== 'tool' || next.turnId !== turn) break
      tools.push(next)
      cursor++
    }
    const approvals: Extract<TranscriptEntry, { kind: 'approval' }>[] = []
    while (cursor < entries.length) {
      const next = entries[cursor]!
      if (next.kind !== 'approval' || next.turnId !== turn) break
      approvals.push(next)
      cursor++
    }
    index = cursor - 1
    // Where this turn's rows begin.
    const firstRow = rows.length
    if (live) {
      if (entry.startedAt !== undefined) turnSince = Math.min(turnSince ?? Infinity, entry.startedAt)
      if (entry.retry) retrying = entry.retry
    }
    for (const tool of tools) collectLanes(tool)
    const start = entry.startedAt ?? tools[0]?.startedAt
    const said = Boolean(
      entry.text || entry.intermediateText?.length || entry.reasoning.trim() || entry.reasoningSegments?.length,
    )
    if (start !== undefined || said || tools.length) {
      replies.push({
        turn,
        startedAt: start ?? 0,
        ...(entry.completedAt !== undefined && entry.status !== 'streaming' ? { endedAt: entry.completedAt } : {}),
        streaming: live,
      })
    }
    const at = entry.startedAt ?? 0
    // The thinking since the last step, which leads to the reply, is in the last run.
    placeWork(turnWork(entry, tools, atWork(entry)), atWork(entry), turn, at)
    for (const approval of approvals) requestOf(approval, live || projection.activeTurn)
    if (entry.text) rows.push({ kind: 'message', id: `${turn}:reply`, role: 'assistant', text: entry.text, at, turn })
    const ended = entry.completedAt !== undefined && !live
    const durationMs =
      entry.durationMs ??
      (ended && entry.startedAt !== undefined ? Math.max(0, entry.completedAt! - entry.startedAt) : undefined)
    if (!ended) continue
    const endedAt = entry.completedAt!
    if (entry.status === 'failed') {
      // Said as what it means, not as the provider's raw words dressed as a
      // reply; those stay under it as the detail.
      const presented = presentAgentFailure(
        { failure: entry.failure, reason: entry.failureReason, detail: entry.failureDetail },
        { agentName: options.agentName ?? 'The agent' },
      )
      const detail = entry.failureDetail ?? entry.failureReason
      rows.push({
        kind: 'message',
        id: `failed:${turn}`,
        role: 'assistant',
        text: `${presented.title}. ${presented.sentence}`,
        at: endedAt,
        failure: {
          kind: presented.kind,
          title: presented.title,
          sentence: presented.sentence,
          actions: presented.actions,
          ...(detail ? { detail } : {}),
        },
      })
    } else if (entry.status === 'interrupted')
      rows.push({
        kind: 'message',
        id: `failed:${turn}`,
        role: 'assistant',
        text: entry.failureDetail || 'This turn could not finish.',
        at: endedAt,
      })
    // A reply the connection cut off part way is marked as a stopped turn is,
    // so half a reply does not read as a whole one.
    else if (entry.cutOff)
      rows.push({
        kind: 'message',
        id: `cut-off:${turn}`,
        role: 'assistant',
        text: 'The reply was cut off before it finished.',
        at: endedAt,
      })
    if (entry.status === 'complete' && hideWork) {
      // Only when the reply came, and its Copy: what the turn took is part of the work.
      if (entry.text.trim() || entry.intermediateText?.some((part) => part.text.trim()))
        rows.push({ kind: 'meta', id: `meta:${turn}`, at: endedAt, turn, reply: true })
    } else if (entry.status === 'complete') {
      // The turn's steps, counted as the desktop's footer counts them: not
      // its agents, nor what it made for the person to look at.
      const steps = rows
        .slice(firstRow)
        .flatMap((row) => (row.kind === 'tools' ? row.tools : []))
        .filter((tool) => !staysInView(tool) && !shownToUser(tool))
      const failed = steps.filter(outcomeWentWrong).length
      const spoken = Boolean(entry.text.trim() || entry.intermediateText?.some((part) => part.text.trim()))
      rows.push({
        kind: 'meta',
        id: `meta:${turn}`,
        at: endedAt,
        ...(entry.modelId ? { modelId: entry.modelId } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        turn,
        ...(spoken ? { reply: true as const } : {}),
        ...(steps.length ? { steps: steps.length } : {}),
        ...(failed ? { failed } : {}),
      })
    }
    const changes = entry.checkpointSummary ?? entry.reportedChanges
    const turnSeq =
      entry.checkpointAvailable === true && messageSeq !== undefined
        ? (entry.checkpointTurnSeq ?? messageSeq)
        : undefined
    // A checkpoint whose summary counts no files changed nothing worth a row,
    // as on the desktop; one without a summary still opens.
    if ((turnSeq !== undefined && changes?.files !== 0) || (changes && changes.files > 0)) {
      const changed = {
        id: `diff:${turn}`,
        ...(turnSeq !== undefined ? { turnSeq } : {}),
        ...(changes ? { changes } : {}),
      }
      rows.push({ kind: 'diff', ...changed })
      changedTurns.push({ ...changed, at: endedAt })
    }
  }

  // Agents in the order they started.
  lanes.sort((a, b) => a.startedAt - b.startedAt)
  const background = lanes.filter((lane) => lane.status === 'running' && lane.agent?.background === true)
  const turnBusy = projection.activeTurn
  return {
    rows,
    retrying: turnBusy ? retrying : null,
    pending,
    acknowledged,
    busy: turnBusy || background.length > 0,
    turnBusy,
    workingSince: turnBusy
      ? turnSince
      : background.length
        ? Math.min(...background.map((lane) => lane.startedAt))
        : undefined,
    lanes,
    plans,
    agentTypes: projection.agentTypes,
    promptCache: projection.promptCache,
    changedTurns,
    replies,
  }
}
