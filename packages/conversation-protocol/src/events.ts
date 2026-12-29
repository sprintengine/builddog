import type { ConversationJsonValue, ConversationToolKind, ConversationToolStatus } from './tool-types.js'
import type { ConversationKnowledgeStep } from './knowledgeSteps.js'
import { record } from './wireValues.js'

// The public event layer: what a conversation records, in a vocabulary no
// provider owns. Each provider adapter reads its CLI's own stream (an SDK
// message, an app-server notification, an ACP update) and writes these; the
// provider's own shapes never leave the adapter. Everything that follows a
// conversation — the chat view, a paired device, a module, an embedder — reads
// this layer and nothing under it.
//
// Additive by rule: a client skips an event type, or a payload member, it does
// not know (`parseConversationWireEvent` lets unknown types through for that
// reason), so a new kind or field ships without a version bump.

export type ConversationSessionStatus = 'starting' | 'ready' | 'active' | 'awaiting_approval' | 'stopped' | 'failed'

/** Every kind of event a conversation records, oldest first. */
export const CONVERSATION_EVENT_TYPES = [
  'session_started',
  'session_ready',
  'session_closed',
  // A session's own facts changed: its model, its preset, a notice about
  // either, the provider's capabilities. Stateful providers also report their
  // durable resume cursor here, which the desktop reads back from the
  // transcript to resume natively.
  'session_updated',
  // Recorded by the desktop at turn start with the person's message, so a
  // replayed transcript has the user's side of the conversation too. A message
  // the desktop itself sent carries an `origin` (`ConversationMessageOrigin`);
  // one without it is the person's.
  'user_message',
  'turn_started',
  // More of the agent's reply (payload: `turnId`, `text`). `withdraws` is text
  // of the reply that this event takes back first, from its end: a request
  // that died part way had written it, and the next attempt writes the reply
  // again. `replyTextAfter` reads both.
  'content_delta',
  'reasoning_delta',
  'tool_started',
  'tool_output',
  'approval_requested',
  'approval_resolved',
  // What the session spent and how full its context window is. Each member is
  // optional and a report carries the ones that moved: `inputTokens`,
  // `cachedInputTokens`, `outputTokens`, `totalTokens` (the exchange's cost),
  // `promptCache`, `costUsd`, and `contextWindow` (the model's window, in
  // tokens) with `contextUsed` (the tokens in the window now — the latest
  // request's size, never a sum over requests). Claude Code, Codex and ACP
  // agents report the last two.
  'usage_updated',
  // The provider summarised the conversation to free context (payload:
  // `trigger` 'manual' | 'auto', `preTokens`, `postTokens`).
  'context_compacted',
  // The provider started summarising the conversation, on `/compact` or on its
  // own when the window filled (payload: `turnId`). Says what the turn is doing
  // until `context_compacted`, or the next thing the turn says, supersedes it.
  'context_compacting',
  // The conversation was handed off to a fresh provider session instead of
  // being compacted: its messages (no tool calls) were saved to a file, and
  // the next message the person sends points the new session at it. Between
  // turns, never inside one (payload: `ConversationHandoffPayload`).
  'context_handed_off',
  // The chat went to another of the person's machines, is on its way there, or
  // stayed after all (payload: `ConversationTransferPayload`). The latest one
  // says where the chat stands.
  'chat_transferred',
  // What a command the CLI ran without the model printed (`/context`,
  // `/usage`; payload: `output`, `command` without its slash). `adapterNote:
  // true` marks a line the adapter wrote about the command instead, such as a
  // `/clear` having started a new conversation.
  'command_output',
  // The turn ended (payload: `ConversationTurnCompletedPayload`): the agent's
  // last message as `text`, what the turn spent as `usage`, and `costUsd`,
  // each where the provider can say it.
  'turn_completed',
  'turn_failed',
  // Where a spawned subagent's run stands (running, finished, failed, stopped),
  // keyed by the tool call that spawned it. Session-scoped: a background agent
  // outlives the turn that launched it, so this carries no turnId.
  'subagent_status',
  // Something a spawned agent said between its steps, keyed by the tool call
  // that spawned it. Its own record, not a content_delta: an agent's words
  // belong to its thread, never to the reply of the conversation that spawned
  // it. Session-scoped for the same reason as subagent_status.
  'subagent_message',
  // A model call in the turn failed and the provider will try it again
  // (payload: `ConversationTurnRetryingPayload`). Says why the turn has
  // produced nothing yet; the next event of the same turn supersedes it.
  'turn_retrying',
  // A side question the person asked about the chat, with the answer it got
  // (payload: `ConversationSideQuestionPayload`). Recorded once it is
  // answered, so the person can find it again; it is never part of the
  // agent's conversation, and it sits between turns, not inside one.
  'side_question',
  // The person answered what a sub-agent of this chat asked (payload:
  // `ConversationSubagentAnsweredPayload`). The question was in the sub-agent's
  // own chat and was shown here while it waited, so here is where the person
  // looks for it afterwards. Never part of the agent's conversation.
  'subagent_answered',
  // Where a workflow the session's agent started stands (payload:
  // `ConversationWorkflow`): its phases and its agents, as the runtime last
  // reported them, keyed by the workflow's task. Each event carries the whole
  // of what is known, so the latest one is enough to draw it. Its agents' own
  // steps are lanes under the call that started the workflow, as a spawned
  // agent's are. Session-scoped: a workflow outlives the turn that started it.
  'workflow_updated',
] as const

export type ConversationEventType = (typeof CONVERSATION_EVENT_TYPES)[number]

/** Whether a value names an event type this version of the protocol defines. */
export function isConversationEventType(value: unknown): value is ConversationEventType {
  return (CONVERSATION_EVENT_TYPES as readonly unknown[]).includes(value)
}

/** One event of a conversation, as it streams and as its transcript replays it. */
export type ConversationEvent = {
  id: string
  /**
   * Order within the conversation's log. Only increases, but not contiguous: a
   * run of text deltas can be merged into one numbered with the run's last
   * sequence. Absent only on events recorded before the desktop stamped one.
   */
  seq?: number
  sessionId: string
  workspaceId: string
  agentId: string
  providerId: string
  modelId: string
  type: ConversationEventType
  createdAt: number
  payload?: Record<string, unknown>
}

/**
 * Why the desktop sent a chat a message of its own: an agent the chat started
 * finished or stopped (`agent-notice`), a usage limit that stopped the chat
 * has reset (`usage-resume`), a pull request the chat's agent asked the
 * desktop to watch needs a look (`pull-request-watch`), or the chat sat idle
 * with its prompt cache about to expire and was compacted while it was still
 * warm (`auto-compact`, the message being `/compact` itself), or its agent
 * asked for its own chat to be compacted once its turn ended
 * (`agent-compact`, `/compact` too), or the person
 * wrote to an agent the chat spawned, and the chat is asked to pass it on
 * (`agent-message`, the `user_message` naming it in `subagentMessage`), or the
 * chat has just come from another machine and carries on (`chat-transfer`), or
 * one of the project's routines is due (`routine`, its name in the words).
 */
export type ConversationStudioMessageReason =
  | 'agent-notice'
  | 'usage-resume'
  | 'pull-request-watch'
  | 'auto-compact'
  | 'subagent-task'
  | 'agent-message'
  | 'agent-compact'
  | 'chat-transfer'
  | 'routine'

/**
 * Whether a Studio message is its own `/compact`: before a cache expired, or
 * at the chat's agent's request. Either is drawn as the compaction's divider
 * alone, and its turn neither badges nor notifies.
 */
export function isStudioCompactionReason(reason: ConversationStudioMessageReason | undefined): boolean {
  return reason === 'auto-compact' || reason === 'agent-compact'
}

/**
 * Who a `user_message` came from when it was not the person: the payload's
 * `origin`. Optional and additive: a message without one is the person's,
 * which is every message recorded before the member existed, and a reader that
 * does not know it shows the message as the person's, as it always did. The
 * agent still receives the message as text; `origin` is for whoever draws or
 * counts the conversation (a Studio notice is not the person writing).
 */
export type ConversationMessageOrigin = {
  kind: 'studio'
  reason?: ConversationStudioMessageReason
  /**
   * On an `agent-notice`: each agent's news as Studio composed it, so a view
   * draws a row per agent (its harness, its name, what happened, its reply as
   * markdown under a disclosure) in place of the words the chat's agent was
   * handed. Optional and additive: a reader that does not know it draws the
   * message's text, as it always did.
   */
  notices?: ConversationAgentNotice[]
}

/** What became of an agent a chat launched, as a launch notice says it. */
export type ConversationAgentNoticeKind = 'finished' | 'failed' | 'waiting' | 'stopped'

/** One agent's news in an `agent-notice`. */
export type ConversationAgentNotice = {
  kind: ConversationAgentNoticeKind
  /** The agent's name, or its id where it has none. */
  name: string
  /** Started with `subagent.start`: a sub-agent of the chat, not a chat of its own. */
  subagent?: true
  /** The harness it runs on (`claude-code`, `codex`, …), where Studio knew it. */
  cli?: string
  /** The agent's id: a sub-agent's `subagentId`. */
  agentId?: string
  /** Its reply as it wrote it: a sub-agent's whole result, or the end of a chat's last reply. */
  reply?: string
  /** The reply was cut from its start to fit. */
  replyTruncated?: true
  /** Why it failed, where its record says. */
  reason?: string
}

const AGENT_NOTICE_KINDS: readonly string[] = [
  'finished',
  'failed',
  'waiting',
  'stopped',
] satisfies ConversationAgentNoticeKind[]

/** An origin's `notices`, each one well formed, or null where it carries none. */
export function readConversationAgentNotices(value: unknown): ConversationAgentNotice[] | null {
  if (!Array.isArray(value)) return null
  const text = (field: unknown): field is string => typeof field === 'string' && field.length > 0
  const notices: ConversationAgentNotice[] = []
  for (const notice of value) {
    if (!record(notice)) continue
    if (!text(notice.kind) || !AGENT_NOTICE_KINDS.includes(notice.kind) || !text(notice.name)) continue
    notices.push({
      kind: notice.kind as ConversationAgentNoticeKind,
      name: notice.name,
      ...(notice.subagent === true ? { subagent: true as const } : {}),
      ...(text(notice.cli) ? { cli: notice.cli } : {}),
      ...(text(notice.agentId) ? { agentId: notice.agentId } : {}),
      ...(text(notice.reply) ? { reply: notice.reply } : {}),
      ...(notice.replyTruncated === true ? { replyTruncated: true as const } : {}),
      ...(text(notice.reason) ? { reason: notice.reason } : {}),
    })
  }
  return notices.length ? notices : null
}

const STUDIO_MESSAGE_REASONS: readonly string[] = [
  'agent-notice',
  'usage-resume',
  'pull-request-watch',
  'auto-compact',
  'subagent-task',
  'agent-message',
  'agent-compact',
  'chat-transfer',
  'routine',
] satisfies ConversationStudioMessageReason[]

/**
 * A `user_message` payload's `origin`, or null for the person's. A `studio`
 * origin with a reason this version does not know is still Studio's; the
 * reason is left out.
 */
export function readConversationMessageOrigin(value: unknown): ConversationMessageOrigin | null {
  if (!record(value)) return null
  if (value.kind !== 'studio') return null
  const reason =
    typeof value.reason === 'string' && STUDIO_MESSAGE_REASONS.includes(value.reason)
      ? (value.reason as ConversationStudioMessageReason)
      : undefined
  const notices = reason === 'agent-notice' ? readConversationAgentNotices(value.notices) : null
  return { kind: 'studio', ...(reason ? { reason } : {}), ...(notices ? { notices } : {}) }
}

/**
 * Payload carried on `turn_retrying`. `error` is the provider's category for
 * the failure when it names one (`authentication_failed`, `rate_limit`,
 * `overloaded`, `server_error`, …); `status` is the HTTP status, absent when
 * the request got no response at all.
 */
export type ConversationTurnRetryingPayload = {
  turnId?: string
  /** The attempt about to run, counting from 1 for the first retry. */
  attempt: number
  /** Absent where the provider does not say how often it tries. */
  maxAttempts?: number
  /** How long the provider waits before that attempt. */
  retryInMs: number
  error?: string
  status?: number
  /** Why, in the provider's own words, where it names no category. */
  reason?: string
}

/**
 * Payload carried on `context_handed_off`. `path` is the file the
 * conversation's messages were saved to, on the machine the agent runs on;
 * `preTokens` the context the old session held, where it was known.
 * `seedOwed` says the next message still has to point the new session at the
 * file; the desktop records the delivery as a `session_updated` carrying
 * `historySeeded: true`. `providerSessionId` is null: the next message starts
 * the provider afresh, which is also the chat's resume cursor.
 *
 * `sessionLost` marks a handoff that nobody asked for: the provider session
 * was gone from the machine when a message came for it. It then happens inside
 * that message's turn, which `turnId` names, and stands before the message.
 *
 * `from` marks a chat that moved to another agent: the one it left. The event
 * itself carries the provider and model that the chat runs on from here, and
 * `agentName` is what that agent is called.
 */
export type ConversationHandoffPayload = {
  path: string
  preTokens?: number
  seedOwed: true
  providerSessionId: null
  sessionLost?: true
  turnId?: string
  from?: { providerId: string; modelId: string }
  agentName?: string
  /** The machine that the chat came here from, as the person calls it. The agent is then the same as before. */
  fromMachine?: string
}

/**
 * Payload carried on `chat_transferred`. While a chat is `moving` or has
 * `moved` it takes no messages here; `stayed` gives it back. `to` is the other
 * machine, and names the chat there once it has moved.
 */
export type ConversationTransferPayload = {
  state: 'moving' | 'moved' | 'stayed'
  transferId: string
  to: { environmentId: string; name: string; workspaceId?: string; agentId?: string }
}

/** A chat that left this machine: on its way, or gone on elsewhere. */
export type ConversationTransfer = ConversationTransferPayload & { state: 'moving' | 'moved' }

/** Where a chat that left this machine is, as its latest `chat_transferred` says; null for one that is here. */
export function readConversationTransfer(payload: Record<string, unknown> | undefined): ConversationTransfer | null {
  const to = payload?.to as Record<string, unknown> | null | undefined
  if (payload?.state !== 'moving' && payload?.state !== 'moved') return null
  if (typeof payload.transferId !== 'string' || typeof to !== 'object' || to === null) return null
  if (typeof to.environmentId !== 'string' || typeof to.name !== 'string') return null
  return {
    state: payload.state,
    transferId: payload.transferId,
    to: {
      environmentId: to.environmentId,
      name: to.name,
      ...(typeof to.workspaceId === 'string' ? { workspaceId: to.workspaceId } : {}),
      ...(typeof to.agentId === 'string' ? { agentId: to.agentId } : {}),
    },
  }
}

/** The same, from a chat's events: a turn that began since says that the chat is here. */
export function latestConversationTransfer(
  events: readonly { type: string; payload?: Record<string, unknown> }[],
): ConversationTransfer | null {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!
    if (event.type === 'chat_transferred') return readConversationTransfer(event.payload)
    if (event.type === 'turn_started') return null
  }
  return null
}

/** Whether an event moves its chat to another agent, whose session knows nothing of the one before it. */
export function movesToAnotherAgent(event: { type: string; payload?: Record<string, unknown> }): boolean {
  const from = event.type === 'context_handed_off' ? event.payload?.from : undefined
  return typeof from === 'object' && from !== null
}

/**
 * Payload carried on `side_question`: the question as the person asked it and
 * the answer it got, whole unless `truncated` says the answer was longer than
 * a transcript event keeps (`CONVERSATION_SIDE_QUESTION_MAX_ANSWER`).
 * `requestId` is the asker's, the id the question was asked under. A reader
 * that does not know the type skips it, as it skips any event type it does
 * not know, and draws the conversation without it.
 */
export type ConversationSideQuestionPayload = {
  question: string
  answer: string
  requestId?: string
  truncated?: true
}

/**
 * Payload carried on `subagent_answered`: which sub-agent asked, what it asked
 * and what the person said. A question carries its `questions` and, by their
 * words, the `answers`; an approval carries what it was for as `summary`.
 * `approved` is false where the person dismissed the question or said no.
 */
export type ConversationSubagentAnsweredPayload = {
  subagentId: string
  name: string
  providerId: string
  requestId: string
  approved: boolean
  questions?: ConversationQuestion[]
  answers?: Record<string, string>
  summary?: string
}

/** The longest side-question answer a `side_question` event keeps, in characters. */
export const CONVERSATION_SIDE_QUESTION_MAX_ANSWER = 64_000

/** A `side_question` payload, or null when it names no question or no answer. */
export function readConversationSideQuestion(payload: unknown): ConversationSideQuestionPayload | null {
  if (!record(payload)) return null
  const question = typeof payload.question === 'string' ? payload.question.trim() : ''
  const answer = typeof payload.answer === 'string' ? payload.answer : ''
  if (!question || !answer.trim()) return null
  return {
    question,
    answer,
    ...(typeof payload.requestId === 'string' && payload.requestId ? { requestId: payload.requestId } : {}),
    ...(payload.truncated === true ? { truncated: true as const } : {}),
  }
}

/**
 * What one turn spent, in tokens, summed over every model request the turn
 * made (tool rounds included). `inputTokens` counts only the input the model
 * read fresh: the prompt cache's share is `cacheReadTokens`, and what the turn
 * wrote into the cache is `cacheWriteTokens`, so the four add up to everything
 * the turn sent and received. A member a provider cannot report is absent,
 * never zero: an ACP agent reports only what its own protocol carries.
 */
export type ConversationTurnUsage = {
  inputTokens?: number
  outputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
}

/**
 * Payload carried on `turn_completed`. Every member but `turnId` is optional
 * and additive: a provider fills in what it can say, and a reader skips what is
 * absent.
 *
 * - `text`: the agent's last message of the turn, as the person reads it at
 *   the end of the turn (not the narration between its tool calls). Absent
 *   when the turn ended without one.
 * - `usage`: what the turn spent (`ConversationTurnUsage`).
 * - `costUsd`: what the turn cost, where the provider prices it.
 * - `cutOff`: the turn's last reply was cut off part way, as when the
 *   connection dropped while it was being written, so its text may end
 *   mid-sentence. A reader that does not know it shows the reply as before.
 * - `ownReport`: no message started this turn, and the agent said something in
 *   it. It went on by itself, as when a command that it left running ended. The
 *   desktop's runtime writes it, for whoever waits for a sub-agent's result.
 */
export type ConversationTurnCompletedPayload = {
  turnId?: string
  text?: string
  ownReport?: true
  cutOff?: boolean
  usage?: ConversationTurnUsage
  costUsd?: number
  durationMs?: number
}

/**
 * Payload carried on `tool_started`. `parentToolUseId` is what makes subagent
 * work visible: a provider that runs tools inside a spawned agent stamps the
 * child calls with the id of the tool call that spawned them, so consumers can
 * group them under that parent instead of flattening them into the turn.
 * Absent means an ordinary top-level tool call.
 */
export type ConversationToolStartedPayload = {
  toolUseId?: string
  kind?: ConversationToolKind
  name?: string
  input?: ConversationJsonValue
  /**
   * The input is not whole: it was too large to store, or it crossed a wire
   * without its file-change bodies (each cut to its head). `toolDetail` reads
   * it whole.
   */
  inputTruncated?: boolean
  turnId?: string
  toolCallId?: string
  tool: string
  summary?: string
  addedLines?: number
  removedLines?: number
  parentToolUseId?: string
  /**
   * The agent is still writing the call, so nothing has run and the input is
   * absent or only its head: the file, or the command's first line. The same
   * call is reported again without this once it is whole, and closes as
   * `stopped` when the agent never finishes it. What acts on a call, rather
   * than shows it, waits for that report.
   */
  drafting?: boolean
  /**
   * Set on the tool call that spawns a subagent. It heads a lane whose rows
   * are the tool calls carrying its `toolCallId` as their `parentToolUseId`;
   * its own `tool_output` closes the lane, so the lane's elapsed time is the
   * span between the two events. A background agent's call returns at once;
   * its lane stays open on `subagent_status` until the agent itself finishes.
   */
  subagentLane?: boolean
  /**
   * The kind of subagent the model asked for ('Explore', 'general-purpose', a
   * custom agent id), when the call names one. Lane label; absent means the
   * consumer falls back to `summary`.
   */
  subagentType?: string
  /**
   * An MCP tool's title as its server gives it (`tool.annotations.title`, or
   * a readable form of the wire name), and the server's own display name,
   * where the provider reports them (Claude Code does, for each call). Plain
   * text, at most 120 characters each; a reader without them makes the wire
   * name readable instead.
   */
  displayTitle?: string
  serverName?: string
  /**
   * The step used the chat's knowledge base: a read of files inside its
   * folder (each as the machine that ran it resolved it, and where it is in
   * the knowledge base), or a call to its MCP server. Set by the machine that
   * runs the chat, which alone knows where the knowledge base is for it
   * (`classifyKnowledgeStep`). A view draws a run of reads as one row and a
   * search as its question and sources.
   */
  knowledge?: ConversationKnowledgeStep
}

/** Payload carried on `tool_output`. `parentToolUseId` mirrors `tool_started`. */
export type ConversationToolOutputPayload = {
  /**
   * How an adapter's `output` relates to the tool's earlier output events.
   * 'replace' (the default): it is the whole output so far. 'append': only the
   * text produced since the previous event. Events the desktop publishes are
   * always 'replace' and carry no `outputMode`.
   */
  outputMode?: 'append' | 'replace'
  partial?: boolean
  clipped?: boolean
  toolUseId?: string
  /**
   * The result's text as a reader draws it before opening the step: at most
   * the runtime's preview, and `truncated` when the whole is longer.
   * `toolDetail` reads it whole. Read before `output`.
   */
  preview?: string
  totalBytes?: number
  truncated?: boolean
  status?: ConversationToolStatus
  exitCode?: number
  mime?: string
  turnId?: string
  toolCallId?: string
  /**
   * The result as the adapter gave it. On a wire it is left out where it
   * would only repeat `preview`, so a reader reads `preview` first.
   */
  output?: string
  isError: boolean
  parentToolUseId?: string
  /**
   * The result of a background subagent, delivered when the agent finishes,
   * usually after the turn that launched it has ended. It closes the lane
   * wherever it started and needs no turn.
   */
  backgroundResult?: boolean
  /**
   * On a background result: the name of an agent whose provider does not tell the
   * chat's own agent that it finished, so that the desktop does (an `agent-notice`).
   */
  agentNotTold?: string
  /**
   * On a background result: the provider's id for the agent. An agent resumed
   * after the process that knew its lane ended reports under the call that
   * resumed it, and this is how a reader finds the lane it started in.
   */
  taskId?: string
  /**
   * The pictures the step returned (a browser screenshot, say), as files on
   * the desktop that ran it, in the order the tool returned them; at most
   * eight. The bytes are not in `output`. Absent when the
   * step returned no picture.
   * The paths name files on that desktop, so a reader on another device can
   * say a step has pictures but cannot open them.
   */
  images?: string[]
}

export type ConversationSubagentState = 'running' | 'completed' | 'failed' | 'stopped'

/** Payload carried on `subagent_message`: one finished block of an agent's own text. */
export type ConversationSubagentMessagePayload = {
  /** The spawning tool call: the lane this belongs to. */
  parentToolUseId: string
  text: string
  /** The text was longer than a transcript event keeps; this is its beginning. */
  truncated?: boolean
}

/**
 * What the person wrote to one spawned agent: a `user_message`'s `subagentMessage`,
 * on a message whose `origin` reason is `agent-message`. The message's own text
 * is what the chat's model was asked to pass on; this is what the person typed,
 * and which agent it was for, so the agent's lane can show it. Optional and
 * additive: a reader that does not know it draws the message as Studio's notice.
 */
export type ConversationSubagentMessage = {
  /** The spawning tool call: the lane the words belong to. */
  toolUseId: string
  text: string
}

/** A `user_message` payload's `subagentMessage`, or null where it has none or a malformed one. */
export function readConversationSubagentMessage(value: unknown): ConversationSubagentMessage | null {
  if (!record(value)) return null
  const { toolUseId, text } = value
  return typeof toolUseId === 'string' && toolUseId && typeof text === 'string' && text ? { toolUseId, text } : null
}

/**
 * Payload carried on `subagent_status`: the latest known state of one spawned
 * agent. Each event repeats what it knows; a field it leaves out keeps the
 * value an earlier event reported.
 */
export type ConversationSubagentStatusPayload = {
  /** The spawning tool call: the lane this status belongs to. */
  toolUseId: string
  taskId?: string
  status: ConversationSubagentState
  /** Launched in the background: the agent runs on after the turn that launched it. */
  background?: boolean
  subagentType?: string
  description?: string
  /** The tool the agent called most recently. */
  lastToolName?: string
  /** A short present-tense line about what the agent is doing, when the provider generates one. */
  progressSummary?: string
  usage?: { totalTokens: number; toolUses: number; durationMs: number }
  /** Why a failed or stopped agent ended, when known. */
  error?: string
  endedAt?: number
  /**
   * The agent started again after it ended (Claude Code's SendMessage to an
   * agent that finished, or whose process ended): its lane reopens. A plain
   * `running` never reopens an ended lane, since a late progress report can
   * arrive after the end.
   */
  resumed?: boolean
  /**
   * False where the harness says this agent cannot be sent another message
   * (Claude Code's `canContinueAgent`). Absent means nothing was said.
   */
  canContinue?: boolean
}

/**
 * What a piece of background work is. A `command` is a shell left running
 * (a dev server, a watcher): the agent is done with it and may leave it for
 * hours. A `monitor` reports to the agent as it goes and wakes it when it has
 * something to say. A `task` is any other kind the provider names, a workflow
 * or a backgrounded MCP call, which wakes the agent when it ends. `scheduled`
 * is a run that the agent set for later, which its process waits for.
 */
export type ConversationBackgroundTaskKind = 'command' | 'monitor' | 'task' | 'scheduled'

/**
 * Where one agent of a workflow stands. `queued` is waiting for a slot (the
 * runtime asked for it but has not started it), and the rest are as their
 * words say. `cancelled` is an agent the workflow's Stop ended, and `skipped`
 * one the person skipped.
 */
export type ConversationWorkflowAgentState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped'

/** One agent a workflow started, as the runtime reports it. */
export type ConversationWorkflowAgent = {
  /** Its place in the workflow, which stays the same across retries. */
  index: number
  /**
   * The lane its own steps are in, a `tool_started` with `subagentLane` under
   * the call that started the workflow. Stable for the agent: made from the
   * workflow's task and the agent's index.
   */
  laneId: string
  /** What the workflow's script calls it. */
  label: string
  state: ConversationWorkflowAgentState
  /** The phase it runs in, by the phase's index. */
  phaseIndex?: number
  model?: string
  /** The try it is on, from 1, when the runtime retried it. */
  attempt?: number
  tokens?: number
  toolCalls?: number
  durationMs?: number
  queuedAt?: number
  startedAt?: number
  /** When its end was reported, by the clock of the machine that runs it. */
  endedAt?: number
  /**
   * Its latest step, as the runtime words it ("Bash: gh pr checks 793"):
   * what a running card shows.
   */
  lastStep?: string
  /** The start of what it returned, as the runtime cut it; its lane's output holds the whole. */
  resultPreview?: string
  /** Why it failed, in the runtime's words. */
  error?: string
}

/** One phase of a workflow, as its script declares it or an agent reports it. */
export type ConversationWorkflowPhase = { index: number; title: string }

/** Where a workflow stands as a whole. */
export type ConversationWorkflowStatus = 'running' | 'completed' | 'failed' | 'stopped'

/**
 * A workflow the session's agent started: a script that runs agents in
 * phases (Claude Code's Workflow tool), carried on `workflow_updated`.
 * Everything here is what the runtime reported; nothing is made up. A
 * workflow whose runtime gave no agent list has `agentsReported: false`, and
 * a reader shows it as one row and says so.
 */
export type ConversationWorkflow = {
  /** The runtime's id for the workflow's task: what Stop names. */
  taskId: string
  /** The call that started it, where its agents' lanes sit. */
  toolUseId?: string
  /** The script's own name for it. */
  name?: string
  description?: string
  status: ConversationWorkflowStatus
  startedAt?: number
  endedAt?: number
  usage?: { totalTokens: number; toolUses: number; durationMs: number }
  phases: ConversationWorkflowPhase[]
  agents: ConversationWorkflowAgent[]
  /** False until the runtime has sent an agent list: the reader falls back to one row. */
  agentsReported: boolean
  /** False where its agents' transcripts could not be read: their lanes hold only what the runtime said. */
  transcriptsReadable?: boolean
}

/**
 * One piece of background work the session's process still runs after the
 * turn that started it ended. Agents are not here: they have lanes of their
 * own (`subagent_status`).
 */
export type ConversationBackgroundTask = {
  /** The provider's id for the task, what Stop names. */
  taskId: string
  kind: ConversationBackgroundTaskKind
  description?: string
  /** A monitor with no deadline: it watches until it is stopped or the process ends. */
  persistent?: boolean
  /** The step that this is, where that step's row stays open until the work ends. */
  toolUseId?: string
  /** When a `scheduled` one runs next, where the provider says. */
  nextRunAt?: number
}

/**
 * Where a session's goal stands. `active`: the agent is working toward it and
 * starts its next turn by itself. `paused`: the person paused it. `blocked`:
 * the agent cannot get further without them. `usageLimited` and
 * `budgetLimited`: it stopped at a plan's limit or the goal's own budget.
 * `complete`: the goal is met.
 */
export type ConversationGoalStatus = 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete'

/**
 * A goal the session's agent keeps working toward by itself, turn after turn
 * (Codex's `/goal`). A `session_updated` event carries it as `goal` when it
 * changes, and `goal: null` once there is none. The turns the agent starts
 * toward it are `turn_started` events with no `user_message` before them.
 */
export type ConversationGoal = {
  objective: string
  status: ConversationGoalStatus
}

/**
 * What an `approval_requested` event asks for. Each kind has its own answer:
 * a `tool` permission is resolved with an approval decision, a `question`
 * with its answers, a `plan` with approve or reject.
 */
export type ConversationApprovalKind = 'tool' | 'question' | 'plan'

export type ConversationQuestionOption = {
  label: string
  description?: string
}

export type ConversationQuestion = {
  question: string
  header?: string
  multiSelect?: boolean
  allowFreeText?: boolean
  options: ConversationQuestionOption[]
}

/**
 * Payload carried on `approval_requested`: the members every provider sets,
 * and the ones each kind adds. A provider may add others; a client reads what
 * it knows. An absent `kind` is a `tool` permission.
 */
export type ConversationApprovalRequestedPayload = {
  requestId: string
  turnId?: string
  kind?: ConversationApprovalKind
  /** The tool the request is about, as the provider names it. */
  action?: string
  toolKind?: ConversationToolKind
  summary?: string
  /** Present on a `question`. */
  questions?: ConversationQuestion[]
  /** Present on a `plan`: the plan the agent proposes. */
  plan?: string
  /**
   * False on a `question` that the agent does not wait for: it works on, and
   * the question stays open after the turn that asked it has completed. Its
   * answer reaches the agent as a message. Absent, the turn waits.
   */
  blocking?: false
}

/** Payload carried on `approval_resolved`: how a request was answered. */
export type ConversationApprovalResolvedPayload = {
  requestId: string
  turnId?: string
  approved: boolean
  /** A question's answers, question text to the chosen answer. */
  answers?: Record<string, string>
  /** Nobody answered: the turn ended with the request still open. `approved` is false. */
  cancelled?: true
}

/**
 * A window of a conversation's log. Merged runs of deltas appear as one event
 * numbered with the run's last sequence; `beforeCursor` is the first sequence
 * the page covers, to page back from with `loadEarlier`.
 */
export type ConversationPage = { events: ConversationEvent[]; hasMore: boolean; beforeCursor: number | null }

/**
 * What following one conversation delivers, in order: a `snapshot` (or, for a
 * cursor the desktop can vouch for, nothing), the events after it, then one
 * `synchronized` fence naming the sequence and log generation the follower is
 * now current to; live events after that. A `snapshot` with `reset: true`
 * replaces whatever the follower held. Keep the fence's `seq` and
 * `generation`: they are the cursor a later follow resumes from.
 */
export type ConversationStreamFrame =
  | { type: 'event'; event: ConversationEvent }
  | { type: 'snapshot'; page: ConversationPage; reset?: true; generation?: string }
  | { type: 'synchronized'; seq: number; generation?: string }
  | { type: 'error'; message: string }

/** Where a follower stands in a conversation's log: the last sequence it holds, and that log's generation. */
export type ConversationCursor = { afterSeq: number; generation: string }

/**
 * A reply's text after one more `content_delta`: `text` without what the event
 * takes back (`withdraws`), then with what it adds. A caller may hold only the
 * reply's end, so text that the withdrawn part covers whole is dropped too;
 * one that holds neither keeps what it has.
 */
export function replyTextAfter(text: string, payload: Record<string, unknown> | undefined): string {
  const added = typeof payload?.text === 'string' ? payload.text : ''
  const withdrawn = typeof payload?.withdraws === 'string' ? payload.withdraws : ''
  if (!withdrawn) return text + added
  if (text.endsWith(withdrawn)) return text.slice(0, text.length - withdrawn.length) + added
  return (withdrawn.endsWith(text) ? '' : text) + added
}
