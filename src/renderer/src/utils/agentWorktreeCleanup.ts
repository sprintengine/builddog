import { activeWorkspaceIdOfWindow, selectActiveWorkspaceId, type WindowViewsState } from '../store/windowChatViews'

// What the agent worktree cleanup is asked to sweep and what its report took
// away: shared with the server, which runs the unattended sweep
// (main/agent-worktree-sweeps.ts). The window runs it only when a person asks,
// from the Worktree manager.
export {
  agentWorktreeCleanupPlan,
  chatsReclaimedBy,
  entriesRemovedBy,
} from '../../../shared/agent-worktree-cleanup-plan'

/** Every window's open chat: a settled chat someone is reading keeps its worktree meanwhile. */
export function openWorkspaceIds(state: WindowViewsState): Array<string | null> {
  return [
    selectActiveWorkspaceId(state),
    ...state.workspaceWindows.map((windowState) => activeWorkspaceIdOfWindow(state, windowState)),
  ]
}
