// What a failure means to the person reading it, the same on every client: a
// plain title, one sentence of what to do, and the actions that would help,
// named by id. Each surface wires the ids it can carry out (the desktop's turn
// card can open a sign-in; the phone shows the words) and leaves the rest.
//
// The kind comes from the failure itself (`AgentFailure`, filled where the
// CLI gave a code). An event from before kinds existed has none, and its
// words are read with the patterns the desktop's turn card always used, so an
// old transcript reads as it did.

import { readAgentFailure, type AgentFailure, type AgentFailureKind } from './protocol.js'

export type AgentFailureAction =
  | 'sign_in'
  | 'retry'
  | 'install_cli'
  | 'update_cli'
  | 'open_settings:agents'
  | 'open_file'
  | 'resume_at_reset'
  | 'compact'
  | 'open_subagent'

export type PresentedAgentFailure = {
  kind: AgentFailureKind
  title: string
  /** One sentence: what to do about it. */
  sentence: string
  actions: AgentFailureAction[]
  /** The provider's own reason for a refusal of access, which is what to take to whoever grants it. */
  refusal?: string
}

export type AgentFailureContext = {
  /** Who failed, as the chat names it: "Codex", "Claude". */
  agentName: string
  /** The CLI's display name, when it differs from the agent's ("Claude Code"). */
  cliName?: string
  /** How a reset time reads; the default is the device's own clock format. */
  formatTime?: (epochMs: number) => string
}

// ── The fallback for failures without a kind ──────────────────────────────

// A CLI that ended because it did not know an option, or a value of one, that
// it was started with. BuildDog gives the options of a current version, so the
// one installed is older: Claude Code 2.1.80 "exited unexpectedly. (error:
// unknown option '--await-initialize')". It counts only beside the exit, so a
// command that the agent ran and got wrong is not read as one.
const REFUSED_OPTION = /\bexited\b[^]*\berror: (?:unknown option '--|option '--[^']*' argument '[^']*' is invalid)/i

/**
 * Whether a failure says the CLI is too old for what was asked of it, as a CLI
 * says of a model newer than it knows, or of an option.
 */
export function isUpdateShapedFailure(reason: string | undefined): boolean {
  if (REFUSED_OPTION.test(reason ?? '')) return true
  return /\b(?:requires?|needs?)\b[^.]*\bnewer version\b|\bupgrade to the latest\b|\bupdate (?:your |the )?(?:cli|codex)\b/iu.test(
    reason ?? '',
  )
}

// Auth-shaped: whole words and stems, so a path or message that merely
// contains "author" or a number with 401 in it is not read as a lapsed login.
// A refusal of access is not one either, though the Claude CLI files a 403 as
// an authentication failure: signing in again cannot grant what the account
// is not allowed.
export function isAuthShapedFailure(reason: string | undefined): boolean {
  return Boolean(
    reason &&
    permissionDeniedReason(reason) === undefined &&
    /authenticat|unauthori[sz]ed|\bauth\b|log ?in|oauth|credential|\b401\b|expired|api key/i.test(reason),
  )
}

// The provider's own reason for refusing access ("Your organization does not
// have access to this model."), read from after the 403; empty when it gave
// none, undefined when the failure is not a refusal. A JSON error body gives
// its message. A bare 403 elsewhere in the text counts only beside wording
// that says access was refused.
const REFUSAL_WORDING =
  /permission|forbidden|(?:does not|doesn['’]t|do not|don['’]t) have access|access (?:is )?denied|not allowed/i
export function permissionDeniedReason(text: string | undefined): string | undefined {
  if (!text) return undefined
  const status = /API Error:\s*403\b/i.exec(text) ?? (REFUSAL_WORDING.test(text) ? /\b403\b/.exec(text) : null)
  if (!status) return undefined
  const rest = text
    .slice(status.index + status[0].length)
    .replace(/^[\s:–—-]*(?:forbidden\b[\s:–—-]*)?/i, '')
    .trim()
  if (rest.startsWith('{')) {
    try {
      const body = JSON.parse(rest) as { message?: unknown; error?: { message?: unknown } }
      const message = body.error?.message ?? body.message
      if (typeof message === 'string') return message.trim()
    } catch {
      // Not JSON after all: the text reads as it came.
    }
  }
  return rest
}

// "Usage credits required for 1M context · switch models with /model, or…",
// "Request rejected (429) · Extra usage is required for long context requests."
const CREDITS_FOR_LONG_CONTEXT =
  /\b(?:usage credits|extra usage)\b(?: (?:is|are))? required for (?:1M|long)[ -]context\b/i

/**
 * What Claude Code says when a model's long context is billed apart from the
 * plan and the account has nothing to pay it with, without the codes in front;
 * undefined for any other failure. It comes back as a 429, as a spent plan
 * does, but no wait lifts it: another model does.
 */
export function longContextCreditsRefusal(text: string | undefined): string | undefined {
  if (!text || !CREDITS_FOR_LONG_CONTEXT.test(text)) return undefined
  return text.replace(/^\s*(?:API Error:\s*)?(?:Request rejected \(429\)\s*·\s*)?/i, '').trim()
}

/**
 * The words the desktop adds to a failure macOS caused by keeping the CLI out
 * of a protected folder (src/shared/conversation/macosPrivacyFolders.ts says
 * them; its test holds the two to the same sentence).
 */
export const MACOS_PRIVACY_FOLDER_MARK = 'macOS may be blocking access to this folder.'

/** A failure's kind read from its words alone, for an event that carries none. */
export function inferAgentFailure(reason: string | undefined, detail: string | undefined): AgentFailure {
  const words = `${reason ?? ''} ${detail ?? ''}`
  if (words.includes(MACOS_PRIVACY_FOLDER_MARK)) return { kind: 'permission_folder', retryable: false }
  if (isUpdateShapedFailure(words)) return { kind: 'cli_outdated', retryable: false }
  if (longContextCreditsRefusal(words)) return { kind: 'model_unavailable', retryable: false }
  if (permissionDeniedReason(detail) !== undefined || permissionDeniedReason(reason) !== undefined)
    return { kind: 'access_refused', retryable: false }
  if (isAuthShapedFailure(words)) return { kind: 'auth_expired', retryable: false }
  return { kind: 'unknown', retryable: true }
}

// ── Words ─────────────────────────────────────────────────────────────────

function defaultTime(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

const sentenceEnd = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/**
 * The provider's own reason, for a failure of no known kind, when it reads as a
 * sentence: its first line, unless that is code or longer than a card can hold.
 * The rest stays under the card's details.
 */
function plainReason(reason: string | undefined | null): string | null {
  const line = reason?.trim().split('\n', 1)[0]?.trim() ?? ''
  if (line.length < 4 || line.length > 200 || !/\s/.test(line) || /^[[{<]|\bat \S+:\d+/.test(line)) return null
  return sentenceEnd(line.charAt(0).toUpperCase() + line.slice(1))
}

/**
 * One failure as a person reads it. `failure` is the structured one when the
 * event carried it; without it the reason and detail are read for a kind.
 */
export function presentAgentFailure(
  input: { failure?: AgentFailure | null | undefined; reason?: string | undefined; detail?: string | undefined },
  context: AgentFailureContext,
): PresentedAgentFailure {
  const failure = readAgentFailure(input.failure) ?? inferAgentFailure(input.reason, input.detail)
  const agent = context.agentName
  const cli = context.cliName ?? agent
  const retry: AgentFailureAction[] = ['retry']
  switch (failure.kind) {
    case 'auth_expired':
      return {
        kind: failure.kind,
        title: `${agent} needs you to sign in`,
        sentence: 'Sign-in failed or expired. Sign in, then try again.',
        actions: ['sign_in', 'retry'],
      }
    case 'access_refused': {
      const refusal = permissionDeniedReason(input.detail) ?? permissionDeniedReason(input.reason)
      return {
        kind: failure.kind,
        title: 'Access refused',
        sentence: refusal
          ? `${agent} was refused access: ${sentenceEnd(refusal)} Ask whoever manages the account, then try again.`
          : `${agent} was refused access. Ask whoever manages the account, then try again.`,
        actions: retry,
        ...(refusal ? { refusal } : {}),
      }
    }
    case 'cli_missing':
      return {
        kind: failure.kind,
        title: `${cli} is not installed`,
        sentence: `Install ${cli} in Settings › Agents, then try again.`,
        actions: ['install_cli', 'open_settings:agents'],
      }
    case 'cli_outdated':
      return {
        kind: failure.kind,
        title: `${cli} needs an update`,
        sentence: 'Update it in Settings › Agents, then try again.',
        actions: ['update_cli', 'retry'],
      }
    case 'config_unreadable':
      return {
        kind: failure.kind,
        title: `${cli} couldn’t read its config`,
        sentence: failure.path
          ? `Fix or move the file at ${failure.path}, then try again.`
          : 'Fix its config file, then try again.',
        actions: failure.path ? ['open_file', 'retry'] : retry,
      }
    case 'unreachable':
      return {
        kind: failure.kind,
        title: `${agent} couldn’t reach its service`,
        sentence: 'Check the connection, then try again.',
        actions: retry,
      }
    case 'usage_limit':
      return {
        kind: failure.kind,
        title: 'Usage limit reached',
        sentence: failure.resetAt
          ? `The plan's limit lifts at ${(context.formatTime ?? defaultTime)(failure.resetAt)}. Resume then, or try again on another plan.`
          : "Wait for the plan's limit to lift, then try again.",
        actions: failure.resetAt ? ['resume_at_reset', 'retry'] : retry,
      }
    case 'rate_limited':
      return {
        kind: failure.kind,
        title: 'Too many requests',
        sentence: 'The service is limiting requests for a moment. Wait a little, then try again.',
        actions: retry,
      }
    case 'overloaded':
      return {
        kind: failure.kind,
        title: `${agent}'s service is overloaded`,
        sentence: 'It is busy right now. Try again in a moment.',
        actions: retry,
      }
    case 'model_unavailable': {
      const credits = longContextCreditsRefusal(input.detail) ?? longContextCreditsRefusal(input.reason)
      if (credits)
        return {
          kind: failure.kind,
          title: 'This model needs usage credits',
          sentence: `${agent} says: ${sentenceEnd(credits)} Pick another model for this chat, then try again.`,
          actions: retry,
        }
      return {
        kind: failure.kind,
        title: 'This model is not available',
        sentence: 'Pick another model for this chat, then try again.',
        actions: retry,
      }
    }
    case 'context_full':
      return {
        kind: failure.kind,
        title: 'The conversation is too long',
        sentence: 'Compact it to make room, then try again.',
        actions: ['compact', 'retry'],
      }
    case 'worktree_failed':
      return {
        kind: failure.kind,
        title: 'The worktree couldn’t be set up',
        sentence: 'Try again, or start the chat in the project folder instead.',
        actions: retry,
      }
    case 'permission_folder':
      return {
        kind: failure.kind,
        title: `macOS kept ${agent} out of this folder`,
        sentence: `${MACOS_PRIVACY_FOLDER_MARK} Allow it in System Settings › Privacy & Security › Files and Folders.`,
        actions: retry,
      }
    case 'auto_mode_unchecked':
      return {
        kind: failure.kind,
        title: 'Auto mode couldn’t check some actions',
        sentence:
          'Its safety check gave no answer, so they were refused rather than run unchecked. Try again, or switch the chat to Manual to approve them yourself.',
        actions: retry,
      }
    default:
      return {
        kind: 'unknown',
        title: `${agent} couldn't finish this turn`,
        sentence: plainReason(input.detail) ?? plainReason(input.reason) ?? 'Something went wrong while responding.',
        actions: retry,
      }
  }
}
