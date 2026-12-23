// The person's own agent activity as modules read it: token usage across every
// agent session on this machine (permission `usage:read`, served by
// main/usage/usage-service.ts) and their Studio chats and prompts (permission
// `conversation:read`, served by main/module-host/module-activity.ts).
// The SDK mirrors these shapes by hand and the drift guard pins the two
// together. Type-only.

import type {
  StudioModuleUsageAnswer,
  StudioModuleUsageErrorCode,
  StudioModuleUsageGroupBy,
  StudioModuleUsageQuery,
  StudioModuleUsageRow,
  StudioModuleUsageSource,
  StudioModuleUsageTokens,
} from '../../../packages/studio-protocol/src/public'
import type { ModuleConversationStatus } from './conversation-service'

// ── Usage ────────────────────────────────────────────────────────────────────

// The wire shapes are the Studio protocol's (`module-service-types.ts`).
export type UsageGroupBy = StudioModuleUsageGroupBy
export type UsageQuery = StudioModuleUsageQuery
export type UsageTokens = StudioModuleUsageTokens
export type UsageRow = StudioModuleUsageRow
export type UsageSource = StudioModuleUsageSource
export type ModuleUsageErrorCode = StudioModuleUsageErrorCode

export type ModuleUsageResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; code: ModuleUsageErrorCode; message: string }

export type UsageQueryResult = ModuleUsageResult<{
  rows: UsageRow[]
  scannedAt: number | null
  sources: UsageSource[]
}>

// What the protocol carries is what the service answers.
const usageShape: [UsageQueryResult] extends [StudioModuleUsageAnswer]
  ? [StudioModuleUsageAnswer] extends [UsageQueryResult]
    ? true
    : false
  : false = true
void usageShape

export type ModuleUsageService = {
  query(query: UsageQuery): Promise<UsageQueryResult>
  onChanged(listener: () => void): () => void
}

export type ModuleUsageRegistry = {
  [K in keyof ModuleUsageService]: (
    moduleId: string,
    ...args: Parameters<ModuleUsageService[K]>
  ) => ReturnType<ModuleUsageService[K]>
}

// ── Usage limits ─────────────────────────────────────────────────────────────

// The plan limits a module reads (permission `limits:read`, served by
// main/module-host/module-usage-limits.ts from the app's one store). Each
// snapshot names the runtime id a module uses everywhere else, not the store's
// provider, and each model window names the family it meters where the CLI said.
export type UsageLimitStatus = 'allowed' | 'warning' | 'rejected'

export type UsageLimitWindow = {
  id: string
  label: string
  usedPercent: number | null
  resetsAt: number | null
  durationMs?: number
  scope?: 'model'
  model?: string
  status: UsageLimitStatus
  observedAt: number
}

export type UsageLimitSnapshot = {
  cli: string
  plan?: string
  limited: boolean
  resetsAt: number | null
  windows: UsageLimitWindow[]
  observedAt: number
}

export type UsageLimits = { snapshots: UsageLimitSnapshot[] }

export type ModuleUsageLimitsService = {
  get(): Promise<UsageLimits>
  onChanged(listener: (limits: UsageLimits) => void): () => void
}

export type ModuleUsageLimitsRegistry = {
  [K in keyof ModuleUsageLimitsService]: (
    moduleId: string,
    ...args: Parameters<ModuleUsageLimitsService[K]>
  ) => ReturnType<ModuleUsageLimitsService[K]>
}

// ── Activity ─────────────────────────────────────────────────────────────────

export type ActivityChatSummary = {
  workspaceId: string
  agentId: string
  title: string
  cli: string
  providerId: string
  model: string
  createdAt: number
  updatedAt: number
  turnCount: number
  status: ModuleConversationStatus | 'absent'
}

export type ActivityListChatsInput = {
  from?: number
  to?: number
  workspaceId?: string
}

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
  limit?: number
}

export type ModuleActivityErrorCode =
  'not_permitted' | 'approval_required' | 'invalid_input' | 'not_found' | 'unavailable'

export type ModuleActivityResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; code: ModuleActivityErrorCode; message: string }

// ── A chat's steps ────────────────────────────────────────────────────────

export type ActivityChatRef = { workspaceId: string; agentId: string }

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

export type ActivityCallFile = { path: string; added?: number; removed?: number }

export type ActivityCall = {
  id: string
  name: string
  kind: ActivityCallKind
  summary: string
  status: 'running' | 'ok' | 'error' | 'declined' | 'stopped'
  failed: boolean
  startedAt?: number
  endedAt?: number
  files: ActivityCallFile[]
  added?: number
  removed?: number
  outputCut?: true
}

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

export type ActivityStepItems = {
  turns: ActivityTurn[]
  messages: ActivityMessage[]
  steps: ActivityStep[]
  lanes: ActivityLane[]
}

export type ActivityStepsPage = ActivityStepItems & { hasMore: boolean; before: number | null }

export type ActivityStepsOptions = { before?: number; turnLimit?: number }

export type ActivityFollowStepsOptions = { afterSeq?: number; generation?: string; turnLimit?: number }

export type ActivityStepsFrame =
  | { type: 'snapshot'; page: ActivityStepsPage; reset?: true; generation?: string }
  | ({ type: 'changed'; seq: number } & ActivityStepItems)
  | { type: 'synchronized'; seq: number; generation?: string }
  | { type: 'error'; message: string }

export type ActivityStepDetail = {
  input: unknown
  output: unknown
  status: 'ok' | 'error' | 'declined' | 'stopped'
  exitCode?: number
  mime?: string
  cut: boolean
}

export type ModuleActivityService = {
  listChats(input?: ActivityListChatsInput): Promise<ModuleActivityResult<{ chats: ActivityChatSummary[] }>>
  prompts(input: ActivityPromptsInput): Promise<ModuleActivityResult<{ prompts: ActivityPrompt[]; truncated: boolean }>>
  steps(
    ref: ActivityChatRef,
    options?: ActivityStepsOptions,
  ): Promise<ModuleActivityResult<{ page: ActivityStepsPage }>>
  followSteps(
    ref: ActivityChatRef,
    options: ActivityFollowStepsOptions | undefined,
    onFrame: (frame: ActivityStepsFrame) => void,
  ): () => void
  stepDetail(ref: ActivityChatRef, callId: string): Promise<ModuleActivityResult<{ detail: ActivityStepDetail }>>
}

export type ModuleActivityRegistry = {
  [K in keyof ModuleActivityService]: (
    moduleId: string,
    ...args: Parameters<ModuleActivityService[K]>
  ) => ReturnType<ModuleActivityService[K]>
}
