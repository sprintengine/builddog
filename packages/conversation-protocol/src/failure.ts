// What went wrong, said as a kind rather than in an agent CLI's own words.
//
// A failed turn (`turn_failed`), a CLI install or update, and a sub-agent that
// ended carried only a message: the provider's text, which every client then
// read with its own patterns to guess whether a sign-in, an update or a retry
// would help. The codes the CLIs already give (Claude Code's
// `authentication_failed` and `rate_limit`, Codex's `codexErrorInfo`) were
// dropped on the way. A failure now carries one of these kinds beside the
// message, filled where the code is known, and the message stays the raw
// detail.
//
// A kind that this build does not name reads as `unknown`, and an event whose
// failure has no kind carries the message alone.

export const AGENT_FAILURE_KINDS = [
  /** The CLI's sign-in failed or expired. */
  'auth_expired',
  /** Signed in, but the account is not allowed this (a 403, an organisation policy). */
  'access_refused',
  /** The CLI is not installed where the chat runs. */
  'cli_missing',
  /** The CLI is too old for what was asked of it. */
  'cli_outdated',
  /** The CLI could not read its own config file (`path`). */
  'config_unreadable',
  /** The provider's service could not be reached. */
  'unreachable',
  /** The plan's usage limit is spent until `resetAt`. */
  'usage_limit',
  /** Too many requests in a short time. */
  'rate_limited',
  /** The provider's service is overloaded. */
  'overloaded',
  /** The conversation no longer fits the model's context window. */
  'context_full',
  /** The model the chat asked for does not exist, or the account cannot use it. */
  'model_unavailable',
  /** The chat's worktree could not be made. */
  'worktree_failed',
  /** The system refused the CLI a folder (macOS Files and Folders). */
  'permission_folder',
  /** Auto mode refused actions because its safety check could not judge them. */
  'auto_mode_unchecked',
  'unknown',
] as const

export type AgentFailureKind = (typeof AGENT_FAILURE_KINDS)[number]

export type AgentFailure = {
  kind: AgentFailureKind
  /** Whether trying the same thing again, unchanged, can work. */
  retryable: boolean
  /** When a usage limit lifts (epoch ms). */
  resetAt?: number
  /** The file a `config_unreadable` failure is about. */
  path?: string
  /** The agent CLI it is about (`codex`, `claude-code`). */
  cli?: string
  /** Set on a failed sign-in of an agent that the person added, when a terminal can be opened to sign in to it. */
  terminalSignIn?: true
}

const KNOWN: ReadonlySet<string> = new Set(AGENT_FAILURE_KINDS)

/** A failure from the wire, or null when there is none to read; a kind this build does not know is `unknown`. */
export function readAgentFailure(value: unknown): AgentFailure | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record.kind !== 'string') return null
  const kind = (KNOWN.has(record.kind) ? record.kind : 'unknown') as AgentFailureKind
  return {
    kind,
    retryable: record.retryable === true,
    ...(typeof record.resetAt === 'number' && Number.isFinite(record.resetAt) ? { resetAt: record.resetAt } : {}),
    ...(typeof record.path === 'string' && record.path ? { path: record.path } : {}),
    ...(typeof record.cli === 'string' && record.cli ? { cli: record.cli } : {}),
    ...(record.terminalSignIn === true ? { terminalSignIn: true as const } : {}),
  }
}
