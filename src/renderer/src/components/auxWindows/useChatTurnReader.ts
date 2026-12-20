import { useMemo } from 'react'

import { conversationWorkingRoot, isSubagentRecord } from '../../../../shared/agent-state'
import type { ConversationDiffResult, ConversationTurnDiffResult } from '../../../../shared/conversation-runtime'
import { copy } from '../../../../shared/copy'
import type { Workspace } from '../../../../shared/workspace'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { conversationTransportOfKey } from '../panels/agentChat/environmentChat'
import type { TurnCheckpointReader } from './turnScopes'

/** A chat as its checkpoints are keyed: the agent, and the folder that it works in. */
export type TurnChat = { agentId: string; workspaceRoot: string }

/**
 * The turns of a chat, for a diff of `repoRoot`, read through the chat's own
 * transport as its changes card reads them.
 *
 * A turn's changes card names its chat (`named`), and that chat is read as it
 * is. A plain Diff tab names none, so the diff looks for the workspace's chat
 * itself (`turnChatOf`). That chat is offered only when its folder and the
 * diff's folder have the same git top level. The diff's folder is the
 * workspace's own for a Diff tab opened from the pane's menu, which may be a
 * subfolder. The chat's turns would otherwise name files that are not there. Until that is known, its reads wait, and a
 * chat in another repository answers that it has no turns.
 */
export function useChatTurnReader(
  workspaceId: string,
  repoRoot: string,
  named: TurnChat | null,
): TurnCheckpointReader | null {
  const told = named ? JSON.stringify([named.workspaceRoot, named.agentId, true]) : null
  // A string, so the store's every change does not build a new reader.
  const found = useWorkspaceStore((s) => {
    if (told) return null
    const workspace = s.workspaces.find((each) => each.id === workspaceId)
    const chat = workspace ? turnChatOf(workspace) : null
    return chat ? JSON.stringify([chat.workspaceRoot, chat.agentId, false]) : null
  })
  const chat = told ?? found
  return useMemo(() => {
    if (!chat) return null
    const [workspaceRoot, agentId, isNamed] = JSON.parse(chat) as [string, string, boolean]
    const key = { workspaceRoot, workspaceId, agentId }
    const transport = conversationTransportOfKey(key)
    const { files } = transport.services
    const inRepository = isNamed
      ? Promise.resolve(true)
      : Promise.all([files.repoRoot(workspaceRoot), files.repoRoot(repoRoot)])
          .then(([chatTop, diffTop]) => chatTop !== null && chatTop === diffTop)
          .catch(() => false)
    const refused = { ok: false as const, message: copy.auxWindows.turnScopes.chatIsInAnotherRepository }
    return {
      conversation: async (path): Promise<ConversationDiffResult> =>
        (await inRepository) ? transport.conversationDiff({ key, ...(path === undefined ? {} : { path }) }) : refused,
      turn: async (turnSeq, path): Promise<ConversationTurnDiffResult> =>
        (await inRepository) ? transport.turnDiff({ key, turnSeq, ...(path === undefined ? {} : { path }) }) : refused,
    }
  }, [chat, workspaceId, repoRoot])
}

/**
 * The workspace's chat, for a diff that names none: its one conversation that
 * is not a sub-agent, or with several, the one that last worked there. None
 * when that is not known.
 */
export function turnChatOf(workspace: Pick<Workspace, 'agents' | 'folderPath' | 'lastActiveAgentId'>): TurnChat | null {
  const chats = Object.entries(workspace.agents)
    .filter(([, agent]) => agent.conversation && !isSubagentRecord(agent))
    .map(([agentId]) => agentId)
  const last = workspace.lastActiveAgentId
  const agentId = chats.length === 1 ? chats[0]! : last && chats.includes(last) ? last : null
  if (!agentId) return null
  const workspaceRoot = conversationWorkingRoot(workspace.agents[agentId], workspace.folderPath)
  return workspaceRoot ? { agentId, workspaceRoot } : null
}
