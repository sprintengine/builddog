// The workspace store selector WorkspaceManager renders from, and the
// equality check that keeps it from re-rendering on fields it never reads.

import { isSubagentRecord } from '../../../../../shared/agent-state'
import type { Workspace } from '../../../../../shared/workspace'
import { workspaceLastUserMessageAt } from '../../../utils/workspaceRecency'

export type WorkspaceManagerWorkspaceCacheEntry = {
  source: Workspace
  value: Workspace
}

export const workspaceManagerWorkspaceCache = new Map<string, WorkspaceManagerWorkspaceCacheEntry>()

export function workspaceManagerWorkspaceFieldsEqual(left: Workspace, right: Workspace): boolean {
  return (
    left.id === right.id &&
    left.name === right.name &&
    left.mode === right.mode &&
    left.folderPath === right.folderPath &&
    left.folderMissing === right.folderMissing &&
    // The parked worktree branch, and where the manager opens this chat's
    // new terminals (`hostId`).
    left.hostId === right.hostId &&
    left.worktree === right.worktree &&
    left.templateId === right.templateId &&
    // A chat's layout, pane, open files and module state are its view's
    // (`windowChatViews.ts`), not the record's: what reads them selects the
    // view (the sidebar's mesh panes, `selectMeshPanesByWorkspaceId`).
    left.worktreeState === right.worktreeState &&
    left.highlight === right.highlight &&
    left.createdAt === right.createdAt &&
    // The sidebar's ordering key: without it a chat kept its old place until
    // some unrelated field moved the projection along. The key, not the raw
    // keystroke clock: `lastTerminalActivityAt` advances on terminal input,
    // and it only orders the rows that have never been messaged, for which it
    // is the fallback. A spoken-in chat's keystrokes no longer re-render the
    // manager and the whole sidebar.
    workspaceLastUserMessageAt(left) === workspaceLastUserMessageAt(right) &&
    left.lastUserMessageAt === right.lastUserMessageAt &&
    left.lastTurnEndedAt === right.lastTurnEndedAt &&
    // Rest (settled-chats, 2026-09-07): a Settle or Un-settle changes only
    // these, and the sidebar renders from this projection — without them the
    // row stayed where it was until something unrelated moved.
    left.settledAt === right.settledAt &&
    left.settledOverride === right.settledOverride &&
    // The row menu's Auto-settle choice draws its check from this.
    left.autoSettleEnabled === right.autoSettleEnabled &&
    // And its Auto compact choice.
    left.autoCompactEnabled === right.autoCompactEnabled &&
    // Sleep: Snooze and Wake write only this, and the sidebar files the row
    // under the Snoozed shelf from it. Without it a snoozed chat stayed in
    // the active list until something unrelated moved the projection.
    left.snoozedUntil === right.snoozedUntil
  )
}

/**
 * The agent ids of every sub-agent, for a chat's status in the sidebar, which
 * leaves a sub-agent's failure out. Read off the store and not the manager's
 * projection, which keeps a workspace's old object when only its agents moved.
 */
export function selectSubagentIds(workspaces: Workspace[]): string[] {
  const ids: string[] = []
  for (const workspace of workspaces) {
    for (const [agentId, agent] of Object.entries(workspace.agents ?? {})) {
      if (isSubagentRecord(agent)) ids.push(agentId)
    }
  }
  return ids
}

export function selectWorkspaceManagerWorkspaces(workspaces: Workspace[]): Workspace[] {
  const liveIds = new Set<string>()
  const selected = workspaces.map((workspace) => {
    liveIds.add(workspace.id)
    const cached = workspaceManagerWorkspaceCache.get(workspace.id)
    if (cached && workspaceManagerWorkspaceFieldsEqual(cached.source, workspace)) {
      return cached.value
    }
    workspaceManagerWorkspaceCache.set(workspace.id, { source: workspace, value: workspace })
    return workspace
  })

  for (const workspaceId of workspaceManagerWorkspaceCache.keys()) {
    if (!liveIds.has(workspaceId)) workspaceManagerWorkspaceCache.delete(workspaceId)
  }

  return selected
}
