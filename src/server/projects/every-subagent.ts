import type { SubagentLifecycle } from '../../main/subagent-lifecycle'
import type { AgentState } from '../../shared/agent-state'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import type { ElsewhereThreads } from './elsewhere-threads'

// All of a chat's sub-agents in one: the ones on its record, which run here,
// and a project's threads that are chats on other machines
// (`elsewhere-threads.ts`). Whoever starts, stops, lists or hears of
// sub-agents reads this, so that none of them has to ask where one is.

type Chat = { workspaceId: string; agentId: string }

export type EverySubagent = {
  /** The agents of a chat's workspace by id, or null when it is not on record here. */
  agentsOf(workspaceId: string): Readonly<Record<string, AgentState>> | null
  session(chat: Chat): ConversationSessionSummary | undefined
  /** Whether it asked the person for something that its task goes on with. */
  awaitsPerson(chat: Chat): boolean
  /** Whether it works while the agent that started it rests: its end is news then too. */
  worksElsewhere(chat: Chat): boolean
} & Pick<SubagentLifecycle, 'stop' | 'fail' | 'awaitsTask' | 'beginRound' | 'result'>

export function everySubagent(
  here: Pick<EverySubagent, 'agentsOf' | 'session' | 'awaitsPerson'> & { lifecycle: SubagentLifecycle },
  elsewhere: () => ElsewhereThreads | null,
): EverySubagent {
  const there = (chat: Chat) => {
    const threads = elsewhere()
    return threads?.has(chat) ? threads : null
  }
  const lifecycleOf = (chat: Chat): SubagentLifecycle => (there(chat) ?? here).lifecycle
  return {
    agentsOf(workspaceId) {
      const agents = here.agentsOf(workspaceId)
      const threads = agents && elsewhere()?.agentsOf(workspaceId)
      return threads && Object.keys(threads).length > 0 ? { ...agents, ...threads } : agents
    },
    session: (chat) => (there(chat) ?? here).session(chat),
    awaitsPerson: (chat) => (there(chat) ?? here).awaitsPerson(chat),
    worksElsewhere: (chat) => there(chat) !== null,
    stop: (chat) => lifecycleOf(chat).stop(chat),
    fail: (chat, message, refused) => lifecycleOf(chat).fail(chat, message, refused),
    awaitsTask: (chat) => lifecycleOf(chat).awaitsTask(chat),
    beginRound: (chat, task) => lifecycleOf(chat).beginRound(chat, task),
    result: (chat) => lifecycleOf(chat).result(chat),
  }
}
