// An error that knows what kind of failure it is, for the places a provider
// fails by throwing (a CLI that is not installed, found before anything is
// spawned) and the catch that turns it into `turn_failed` is somewhere else.
import type { AgentFailure } from '../../../packages/conversation-protocol/src/failure'

export class AgentFailureError extends Error {
  constructor(
    message: string,
    readonly failure: AgentFailure,
  ) {
    super(message)
    this.name = 'AgentFailureError'
  }
}

/** The kind an error carries, or null for a plain one. */
export function agentFailureOf(error: unknown): AgentFailure | null {
  return error instanceof AgentFailureError ? error.failure : null
}

/** A `turn_failed` payload's `failure` member for an error, spread in beside its message. */
export function failurePayload(error: unknown): { failure?: AgentFailure } {
  const failure = agentFailureOf(error)
  return failure ? { failure } : {}
}
