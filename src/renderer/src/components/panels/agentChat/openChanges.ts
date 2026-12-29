import { conversationWorkingRoot } from '../../../../../shared/agent-state'
import { selectModuleEnabled } from '../../../modules'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { openDiffTab } from '../../workspace/pane/popout/panePopOutHost'
import { useChatChanges, type ChatChangesActivity } from './chatActivityStore'
import { openPairedChanges, usePairedChanges } from './pairedChanges'
import { usePaneReach } from './paneChat'

/**
 * Opens what a chat changed, on whichever machine it runs. `open` is null where
 * its changes cannot be opened. `ownRoot` is the folder that a sub-agent works
 * in where that is not its chat's: a worktree of its own, or another repository
 * of its project.
 */
export function useOpenChanges(
  workspaceId: string,
  agentId: string | null,
  /** It is about an agent that the chat's own CLI spawned. No part of the chat's changes is known to be its. */
  onLane = false,
): { open: (() => void) | null; activity: ChatChangesActivity | null; ownRoot: string | null } {
  const activity = useChatChanges(workspaceId, onLane ? null : agentId)
  const workspace = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === workspaceId) ?? null)
  const gitEnabled = useWorkspaceStore((state) => selectModuleEnabled(state.appSettings.modules, 'git'))
  const openPaneTab = useWorkspaceStore((state) => state.openPaneTab)
  // What opens beside the chat is read off its address (`paneReachOf`). Another
  // machine's chat's changes come from that machine, where it reads them for
  // this window (`conversation-changes`), over the chat's route; an older one
  // keeps the row as its count.
  const reach = usePaneReach(workspaceId, agentId)
  const paired = usePairedChanges(workspaceId, agentId)

  const folder = workspace?.folderPath ?? null
  const root = conversationWorkingRoot(agentId ? workspace?.agents?.[agentId] : null, folder)
  const ownRoot = root !== folder ? root : null

  const open = () => {
    activity?.markSeen()
    if (gitEnabled && agentId && openPairedChanges(workspaceId, agentId)) return
    // Said for the chat's own folder too: there is one Diff tab, and it may be on a sub-agent's.
    if (gitEnabled)
      openDiffTab(
        workspaceId,
        workspace ? { diff: { ...(ownRoot ? { repoRoot: ownRoot } : {}), focusPath: null, focusKind: null } } : {},
      )
    else openPaneTab(workspaceId, { kind: 'files' })
  }
  return { open: reach.files || (paired !== null && gitEnabled) ? open : null, activity, ownRoot }
}
