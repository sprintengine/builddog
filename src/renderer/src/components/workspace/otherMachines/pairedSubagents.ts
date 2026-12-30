import type { ConversationSubagent } from '../../../../../../packages/conversation-protocol/src/public'
import type { StudioClient } from '../../../../../../packages/client-runtime/src/public'
import { findAgentsAbove } from '../../../../../shared/conversation/subagentPath'
import { holdEnvironmentStudio } from '../../../studio/environmentStudio'
import { machineNameOfRoute } from '../../panels/agentChat/paneChat'
import { listedAgentsOfChat } from './listedChatAgents'

/** How long a machine has to say which sub-agents one agent has. */
const SUBAGENTS_WAIT_MS = 5_000

function subagentsOnce(
  client: StudioClient,
  key: { workspaceId: string; agentId: string },
): Promise<readonly ConversationSubagent[]> {
  return new Promise((resolve) => {
    // The first word may come before `subscribe` has handed back its stop.
    let stop: (() => void) | null = null
    let done = false
    const settle = (subagents: readonly ConversationSubagent[]): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      stop?.()
      resolve(subagents)
    }
    const timer = setTimeout(() => settle([]), SUBAGENTS_WAIT_MS)
    stop = client.subscribe('conversation.subagents', { key }, { onPayload: ({ subagents }) => settle(subagents) })
    if (done) stop()
  })
}

/**
 * The agents above an agent of another machine's chat, the chat's own first:
 * empty for one that the machine lists as the chat's own, and null for one
 * that is not there. This window has no record of that chat, and the machine's
 * list of chats leaves sub-agents out, so the machine is asked.
 */
export async function agentsAboveOnRoute(route: string, chatId: string, agentId: string): Promise<string[] | null> {
  const chatAgents = listedAgentsOfChat(route, chatId).map((agent) => agent.agentId)
  if (chatAgents.length === 0) return null
  if (chatAgents.includes(agentId)) return []
  const hold = holdEnvironmentStudio({ route, name: machineNameOfRoute(route) })
  try {
    const client = await hold.client
    return await findAgentsAbove(
      chatAgents,
      (id) => subagentsOnce(client, { workspaceId: chatId, agentId: id }),
      agentId,
    )
  } catch {
    return null
  } finally {
    hold.release()
  }
}
