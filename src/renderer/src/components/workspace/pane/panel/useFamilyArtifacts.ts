import { useMemo } from 'react'

import { useArtifactsOfChats, type FollowedChat } from '../../../panels/agentChat/artifacts/chatArtifacts'
import { useArtifactChatView } from '../../../panels/agentChat/artifacts/openArtifact'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import { useRemoteChat } from '../../../panels/agentChat/remoteChatRegistry'
import type { SubagentFamily } from '../../../panels/agentChat/subagentFamilyMember'

/**
 * What an agent and its sub-agents saved, the newest change first. It is read
 * through the chat that is drawn, so it is the same for a chat on any machine.
 * A sub-agent that the chat's own CLI runs saves under the chat itself.
 */
export function useFamilyArtifacts(
  workspaceId: string,
  agentId: string | null,
  family: SubagentFamily,
): readonly ProjectArtifact[] {
  const view = useArtifactChatView(workspaceId, agentId ?? '')
  const remote = useRemoteChat(workspaceId, agentId)
  const subagentTransport = remote?.subagentTransport ?? null
  const ids = family.children
    .flatMap(({ source }) => (source.kind === 'chat' ? source.subagent.id : []))
    .sort()
    .join('\n')
  const transport = view?.transport ?? null
  const workspaceRoot = view?.key.workspaceRoot ?? ''
  const chats = useMemo<FollowedChat[]>(() => {
    if (!transport || !agentId) return []
    const key = (id: string) => ({ workspaceId, agentId: id, workspaceRoot })
    return [
      { transport, key: key(agentId) },
      ...ids
        .split('\n')
        .filter(Boolean)
        .map((id) => ({ transport: subagentTransport ? subagentTransport(id) : transport, key: key(id) })),
    ]
  }, [transport, agentId, ids, subagentTransport, workspaceId, workspaceRoot])
  const saved = useArtifactsOfChats(chats)
  return useMemo(
    () =>
      chats
        .flatMap(({ transport, key }, index) =>
          (saved[index] ?? []).map((artifact) => ({ agentId: key.agentId, thread: null, artifact, transport, key })),
        )
        .sort((a, b) => b.artifact.versions[0]!.at - a.artifact.versions[0]!.at),
    [chats, saved],
  )
}
