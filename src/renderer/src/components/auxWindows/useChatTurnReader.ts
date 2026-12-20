import { useMemo } from 'react'

import { conversationWorkingRoot, isSubagentRecord } from '../../../../shared/agent-state'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { resolveWorkspaceWorktree } from '../../utils/workspaceWorktree'
import { conversationTransportOfKey } from '../panels/agentChat/environmentChat'
import type { Workspace } from '../../../../shared/workspace'
import type { TurnCheckpointReader } from './turnScopes'

/**
 * The turns of the chat whose pane shows this diff, read through the chat's
 * own transport as its changes card reads them. The chat is the workspace's
 * one conversation that is not a sub-agent. With several, it is the one that
 * last worked there, and with none of them that, there is no reader. There is
 * none either when the pane's chat is not one that the app runs (a terminal
 * agent has no checkpoints), or when the diff is of another repository than
 * the chat's own checkout, whose turns would name files that are not there.
 */
export function useChatTurnReader(workspaceId: string, repoRoot: string): TurnCheckpointReader | null {
  // A string, so the store's every change does not build a new reader.
  const chat = useWorkspaceStore((s) => {
    const workspace = s.workspaces.find((each) => each.id === workspaceId)
    const found = workspace ? turnChatOf(workspace, repoRoot) : null
    return found ? JSON.stringify([found.root, found.agentId]) : null
  })
  return useMemo(() => {
    if (!chat) return null
    const [workspaceRoot, agentId] = JSON.parse(chat) as [string, string]
    const key = { workspaceRoot, workspaceId, agentId }
    const transport = conversationTransportOfKey(key)
    return {
      conversation: (path) => transport.conversationDiff({ key, ...(path === undefined ? {} : { path }) }),
      turn: (turnSeq, path) => transport.turnDiff({ key, turnSeq, ...(path === undefined ? {} : { path }) }),
    }
  }, [chat, workspaceId])
}

/** The chat whose turns a diff of `repoRoot` in this workspace offers, and the folder that it works in. */
export function turnChatOf(
  workspace: Pick<Workspace, 'agents' | 'folderPath' | 'worktree' | 'lastActiveAgentId'>,
  repoRoot: string,
): { root: string; agentId: string } | null {
  const chats = Object.entries(workspace.agents)
    .filter(([, agent]) => agent.conversation && !isSubagentRecord(agent))
    .map(([agentId]) => agentId)
  const last = workspace.lastActiveAgentId
  const agentId = chats.length === 1 ? chats[0]! : last && chats.includes(last) ? last : null
  if (!agentId) return null
  const checkout = resolveWorkspaceWorktree(workspace)?.gitRoot ?? workspace.folderPath
  const root = conversationWorkingRoot(workspace.agents[agentId], workspace.folderPath)
  return root && checkout === repoRoot ? { root, agentId } : null
}
