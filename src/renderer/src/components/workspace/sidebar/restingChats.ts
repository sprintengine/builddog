import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import type { RemoteConversation, RemoteSessionRow } from '../otherMachines/remoteSessionsModel'

/**
 * What this computer's own list says of the agents in each of its chats, by
 * chat: the last reply, and when it finished. A chat keeps its session only
 * while the app that ran it is up, and a move to another agent ends it, so
 * the session alone left a row blank after a restart. The list reads the
 * chat's transcript, as it does for every device that follows this computer.
 *
 * Only an agent with something to say is here: a reply, a failure, or a
 * question that still waits for an answer. A chat
 * keeps the array it had while its agents say the same, so its row, which is
 * memoized, is not drawn again each time that the list is read.
 */
export function listedAgentsByChat(
  rows: readonly RemoteConversation[],
  previous: ReadonlyMap<string, readonly ConversationSessionSummary[]> | null,
): Map<string, readonly ConversationSessionSummary[]> {
  const byChat = new Map<string, readonly ConversationSessionSummary[]>()
  for (const row of rows) {
    if (row.route !== WINDOW_STUDIO_ROUTE) continue
    const agents = row.agents.filter((agent) => agent.replyPreview || saysAtRest(agent.phase)).map(atRest)
    if (agents.length === 0) continue
    const prior = previous?.get(row.workspaceId)
    byChat.set(row.workspaceId, prior && saysTheSame(prior, agents) ? prior : agents)
  }
  return byChat
}

/** The phases that outlast a session. An agent listed in any other has finished. */
type PhaseAtRest = 'failed' | 'waiting_for_input'
const saysAtRest = (phase: RemoteSessionRow['phase']): phase is PhaseAtRest =>
  phase === 'failed' || phase === 'waiting_for_input'

/** A listed agent as the summary a chat's line is drawn from: at rest, whatever it was doing when its session ended. */
function atRest(agent: RemoteSessionRow): ConversationSessionSummary {
  const finishedAt = agent.lastTurnEndedAt ?? undefined
  return {
    sessionId: agent.sessionId,
    workspaceId: agent.workspaceId,
    agentId: agent.remoteAgentId,
    providerId: agent.providerId ?? '',
    modelId: agent.modelId ?? '',
    displayName: agent.title,
    status: 'stopped',
    phase: saysAtRest(agent.phase) ? agent.phase : 'completed',
    createdAt: finishedAt ?? 0,
    updatedAt: finishedAt ?? 0,
    ...(finishedAt === undefined ? {} : { lastTurnEndedAt: finishedAt }),
    ...(agent.replyPreview ? { lastAssistantText: agent.replyPreview } : {}),
  }
}

function saysTheSame(a: readonly ConversationSessionSummary[], b: readonly ConversationSessionSummary[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * A chat's sessions, and its listed agents that have none. A session says the
 * chat freshest. One that has not said what the last reply was (just resumed,
 * or just moved to another agent) takes the list's word for it; one whose
 * reply is empty has been written to since, and keeps its own.
 */
export function withListedAgents(
  sessions: readonly ConversationSessionSummary[],
  listed: readonly ConversationSessionSummary[],
): readonly ConversationSessionSummary[] {
  if (listed.length === 0) return sessions
  const byAgent = new Map(listed.map((agent) => [agent.agentId, agent]))
  const held = new Set(sessions.map((session) => session.agentId))
  return [
    ...sessions.map((session) => {
      const said = session.lastAssistantText === undefined ? byAgent.get(session.agentId)?.lastAssistantText : undefined
      return said === undefined ? session : { ...session, lastAssistantText: said }
    }),
    ...listed.filter((agent) => !held.has(agent.agentId)),
  ]
}
