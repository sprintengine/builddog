import type { StudioChatGlance, StudioChatGlanceState } from '../../../packages/studio-protocol/src/followed'
import { deriveTaskList } from '../../../packages/conversation-timeline/src/chatPills'
import { projectConversation } from '../../../packages/conversation-timeline/src/conversationProjection'
import type { ConversationKey, ConversationSessionSummary } from '../../shared/conversation-runtime'
import { chatAgentTitle, isSubagentRecord, type isFirstChatAgent } from '../../shared/agent-state'
import { conversationPhaseWorking, conversationSummaryPhase } from '../../shared/conversation/phase'
import { subagentLiveStatusOf } from '../../shared/conversation/subagentStatus'
import { newestSession, type ConversationBackend } from './conversation-backend'
import type { ConversationListWorkspace } from './conversation-host'

// What a link to a chat shows while the pointer rests on it
// (`conversation.glance`): read from the chat's record, its newest session and
// the end of its log, so a chat at rest is answered without being started.

/** Turns read for the agent's task list: a list is written once and ticked off over the next few. */
const GLANCE_TURNS = 10

export type ChatGlanceDeps = {
  /** The chat's record; null for a chat that this Studio does not hold. */
  chatOf(workspaceId: string): Pick<ConversationListWorkspace, 'name' | 'agents'> | null
  sessionsOf(chat: { workspaceId: string; agentId: string }): ConversationSessionSummary[]
  keyOf(workspaceId: string, agentId: string): ConversationKey | null
  runtime: Pick<ConversationBackend, 'readConversationSync' | 'listThreads'>
}

type Agent = NonNullable<NonNullable<ConversationListWorkspace['agents']>[string]>
type Threads = Parameters<typeof isFirstChatAgent>[1]

function stateOf(agent: Agent, latest: ConversationSessionSummary | undefined): StudioChatGlanceState {
  if (isSubagentRecord(agent)) {
    const status = subagentLiveStatusOf(agent, latest)
    if (status === 'starting') return 'working'
    return status === 'completed' ? 'done' : status
  }
  const phase = latest && latest.status !== 'stopped' ? conversationSummaryPhase(latest) : null
  if (phase === null) return 'idle'
  if (phase === 'waiting_for_approval' || phase === 'waiting_for_input') return 'needs_input'
  if (conversationPhaseWorking(phase)) return 'working'
  return phase === 'failed' ? 'failed' : 'idle'
}

export async function readChatGlance(
  deps: ChatGlanceDeps,
  chat: { workspaceId: string; agentId?: string },
): Promise<StudioChatGlance | null> {
  const record = deps.chatOf(chat.workspaceId)
  const agents = record?.agents ?? {}
  // A link that names no agent is to the chat, which its own first agent stands for.
  const own = Object.keys(agents).filter(
    (agentId) => agents[agentId]?.conversation && !isSubagentRecord(agents[agentId]),
  )
  const agentId = chat.agentId ?? own[0]
  const agent = agentId !== undefined && Object.hasOwn(agents, agentId) ? agents[agentId] : undefined
  if (!record || agentId === undefined || !agent) return null
  const key = deps.keyOf(chat.workspaceId, agentId)
  const latest = newestSession(deps.sessionsOf({ workspaceId: chat.workspaceId, agentId }))
  // Only a chat with several agents of its own has one that goes by another name than the chat's.
  let threads: Threads = []
  if (own.length > 1 && own.includes(agentId) && key) {
    const listed = await deps.runtime.listThreads(key)
    if (listed.ok)
      threads = listed.threads
        .filter((thread) => own.includes(thread.agentId))
        .map((thread) => ({ agentId: thread.agentId, createdAt: thread.createdAt, firstUserText: thread.title }))
  }
  const read = key ? await deps.runtime.readConversationSync(key, { turnLimit: GLANCE_TURNS }) : null
  const events = !read?.ok ? [] : read.kind === 'snapshot' ? read.page.events : read.events
  const tasks = events.length ? deriveTaskList(projectConversation(events).entries, false) : null
  const activityAt = Math.max(
    0,
    ...[events.at(-1)?.createdAt, latest?.lastTurnEndedAt, agent.subagentEnd?.at, agent.subagentOf?.startedAt].filter(
      (at): at is number => typeof at === 'number' && Number.isFinite(at),
    ),
  )
  return {
    agentId,
    title: chatAgentTitle(agent, agentId, record.name, threads),
    providerId: agent.conversation?.providerId ?? latest?.providerId ?? '',
    state: stateOf(agent, latest),
    ...(tasks ? { tasks: { completed: tasks.completed, total: tasks.total } } : {}),
    ...(activityAt > 0 ? { activityAt: Math.trunc(activityAt) } : {}),
  }
}
