// Why an ACP agent's start or turn failed, read off what the agent sent: the
// reason it put beside a generic error, the kind of failure where a code or an
// exact sentence says one, and the replies and stop reasons that look like an
// answer and are not.

import type { AgentFailure } from '../../../packages/conversation-protocol/src/failure'
import { copy } from '../../shared/copy'
import { agentFailureOf } from './agent-failure-error'

/** A reply that says the turn failed, and what kind of failure when the words are known to mean one. */
export type AcpReplyFailure = { message: string; kind?: AgentFailure['kind'] }

const MAX_REASON_CHARS = 500

/** Takes out of an agent's words what must not be shown. */
export type CleanText = (text: string) => string

const asSaid: CleanText = (text) => text

/**
 * A text without the values of an agent's saved variables, wherever it repeats
 * one. Every text that such an agent prints or answers with a failure goes
 * through here before it is shown, stored or shortened. `cut` says that the
 * text is the end of a longer one, whose first characters can be the second
 * half of a value.
 */
export function withoutValues(text: string, values: readonly string[], cut = false): string {
  // Also as JSON spells it, since a program that prints its settings as JSON
  // puts a backslash before each quote. The longest first, or a value that is
  // part of another would leave the rest of it.
  const spelled = values
    .map((value) => value.trim())
    .filter(Boolean)
    .flatMap((value) => [value, JSON.stringify(value).slice(1, -1)])
  const known = [...new Set(spelled)].sort((a, b) => b.length - a.length)
  let rest = text
  if (cut) {
    const half = Math.max(0, ...known.map((value) => endOfValueAtStart(text, value)))
    if (half > 0) rest = `•••${text.slice(half)}`
  }
  return known.reduce((said, value) => said.replaceAll(value, '•••'), rest)
}

/** How many of a text's first characters are the end of a value whose beginning was cut off. */
function endOfValueAtStart(text: string, value: string): number {
  for (let length = Math.min(value.length - 1, text.length); length > 0; length--)
    if (text.startsWith(value.slice(-length))) return length
  return 0
}

/**
 * An error in the agent's own words. JSON-RPC leaves the reason to `data`,
 * and the protocol's SDKs put it there behind a bare "Internal error": as a
 * string, as `details`, or as `message` (Grok). It follows the message unless
 * the message already says it. `clean` takes out what must not be shown, before
 * a long reason is cut, so that no part of it is left at the cut.
 */
export function acpErrorText(error: unknown, clean: CleanText = asSaid): string {
  const message = clean(error instanceof Error ? error.message : String(error))
  const data = (error as { data?: unknown } | null)?.data
  const { details, message: inner } = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const given = [data, details, inner].find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  )
  const reason = given === undefined ? undefined : clean(given.trim())
  if (!reason || message.includes(reason)) return message
  const said = reason.length > MAX_REASON_CHARS ? `${reason.slice(0, MAX_REASON_CHARS)}…` : reason
  return `${message.trim().replace(/[.:]$/u, '')}: ${said}`
}

/** What kind of failure an error is, when it says: thrown with one, a sign-in, or a code the agent's profile names. */
export function acpErrorFailure(
  error: unknown,
  profile: { cli: string; errorKinds?: Record<number, AgentFailure['kind']> },
): AgentFailure | null {
  if (acpSignInRequired(error)) return { kind: 'auth_expired', retryable: false, cli: profile.cli }
  const code = (error as { code?: unknown } | null)?.code
  const kind = typeof code === 'number' ? profile.errorKinds?.[code] : undefined
  return kind ? { kind, retryable: false, cli: profile.cli } : agentFailureOf(error)
}

/** Why a turn that ended by itself has no whole reply, or undefined when it finished. */
export function acpUnfinishedReply(stopReason: string, agent: string): string | undefined {
  const words = copy.server.acpConversationProvider
  if (stopReason === 'refusal') return words.declinedToAnswer(agent)
  if (stopReason === 'max_tokens') return words.replyReachedLengthLimit(agent)
  if (stopReason === 'max_turn_requests') return words.replyReachedStepLimit(agent)
  return undefined
}

/**
 * Whether the agent said that it is not signed in: ACP's `auth_required`
 * error (-32000, "Authentication required"), as Grok, Kimi Code and
 * Antigravity answer a session or a prompt while signed out, or a sign-in
 * status of `unauthenticated`. The words are checked as well as the code,
 * because JSON-RPC leaves the codes near it to any error of a server's own.
 */
export function acpSignInRequired(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { code, message, signInRequired } = error as { code?: unknown; message?: unknown; signInRequired?: unknown }
  if (signInRequired === true) return true
  return code === -32000 && typeof message === 'string' && /authenticat/i.test(message)
}

/** The agent answered `session/load` that the session does not exist, rather than that it cannot be opened now. */
export function isMissingSessionError(error: unknown): boolean {
  const { code, message, data } = (error ?? {}) as { code?: unknown; message?: unknown; data?: unknown }
  if (typeof code !== 'number') return false
  // JSON-RPC "resource not found".
  if (code === -32002) return true
  let detail = ''
  try {
    detail = data === undefined ? '' : JSON.stringify(data)
  } catch {
    // Unserializable detail says nothing about the session.
  }
  return /not found|no such session|unknown session|does not exist|invalid session/i.test(
    `${typeof message === 'string' ? message : ''} ${detail}`,
  )
}

// What Cursor's agent says, as its reply, when it has lost its connection to
// Cursor's servers: the error it caught, or its generic apology, and nothing
// else. It then ends the prompt with an ordinary stop reason.
const CURSOR_TRANSPORT_LINES = [
  /^(?:Error: )?(?:RetriableError|ConnectError): \S/,
  /^Something went wrong communicating with the server\. Please try again\.$/,
]
const STACK_FRAME_LINE = /^\s+at \S/

/**
 * The reply itself when Cursor's whole reply is one of its connection
 * diagnostics (with the stack frames it may print under one), else undefined.
 * Such a turn failed: it never reached the model, and recorded as an answer it
 * would read as the agent's reply and be carried into the next turn's
 * history. Any other line, prose included, makes it an answer, so a reply that
 * explains an error is never taken for one.
 */
export function cursorTransportFailure(reply: string): string | undefined {
  const message = reply.trim()
  let diagnostic = false
  for (const line of message.split('\n')) {
    if (!line.trim() || (diagnostic && STACK_FRAME_LINE.test(line))) continue
    if (!CURSOR_TRANSPORT_LINES.some((pattern) => pattern.test(line.trim()))) return undefined
    diagnostic = true
  }
  return diagnostic ? message : undefined
}

// What Cursor's agent sends, as its reply, when the account needs attention.
// It then ends the prompt with an ordinary stop reason. Each goes out as one
// piece behind two newlines, which a model's own reply does not begin with, so
// an answer made of the same words (the text of a login page) stays an answer.
const CURSOR_ACCOUNT_REPLIES: ReadonlyArray<{ pattern: RegExp; kind: AgentFailure['kind'] }> = [
  { pattern: /^\n\nPlease sign in to continue$/u, kind: 'auth_expired' },
  { pattern: /^\n\nError: \[unauthenticated\] \S.*$/u, kind: 'auth_expired' },
  {
    pattern: /^\n\n(?:Upgrade your plan|Add a payment method|Check your settings) to continue$/u,
    kind: 'unknown',
  },
]

/** The failure Cursor's whole reply reports, if it reports one: an account problem or a lost connection. */
export function cursorReplyFailure(reply: string): AcpReplyFailure | undefined {
  const account = CURSOR_ACCOUNT_REPLIES.find(({ pattern }) => pattern.test(reply))
  if (account) return { message: reply.trim(), kind: account.kind }
  const message = cursorTransportFailure(reply)
  return message ? { message } : undefined
}

/**
 * Why an agent is waiting to try a request again, for `turn_retrying`: the kind
 * where its own words name one that the chat has words for, else its words.
 */
export function acpRetryReason(message: string): { error?: string; reason?: string } {
  if (/rate.?limit|too many requests/iu.test(message)) return { error: 'rate_limit' }
  if (/overloaded/iu.test(message)) return { error: 'overloaded' }
  const said = message.trim().split('\n', 1)[0]!.slice(0, 200)
  return said ? { reason: said } : {}
}
