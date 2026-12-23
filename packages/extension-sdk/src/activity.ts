// The person's own agent activity, read-only: token usage across every agent
// session on this machine (`usage:read`), and their Studio chats, with what was
// said and done in them (`conversation:read`). Both are broad reads the person
// consents to at install; neither lets a module change anything. Beside them
// are the usage limits of the person's plans (`limits:read`), which say
// whether an agent can run now rather than what anyone did.

import type { ModuleConversationStatus } from './conversation.js'
import type { MainHost, ServiceToken } from './index.js'

// ── Usage (permission `usage:read`) ──────────────────────────────────────────

/** A dimension rows are summed over. With none, the query answers one total row (no row when nothing was used). */
export type UsageGroupBy = 'day' | 'model' | 'workspace' | 'session' | 'provider'

/**
 * A window of time, in epoch ms (`from` inclusive, `to` exclusive). Usage is
 * kept to the hour, so the window is too: an hour counts when it starts inside
 * the window.
 */
export type UsageQuery = {
  from: number
  to: number
  groupBy?: UsageGroupBy[]
}

/**
 * Tokens as the model provider billed them. `input` is the fresh input alone:
 * cache reads and cache writes are counted apart, never inside it.
 */
export type UsageTokens = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/**
 * One summed row. Only the dimensions you grouped by are set.
 *
 * - `day` — the local calendar day on this machine, `YYYY-MM-DD`.
 * - `model` — the model id as the session recorded it.
 * - `providerId` — the chat provider: `claude-agent` (Claude Code), `codex-agent`
 *   (Codex), or another provider a Studio chat ran on.
 * - `workspaceId` — the open Studio workspace the session belongs to (its chat,
 *   or the folder it ran in), null when none matches.
 * - `sessionId` — the agent CLI's session id; for a chat whose CLI keeps no log
 *   this machine reads, the chat's agent id. `agentId` and `chatTitle` are set
 *   when the session ran as a Studio chat.
 *
 * `reportedCostUsd` is the cost the agent runtime itself reported for these
 * turns, when it reported one; null otherwise. The service returns tokens, not
 * prices: pricing them is your module's job.
 */
export type UsageRow = {
  day?: string
  model?: string
  providerId?: string
  workspaceId?: string | null
  sessionId?: string
  agentId?: string
  chatTitle?: string | null
  tokens: UsageTokens
  requests: number
  reportedCostUsd: number | null
}

/** One place usage is read from, and whether it could be. */
export type UsageSource = {
  id: 'studio' | 'claude-code' | 'codex' | 'opencode' | 'gemini' | 'grok'
  /** Session logs (or transcripts) found there. */
  found: number
  error: string | null
}

export type ModuleUsageErrorCode = 'not_permitted' | 'approval_required' | 'invalid_input' | 'unavailable'

export type ModuleUsageResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; code: ModuleUsageErrorCode; message: string }

export type UsageQueryResult = ModuleUsageResult<{
  rows: UsageRow[]
  /** When the logs were last read (epoch ms); null before the first read finished. */
  scannedAt: number | null
  sources: UsageSource[]
}>

/**
 * Token usage of every agent session on this machine, obtained via
 * `getUsageService(host)`: Studio's own chats, and the Claude Code and Codex
 * sessions a person ran in a terminal. A session a Studio chat ran is counted
 * once, under that chat. Logs are read off the main thread, incrementally, and
 * never at startup: the first `query` waits for the first read, later ones
 * answer at once and read again in the background. Declare `usage:read`.
 */
export type ModuleUsageService = {
  query(query: UsageQuery): Promise<UsageQueryResult>
  /** Called after a read that changed the numbers. Returns the unsubscriber; call it in `onShutdown`. */
  onChanged(listener: () => void): () => void
}

type ModuleUsageRegistry = {
  [K in keyof ModuleUsageService]: (
    moduleId: string,
    ...args: Parameters<ModuleUsageService[K]>
  ) => ReturnType<ModuleUsageService[K]>
}

const usageModuleServiceToken: ServiceToken<ModuleUsageRegistry> = { key: 'usage.module-service' }

/**
 * The scoped usage service for `host`'s module. `host.supports('usage')` says
 * whether this host has it.
 */
export function getUsageService(host: MainHost): ModuleUsageService {
  const registry = host.requireService(usageModuleServiceToken)
  const moduleId = host.moduleId
  return {
    query: (query) => registry.query(moduleId, query),
    onChanged: (listener) => registry.onChanged(moduleId, listener),
  }
}

// ── Usage limits (permission `limits:read`) ─────────────────────────────────

/** Where a window stands, in the provider's own word: `rejected` is a limit reached. */
export type UsageLimitStatus = 'allowed' | 'warning' | 'rejected'

/** One of a plan's usage windows, as the CLI last reported it. */
export type UsageLimitWindow = {
  /** Stable across readings: `five_hour`, `seven_day`, `seven_day_opus`, `codex:primary`… */
  id: string
  /** What BuildDog calls it: "Session (5h)", "Weekly", "Weekly · Opus". */
  label: string
  /** 0..100, or null when the CLI said where the window stands but not how full it is. */
  usedPercent: number | null
  /** When the window resets (epoch ms), or null when the CLI did not say. */
  resetsAt: number | null
  /** How long the window is, when known. */
  durationMs?: number
  /**
   * `model` for a window that meters one model's use rather than the whole
   * plan's. It holds back only the chats on that model. Absent for a window
   * of the plan, which holds back every chat on the CLI.
   */
  scope?: 'model'
  /**
   * For a `model` window, the model family it meters in lower case (`opus`,
   * `sonnet`), when the CLI names it. A model id of that family contains it
   * (`claude-opus-4-1`). Absent when the CLI does not say which model.
   */
  model?: string
  status: UsageLimitStatus
  /** When this window was last reported (epoch ms). */
  observedAt: number
}

/** One CLI's plan limits on this machine. */
export type UsageLimitSnapshot = {
  /** The runtime id the plan belongs to, as `listChatRuntimes` and `create`'s `cli` name it: `claude-code` or `codex`. */
  cli: string
  /** The plan the CLI named (`max`, `plus`…), when it did. */
  plan?: string
  /**
   * Whether every chat on this CLI is held back as BuildDog read it: a window
   * of the plan is at its limit, or a turn was refused on one. A window that
   * meters one model does not count here.
   */
  limited: boolean
  /** When that lifts (epoch ms); null when not limited or the CLI did not say. Compare it with the clock: nothing is sent when it passes. */
  resetsAt: number | null
  windows: UsageLimitWindow[]
  /** The newest of the windows' readings (epoch ms). */
  observedAt: number
}

/** One snapshot for each CLI with plan limits to show. A CLI with none here has no snapshot. */
export type UsageLimits = { snapshots: UsageLimitSnapshot[] }

/**
 * The usage limits of the person's plans as the agent CLIs on this machine
 * report them to BuildDog while they run, obtained via
 * `getUsageLimitsService(host)`. BuildDog reads them from Claude Code and Codex
 * only, and only for a subscription: a CLI on an API key, and every other CLI,
 * has no snapshot. Declare `limits:read`.
 */
export type ModuleUsageLimitsService = {
  /** The limits as BuildDog last heard them. */
  get(): Promise<UsageLimits>
  /** Called with the new limits when a reading changes them. Returns the unsubscriber; call it in `onShutdown`. */
  onChanged(listener: (limits: UsageLimits) => void): () => void
}

type ModuleUsageLimitsRegistry = {
  [K in keyof ModuleUsageLimitsService]: (
    moduleId: string,
    ...args: Parameters<ModuleUsageLimitsService[K]>
  ) => ReturnType<ModuleUsageLimitsService[K]>
}

const usageLimitsModuleServiceToken: ServiceToken<ModuleUsageLimitsRegistry> = { key: 'usage-limits.module-service' }

/**
 * The scoped usage-limits service for `host`'s module. `host.supports('usage-limits')`
 * says whether this host has it.
 */
export function getUsageLimitsService(host: MainHost): ModuleUsageLimitsService {
  const registry = host.requireService(usageLimitsModuleServiceToken)
  const moduleId = host.moduleId
  return {
    get: () => registry.get(moduleId),
    onChanged: (listener) => registry.onChanged(moduleId, listener),
  }
}

/** Whether a chat on a CLI and model would be held back by a usage limit now, and until when. */
export type UsageLimitAnswer = {
  limited: boolean
  /** When the last of the limits holding it back lifts (epoch ms); null when not limited or when one of them did not say. */
  resetsAt: number | null
  /** The windows holding it back. Empty when the CLI refused a turn without naming one. */
  windowIds: string[]
}

/**
 * Answers "is this CLI and model limited now, and until when?" from what
 * `get` or `onChanged` gave you. A chat is held back when its CLI is
 * `limited`, or when a window that meters its model (one whose `model` the id
 * contains) is at its limit; it runs again once every one of them has reset.
 * Pass the chat's concrete model id: `default` names no family. A model window
 * whose `model` the CLI did not name is not counted, because nothing says
 * which chats it holds back. A CLI with no snapshot is never limited here.
 */
export function usageLimitFor(
  limits: UsageLimits,
  input: { cli: string; model?: string; now?: number },
): UsageLimitAnswer {
  const now = input.now ?? Date.now()
  const snapshot = limits.snapshots.find((candidate) => candidate.cli === input.cli)
  if (!snapshot) return { limited: false, resetsAt: null, windowIds: [] }
  const model = (input.model ?? '').toLowerCase()
  const holds = (window: UsageLimitWindow): boolean => {
    if (window.status !== 'rejected') return false
    if (window.resetsAt !== null && window.resetsAt <= now) return false
    if (window.scope !== 'model') return true
    if (!window.model || !model) return false
    return new RegExp(`(^|[^a-z])${window.model.replace(/[^a-z0-9]/gu, '')}($|[^a-z])`, 'u').test(model)
  }
  const holding = snapshot.windows.filter(holds)
  const cliLimited = snapshot.limited && (snapshot.resetsAt === null || snapshot.resetsAt > now)
  if (!cliLimited && holding.length === 0) return { limited: false, resetsAt: null, windowIds: [] }
  const resets = holding.map((window) => window.resetsAt)
  if (cliLimited) resets.push(snapshot.resetsAt)
  const resetsAt = resets.some((reset) => reset === null) ? null : Math.max(...(resets as number[]))
  return { limited: true, resetsAt, windowIds: holding.map((window) => window.id) }
}

// ── Activity (permission `conversation:read`) ────────────────────────────

/** A Studio chat, summarised. */
export type ActivityChatSummary = {
  workspaceId: string
  agentId: string
  title: string
  /** The agent runtime the chat runs on (`claude-code`, `codex`, …). */
  cli: string
  providerId: string
  model: string
  createdAt: number
  updatedAt: number
  turnCount: number
  status: ModuleConversationStatus | 'absent'
}

export type ActivityListChatsInput = {
  /** Only chats active at or after this instant (epoch ms). */
  from?: number
  /** Only chats started before this instant (epoch ms). */
  to?: number
  workspaceId?: string
}

/**
 * One message the person sent in a chat, with the end of the agent's reply to
 * it (`replyTail`, its last few hundred characters) when it has one. Text is
 * redacted the way the app redacts its own transcripts.
 */
export type ActivityPrompt = {
  at: number
  workspaceId: string
  agentId: string
  text: string
  replyTail?: string
}

export type ActivityPromptsInput = {
  from: number
  to: number
  workspaceId?: string
  /** At most this many, newest kept. Default 200, at most 1000. */
  limit?: number
}

/** `not_found`: no chat, or no call, of that id can be read here. */
export type ModuleActivityErrorCode =
  'not_permitted' | 'approval_required' | 'invalid_input' | 'not_found' | 'unavailable'

export type ModuleActivityResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; code: ModuleActivityErrorCode; message: string }

// ── A chat's steps (permission `conversation:read`) ─────────────────────────

/** A chat, by its workspace and agent, as `listChats` names it. */
export type ActivityChatRef = { workspaceId: string; agentId: string }

/** What kind of work a tool call was, whichever agent made it. */
export type ActivityCallKind =
  | 'command'
  | 'file_read'
  | 'file_edit'
  | 'file_write'
  | 'search'
  | 'list'
  | 'web'
  | 'mcp'
  | 'subagent'
  | 'todo'
  | 'other'

/**
 * A file that a call read or changed. The line counts are there only for a
 * change that went through and whose lines are known.
 */
export type ActivityCallFile = { path: string; added?: number; removed?: number }

/**
 * One tool call. `id` is the call's id in the chat: `stepDetail` takes it, and
 * a lane that the call started has the same id. `summary` is the line that the
 * chat shows for it ("Edited app.ts"). `failed` is true for a call that the
 * chat marks as gone wrong, a command that exited non-zero included.
 * `outputCut` says that the chat's log keeps only part of its output; its
 * detail has more.
 */
export type ActivityCall = {
  id: string
  name: string
  kind: ActivityCallKind
  summary: string
  status: 'running' | 'ok' | 'error' | 'declined' | 'stopped'
  failed: boolean
  startedAt?: number
  endedAt?: number
  /** At most 100. */
  files: ActivityCallFile[]
  added?: number
  removed?: number
  outputCut?: true
}

/**
 * One run of work: the words that came before it, and the tool calls that the
 * agent made until it next said something.
 *
 * - `id` is the id of its first call, so it stays the same as calls join it.
 * - `turnId` is the turn that the chat draws it in; null for the step of a
 *   lane whose start is on an earlier page.
 * - `laneId` is null for the chat's own agent, otherwise its sub-agent's lane.
 * - `said` is what the agent wrote before the calls, as the chat shows it.
 *   `thought` is what the chat shows there as the agent's thinking. Some models
 *   put the sentence that explains the next calls in one, some in the other, so
 *   `said ?? thought` is the reason for the step. Both are absent when the
 *   agent gave none. Each is at most 32,768 characters (`saidCut`,
 *   `thoughtCut`).
 * - `summary` is what the step did in the app's words: "Edited 2 files".
 * - `added` and `removed` sum the calls whose lines are known; absent when none
 *   are. `failed` counts the calls that went wrong.
 * - `state` is `running` until the agent says something else or its turn ends,
 *   and for as long as one of the calls runs. `endedAt` is there once it is done.
 */
export type ActivityStep = {
  id: string
  turnId: string | null
  laneId: string | null
  said?: string
  saidCut?: true
  thought?: string
  thoughtCut?: true
  summary: string
  calls: ActivityCall[]
  added?: number
  removed?: number
  failed: number
  state: 'running' | 'done'
  startedAt?: number
  endedAt?: number
}

/**
 * A message that the person sent, at the time they sent it. One sent while the
 * agent was working is here too. Messages that BuildDog sent by itself are not.
 *
 * - `id` is the message's id in the chat, and `seq` its place in the chat's log.
 * - `turnId` is the turn it opened; null while no turn has taken it.
 * - `laneId` is the sub-agent that the person wrote to; null for the chat.
 * - `text` is at most 32,768 characters (`textCut`). `images` counts the
 *   pictures sent with it.
 */
export type ActivityMessage = {
  id: string
  seq?: number
  turnId: string | null
  laneId: string | null
  at?: number
  text: string
  textCut?: true
  images?: number
}

/**
 * A sub-agent. `id` is the id of the call that started it. `parentId` is the
 * lane that started it, null for the chat's own agent, and `stepId` the step
 * that did. `name` is what it was sent to do, `kind` the type of agent
 * ("Explore"). `unknown` is one whose end was never recorded. `reply` is what
 * it came back with, or, while it runs, what it said since its last call; it
 * is the start of a long one (`replyCut`), and `stepDetail` of the lane's id
 * has more.
 *
 * A lane with no `startedAt` started on an earlier page: `parentId` and
 * `stepId` are null, and the page that has its start says the rest.
 */
export type ActivityLane = {
  id: string
  parentId: string | null
  stepId: string | null
  turnId: string | null
  name?: string
  kind?: string
  state: 'running' | 'completed' | 'failed' | 'stopped' | 'unknown'
  startedAt?: number
  endedAt?: number
  reply?: string
  replyCut?: true
  error?: string
}

/**
 * One turn of the chat. `reply` is what the agent said after its last call:
 * the final reply once the turn has ended. While the turn runs it is the words
 * so far, which become a step's `said` if another call follows. `thought` is
 * the thinking there, in the same way. `error` says why a failed turn failed.
 * `steered` marks a turn that ended because the person's next message joined
 * the work: the work goes on in the next turn.
 */
export type ActivityTurn = {
  id: string
  state: 'running' | 'completed' | 'failed' | 'interrupted'
  model?: string
  startedAt?: number
  endedAt?: number
  reply?: string
  replyCut?: true
  thought?: string
  thoughtCut?: true
  error?: string
  steered?: true
}

/** What a stretch of a chat holds, each list in the order that it happened. */
export type ActivityStepItems = {
  turns: ActivityTurn[]
  messages: ActivityMessage[]
  steps: ActivityStep[]
  lanes: ActivityLane[]
}

/**
 * A page of a chat, whole turns where it can be. `before` is what `steps`
 * takes to read the page of earlier turns; null when `hasMore` is false.
 */
export type ActivityStepsPage = ActivityStepItems & { hasMore: boolean; before: number | null }

/** `turnLimit` is 1 to 100 of the person's messages, 10 when absent. */
export type ActivityStepsOptions = { before?: number; turnLimit?: number }

/**
 * Where `followSteps` starts: after `afterSeq`, in the log `generation` it was
 * read from. Absent, or a cursor that cannot be vouched for, starts from a
 * snapshot of the last `turnLimit` turns.
 */
export type ActivityFollowStepsOptions = { afterSeq?: number; generation?: string; turnLimit?: number }

/**
 * What `followSteps` delivers. First a `snapshot`, or, for a cursor that can be
 * vouched for, the `changed` items since it, when there are some. Then one `synchronized`
 * fence, then `changed` as the chat goes on. A `changed` frame holds whole
 * items, new or changed: put each in place of the one with its id. A snapshot
 * with `reset: true` replaces everything held. The cursor to come back with is
 * the last `seq` heard and the last `generation`. An `error` ends the stream.
 */
export type ActivityStepsFrame =
  | { type: 'snapshot'; page: ActivityStepsPage; reset?: true; generation?: string }
  | ({ type: 'changed'; seq: number } & ActivityStepItems)
  | { type: 'synchronized'; seq: number; generation?: string }
  | { type: 'error'; message: string }

/**
 * One call's input and output as BuildDog keeps them. Text comes back as a
 * string, anything else as its JSON. `cut` says that they were too long to
 * keep whole (over 5 MB together).
 */
export type ActivityStepDetail = {
  input: unknown
  output: unknown
  status: 'ok' | 'error' | 'declined' | 'stopped'
  exitCode?: number
  mime?: string
  cut: boolean
}

/**
 * The person's Studio chats in every open workspace, read-only, obtained via
 * `getActivityService(host)`: a summary of each, the person's prompts with the
 * tail of each reply, and each chat's steps, live and from its history, with
 * the input and the output of every tool call. It covers every chat on this
 * machine, whichever agent it runs on. Fields with a secret-shaped name are
 * redacted, as in the app's own transcripts; a secret inside a text, such as
 * a file that a command printed, is not. Chats in closed workspaces and agent
 * sessions outside Studio are not covered. Declare `conversation:read`: the
 * consent prompt flags it as a broad scope. Check
 * `host.supports('activity-steps')` before `steps`, `followSteps` and
 * `stepDetail`.
 */
export type ModuleActivityService = {
  listChats(input?: ActivityListChatsInput): Promise<ModuleActivityResult<{ chats: ActivityChatSummary[] }>>
  prompts(input: ActivityPromptsInput): Promise<ModuleActivityResult<{ prompts: ActivityPrompt[]; truncated: boolean }>>
  /** A page of a chat's steps: the newest turns, or those before `before`. Items are oldest first. */
  steps(
    ref: ActivityChatRef,
    options?: ActivityStepsOptions,
  ): Promise<ModuleActivityResult<{ page: ActivityStepsPage }>>
  /**
   * A chat's steps, then its changes as they happen, at most four times a
   * second. A chat that is not known yet is followed from the moment it is.
   * Returns the unsubscriber; call it in `onShutdown`. Throws on a malformed
   * ref or cursor.
   */
  followSteps(
    ref: ActivityChatRef,
    options: ActivityFollowStepsOptions | undefined,
    onFrame: (frame: ActivityStepsFrame) => void,
  ): () => void
  /** One call's input and output, by the call's id. `not_found` where none was kept. */
  stepDetail(ref: ActivityChatRef, callId: string): Promise<ModuleActivityResult<{ detail: ActivityStepDetail }>>
}

type ModuleActivityRegistry = {
  [K in keyof ModuleActivityService]: (
    moduleId: string,
    ...args: Parameters<ModuleActivityService[K]>
  ) => ReturnType<ModuleActivityService[K]>
}

const activityModuleServiceToken: ServiceToken<ModuleActivityRegistry> = { key: 'activity.module-service' }

/**
 * The scoped activity service for `host`'s module. `host.supports('activity')`
 * says whether this host has it.
 */
export function getActivityService(host: MainHost): ModuleActivityService {
  // Partial: a host older than the SDK lacks the methods added since.
  const registry: Pick<ModuleActivityRegistry, 'listChats' | 'prompts'> & Partial<ModuleActivityRegistry> =
    host.requireService(activityModuleServiceToken)
  const moduleId = host.moduleId
  const missing = (method: string) =>
    `This version of the app has no "${method}"; check host.supports('activity-steps').`
  return {
    listChats: (input) => registry.listChats(moduleId, input),
    prompts: (input) => registry.prompts(moduleId, input),
    steps: async (ref, options) =>
      registry.steps
        ? registry.steps(moduleId, ref, options)
        : { ok: false, code: 'unavailable', message: missing('steps') },
    followSteps: (ref, options, onFrame) => {
      if (registry.followSteps) return registry.followSteps(moduleId, ref, options, onFrame)
      onFrame({ type: 'error', message: missing('followSteps') })
      return () => {}
    },
    stepDetail: async (ref, callId) =>
      registry.stepDetail
        ? registry.stepDetail(moduleId, ref, callId)
        : { ok: false, code: 'unavailable', message: missing('stepDetail') },
  }
}
