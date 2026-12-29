import type { AgentFailure } from '../../../packages/conversation-protocol/src/failure'
import type { AgentState } from '../agent-state'
import type { ConversationSessionSummary } from '../conversation-runtime'
import { conversationSummaryPhase } from './phase'

/** What its record says of a sub-agent's run. */
type SubagentRecord = Pick<AgentState, 'subagentEnd' | 'subagentRound' | 'subagentQueued'>

/**
 * Where a sub-agent stands, as its parent's tools and the panel say it.
 * `queued`: it starts by itself once fewer of its siblings run.
 */
export type SubagentStatus = 'queued' | 'starting' | 'working' | 'needs_input' | 'completed' | 'failed' | 'stopped'

/** Whether a sub-agent's status is one it stays in until someone sends it a message. */
export function subagentEnded(status: SubagentStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'stopped'
}

/** How it ended if it has, else what its session is doing. */
export function subagentStatusOf(
  agent: SubagentRecord | undefined,
  summary: ConversationSessionSummary | undefined,
): SubagentStatus {
  if (agent?.subagentQueued) return 'queued'
  if (agent?.subagentEnd) return agent.subagentEnd.status
  const round = agent?.subagentRound
  const phase = summary ? conversationSummaryPhase(summary) : null
  if (phase === 'waiting_for_approval' || phase === 'waiting_for_input') return 'needs_input'
  if (phase === 'running') return 'working'
  // A round its parent has just sent, before its session has taken it: the
  // session still says how the last round left it (or, after a restart, is
  // not listed at all), which is not how this one stands. A last round that
  // ended in the same millisecond is still the last one.
  if (round && (!summary || (summary.lastTurnEndedAt ?? 0) <= round.startedAt)) return 'starting'
  if (!summary || !phase) return 'stopped'
  if (phase === 'failed') return 'failed'
  if (summary.status === 'stopped') return 'stopped'
  // Between the session starting and its first message going out.
  if (phase === 'starting' || summary.lastTurnEndedAt === undefined) return 'starting'
  return 'completed'
}

/**
 * Where a sub-agent stands right now, for a person reading it: as above, except
 * that a sub-agent is a chat, and one that has ended goes on working when a
 * person writes to it. Its end stays on its record, which is what its parent's
 * tools read, so the follow-up does not undo the task it reported; a row reads
 * this, or it would say Done over a turn that is running.
 */
export function subagentLiveStatusOf(
  agent: SubagentRecord | undefined,
  summary: ConversationSessionSummary | undefined,
): SubagentStatus {
  if (!agent?.subagentEnd || !summary || agent.subagentQueued) return subagentStatusOf(agent, summary)
  const phase = conversationSummaryPhase(summary)
  if (phase === 'waiting_for_approval' || phase === 'waiting_for_input') return 'needs_input'
  return phase === 'running' ? 'working' : agent.subagentEnd.status
}

/**
 * What kind of failure ended a sub-agent, for whoever draws it. A missing
 * sign-in is said only while signing in would still carry its task on: once a
 * person has written to it, that message is its next step, and what became of
 * it is in its own chat.
 */
export function subagentFailureOf(
  agent: SubagentRecord | undefined,
  summary: ConversationSessionSummary | undefined,
): AgentFailure | undefined {
  const end = agent?.subagentEnd
  if (end?.failure?.kind !== 'auth_expired') return end?.failure
  return (summary?.lastUserMessageAt ?? 0) > end.at ? undefined : end.failure
}

/** Whether a sub-agent's task waits for its CLI to be signed in. */
export function subagentAwaitsSignIn(
  agent: SubagentRecord | undefined,
  summary: ConversationSessionSummary | undefined,
): boolean {
  return subagentFailureOf(agent, summary)?.kind === 'auth_expired'
}
