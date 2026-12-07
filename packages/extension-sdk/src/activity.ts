// The person's own agent activity, read-only: token usage across every agent
// session on this machine (`usage:read`), and the chats and prompts of their
// Studio chats (`conversation:read`). Both are broad reads the person
// consents to at install; neither lets a module change anything. Beside them
// are the usage limits of the person's plans (`providers:read`), which say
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

// ── Usage limits (permission `providers:read`) ──────────────────────────────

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
 * has no snapshot. Declare `providers:read`.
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

/** A Studio chat, summarised. Never its tool output. */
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

export type ModuleActivityErrorCode = 'not_permitted' | 'approval_required' | 'invalid_input' | 'unavailable'

export type ModuleActivityResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; code: ModuleActivityErrorCode; message: string }

/**
 * The person's Studio chats in every open workspace, read-only, obtained via
 * `getActivityService(host)`. What it returns is summaries and the person's
 * own prompts with the tail of each reply — never tool calls, tool output,
 * attachments or anything secret-shaped. Chats in closed workspaces and agent
 * sessions outside Studio are not covered. Declare `conversation:read`:
 * the consent prompt flags it as a broad scope.
 */
export type ModuleActivityService = {
  listChats(input?: ActivityListChatsInput): Promise<ModuleActivityResult<{ chats: ActivityChatSummary[] }>>
  prompts(input: ActivityPromptsInput): Promise<ModuleActivityResult<{ prompts: ActivityPrompt[]; truncated: boolean }>>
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
  const registry = host.requireService(activityModuleServiceToken)
  const moduleId = host.moduleId
  return {
    listChats: (input) => registry.listChats(moduleId, input),
    prompts: (input) => registry.prompts(moduleId, input),
  }
}
