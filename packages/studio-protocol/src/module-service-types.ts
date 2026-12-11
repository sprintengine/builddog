// The shapes the token-usage service answers an extension in: its worker
// (`getUsageService`) and its frames (`usage.query` through `extension.call`)
// read the same ones.

export type StudioModuleUsageGroupBy = 'day' | 'model' | 'workspace' | 'session' | 'provider'

/** A window of token usage to read, and how to group it. */
export type StudioModuleUsageQuery = {
  from: number
  to: number
  groupBy?: StudioModuleUsageGroupBy[]
}

export type StudioModuleUsageTokens = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export type StudioModuleUsageRow = {
  day?: string
  model?: string
  providerId?: string
  workspaceId?: string | null
  sessionId?: string
  agentId?: string
  chatTitle?: string | null
  tokens: StudioModuleUsageTokens
  requests: number
  reportedCostUsd: number | null
}

export type StudioModuleUsageSource = {
  id: 'studio' | 'claude-code' | 'codex' | 'opencode' | 'gemini' | 'grok'
  found: number
  error: string | null
}

export type StudioModuleUsageErrorCode = 'not_permitted' | 'approval_required' | 'invalid_input' | 'unavailable'

/** The usage service's answer: its rows, or its own refusal. */
export type StudioModuleUsageAnswer =
  | ({ ok: true } & { rows: StudioModuleUsageRow[]; scannedAt: number | null; sources: StudioModuleUsageSource[] })
  | { ok: false; code: StudioModuleUsageErrorCode; message: string }
