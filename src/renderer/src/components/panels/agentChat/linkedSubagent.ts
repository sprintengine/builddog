import { useContext } from 'react'

import type { ChatLink } from '../../../../../shared/deep-link'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { ArtifactOwnerContext } from './artifacts/openArtifact'
import { useConversationTransport } from './conversationTransport'
import { useRemoteChat } from './remoteChatRegistry'
import { useOpenSubagent } from './subagentViewStack'

/**
 * The subagent that a chat link names, where the link stands in the chat the
 * subagent belongs to: a project's agent links its threads so. It is opened as
 * its row opens it, with the chat left where it is. Null for a link to any
 * other chat, which goes to that chat.
 */
export function useLinkedSubagent(link: ChatLink): { name: string; open: () => void } | null {
  const owner = useContext(ArtifactOwnerContext)
  const environmentId = useConversationTransport().environment.id
  const open = useOpenSubagent()
  const { agentId } = link
  const here =
    owner !== null &&
    agentId !== null &&
    agentId !== owner.rootAgentId &&
    link.chatId === owner.chat.chatId &&
    (link.environmentId === null || link.environmentId === environmentId)
  const recorded = useWorkspaceStore((state) => {
    const agent = here ? state.workspaces.find((entry) => entry.id === owner.workspaceId)?.agents[agentId] : undefined
    return agent?.subagentOf ? agent.name : null
  })
  const remote = useRemoteChat(here ? owner.workspaceId : '', here ? agentId : null)
  const name = recorded ?? remote?.subagents.find((row) => row.agentId === agentId)?.title ?? null
  if (!here || name === null || !open) return null
  return { name, open: () => open({ kind: 'chat', agentId, label: name }) }
}
