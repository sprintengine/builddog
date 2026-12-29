import type { ConversationSessionSummary } from '../conversation-runtime'
import { conversationSummaryPhase, conversationTurnOpen, type ConversationPhase } from './phase'
import type { StudioProjectWork } from '../../../packages/studio-protocol/src/public'

// What a chat's row says it is doing, and what a project says of its chat. The
// window decides the first and the project's server the second, by this one
// rule, so a project never says "All done" over a chat that says it waits.

export type ChatActivity = 'working' | 'failed' | 'needs-input' | 'idle'

export function conversationPhaseActivity(phase: ConversationPhase): ChatActivity {
  if (phase === 'waiting_for_approval' || phase === 'waiting_for_input') return 'needs-input'
  if (phase === 'failed') return 'failed'
  if (phase === 'running' || phase === 'starting') return 'working'
  return 'idle'
}

const NO_SUBAGENT_IDS: ReadonlySet<string> = new Set()

/**
 * The row's existing status vocabulary, including when a terminal shares it.
 *
 * Working outranks failed. While anything in the chat is still running, the
 * chat has not failed, and a red mark over a running chat read as the app
 * being broken. The failure shows once the work stops.
 *
 * A sub-agent's failure is left out. It is reported to the agent that started
 * it, which handles it, and it shows on the sub-agent's own line. Without this,
 * one failed reviewer marked its whole chat failed for good, while the chat's
 * own agent was working or had already moved on.
 */
export function combinedAgentActivity(
  terminal: ChatActivity,
  conversations: readonly ConversationSessionSummary[],
  subagentIds: ReadonlySet<string> = NO_SUBAGENT_IDS,
): ChatActivity {
  const rank: Record<ChatActivity, number> = { idle: 0, failed: 1, working: 2, 'needs-input': 3 }
  let result = terminal
  for (const summary of conversations) {
    const next = conversationPhaseActivity(conversationSummaryPhase(summary))
    if (next === 'failed' && subagentIds.has(summary.agentId)) continue
    if (rank[next] > rank[result]) result = next
  }
  return result
}

/**
 * What a project says of its chat, from the newest session of each of the
 * chat's agents. An agent whose own turn is over and that only waits for the
 * agents it started is not counted beside them, so "1 working" is one piece of
 * work and not two.
 */
export function projectWorkOf(
  sessions: readonly ConversationSessionSummary[],
  subagentIds: ReadonlySet<string>,
): StudioProjectWork {
  const isWorking = (summary: ConversationSessionSummary) =>
    conversationPhaseActivity(conversationSummaryPhase(summary)) === 'working'
  const threads = sessions.filter((summary) => subagentIds.has(summary.agentId) && isWorking(summary)).length
  const leads = sessions.filter(
    (summary) =>
      !subagentIds.has(summary.agentId) && isWorking(summary) && (threads === 0 || conversationTurnOpen(summary)),
  ).length
  const working = threads + leads
  const activity = combinedAgentActivity('idle', sessions, subagentIds)
  if (activity === 'needs-input') {
    const asks = sessions.some((summary) => conversationSummaryPhase(summary) === 'waiting_for_input')
    return { state: asks ? 'question' : 'approval', working }
  }
  if (activity !== 'idle') return { state: activity, working }
  // A server that has restarted no longer holds how a chat's last turn ended,
  // and one that failed must not come back as done.
  const ended = sessions.some((summary) => !subagentIds.has(summary.agentId) && summary.phase === 'completed')
  return { state: ended ? 'done' : 'idle', working }
}
