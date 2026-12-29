import { conversationWorkingRoot } from '../../../../../../shared/agent-state'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { selectModuleEnabled } from '../../../../modules'
import { GitBranchGlyph } from '../../../AppIcons'
import { useChatChanges, type ChatChangesActivity } from '../../../panels/agentChat/chatActivityStore'
import { openPairedChanges, usePairedChanges } from '../../../panels/agentChat/pairedChanges'
import { usePaneReach } from '../../../panels/agentChat/paneChat'
import type { ChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { openDiffTab } from '../popout/panePopOutHost'
import { DiffStatPill, FrontTruncatedText, WorktreeGlyph } from '../../../ui'
import { DiffGlyph } from '../paneKinds'
import { PullRequestRow, ServerRow } from './ChatPanelFactRows'
import { PanelGroup, PanelRow } from './PanelRow'
import { useWorkspaceCheckoutFacts } from './useWorkspaceCheckoutFacts'
import { copy } from '../../../../../../shared/copy'

// What a chat's work came to and where it is: its changes, its branch, its pull
// request and the servers it runs. The agent's card draws it, and so does a
// subagent's chat above its transcript (subagentWork.tsx), so the two say the
// same and open the same.

/** The glyph's ink: an agent is editing now, or the changes are new since they were last opened. */
function changesTone(activity: ChatChangesActivity | null): string {
  if (activity?.live) return 'text-[color:var(--agent-trail-ink)]'
  if (activity?.unseen) return 'text-[color:var(--text-strong)]'
  return ''
}

export function ChatWorkRows({
  workspaceId,
  agentId,
  facts,
  onLane = false,
}: {
  workspaceId: string
  agentId: string | null
  facts: ChatPanelFacts | null
  /** It is about an agent that the chat's own CLI spawned, which is a part of that chat. */
  onLane?: boolean
}) {
  // What a chat touched is its own, and no part of it is known to be a lane's.
  const activity = useChatChanges(workspaceId, onLane ? null : agentId)
  const workspace = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === workspaceId) ?? null)
  const moduleOverrides = useWorkspaceStore((state) => state.appSettings.modules)
  const openPaneTab = useWorkspaceStore((state) => state.openPaneTab)
  const checkout = useWorkspaceCheckoutFacts(workspace)

  const gitEnabled = selectModuleEnabled(moduleOverrides, 'git')

  // What opens beside the chat is read off its address (`paneReachOf`). An SSH
  // machine's, a WSL distribution's or a paired desktop's chat has its Files
  // and Git asked of that machine; a WSL chat's terminals are this computer's
  // `wsl.exe`, and a paired desktop's open on it, through its own server.
  // Another machine's chat's
  // changes come from that machine, where it reads them for this window
  // (`conversation-changes`), over the chat's route; an older one keeps the
  // row as its count.
  const reach = usePaneReach(workspaceId, agentId)
  const pairedChanges = usePairedChanges(workspaceId, agentId)
  const changesOpen = reach.files || (pairedChanges !== null && gitEnabled)

  // A sub-agent may work in a worktree of its own, or in another repository of
  // its project. What the pane opens is of the chat's folder, so the folder is
  // named wherever it is another one.
  const folder = workspace?.folderPath ?? null
  const root = conversationWorkingRoot(agentId ? workspace?.agents?.[agentId] : null, folder)
  const ownRoot = root !== folder ? root : null

  const openChanges = () => {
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

  const changes = facts ? facts.changes : checkout.changes
  const shownChanges = changes && (changes.added > 0 || changes.removed > 0) ? changes : null
  const branchName = facts ? (facts.branch?.name ?? null) : checkout.branch
  const worktree = facts?.branch?.worktree ?? false
  const showsChanges = shownChanges !== null || changesOpen

  if (!showsChanges && !branchName && !facts) return null
  return (
    <PanelGroup>
      {showsChanges ? (
        <PanelRow
          glyph={<DiffGlyph className={`icon-sm ${changesTone(activity)}`} />}
          label={copy.workspace.pane.panel.chatPanel.changes}
          meta={
            shownChanges ? (
              <DiffStatPill added={shownChanges.added} removed={shownChanges.removed} ariaLabel={shownChanges.phrase} />
            ) : null
          }
          onClick={changesOpen ? openChanges : null}
          ariaLabel={
            shownChanges
              ? copy.workspace.pane.panel.chatPanel.changes2(shownChanges.phrase)
              : copy.workspace.pane.panel.chatPanel.changes
          }
        />
      ) : null}
      {branchName ? (
        <PanelRow
          glyph={worktree ? <WorktreeGlyph className="icon-sm" /> : <GitBranchGlyph className="icon-sm" />}
          label={copy.workspace.pane.panel.chatPanel.branch}
          meta={<FrontTruncatedText text={branchName} className="min-w-0 font-mono" />}
          onClick={
            // The Git tab is of the chat's folder, and would show another branch than this one.
            !reach.files || !gitEnabled || ownRoot
              ? (facts?.branch?.onOpen ?? null)
              : () => openPaneTab(workspaceId, { kind: 'git' })
          }
          ariaLabel={
            worktree
              ? copy.workspace.pane.panel.chatPanel.branchInAWorktree(branchName)
              : copy.workspace.pane.panel.chatPanel.branch2(branchName)
          }
          dataBranch={branchName}
        />
      ) : null}
      {facts ? <PullRequestRow facts={facts} /> : null}
      {facts?.localServers ? <ServerRow localServers={facts.localServers} /> : null}
    </PanelGroup>
  )
}
