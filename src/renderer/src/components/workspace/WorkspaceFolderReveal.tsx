import { hostPlatform } from '../../clientCapabilities'
import React from 'react'

import { useTerminalSessions } from '../../hooks/useTerminalSessions'
import { useWorkspaceStore } from '../../store/workspaceStore'
import type { Workspace } from '../../../../shared/workspace'
import type { FolderOpenTargetId } from '../../../../shared/folder-open-targets'
import { PANEL_COMMAND_EVENT } from '../../utils/panelCommands'
import { followedCheckoutOf } from './followedCheckout'
import { availableFolderOpenTargets, folderOpenTargetLabel, resolveFolderOpenPrimary } from './openInEditorTargets'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

// The card that says the workspace folder could not be revealed. It exists
// only after a reveal has failed, which is never at first paint, so the card
// (and the lifecycle glyph and inline-notice shell it draws with) is fetched
// when a failure actually has to be shown.
const CursorErrorPopover = React.lazy(() =>
  import('../ui/CursorErrorPopover').then((m) => ({ default: m.CursorErrorPopover })),
)

/**
 * `workspace.folder.reveal` reveals the followed checkout in the file manager,
 * and `workspace.folder.openInEditor` (`Primary+O`) opens it in the person's
 * editor: the one they last opened a folder in while it is still installed,
 * else the first installed one. The title bar used to carry an "Open in"
 * control for both; it went (owner ruling 2026-11-02) and the shortcuts
 * stayed, so they route here rather than calling the IPC from the command,
 * keeping the folder they open the one the panel's Branch row names. A host
 * of no chrome of its own, mounted for as long as the window is: the shortcuts
 * have no control to outlive.
 */
export function WorkspaceFolderReveal({
  activeWorkspace,
  activeWorkspaceId,
}: {
  activeWorkspace: Workspace | null
  activeWorkspaceId: string | null
}): React.JSX.Element | null {
  const terminalSessions = useTerminalSessions()
  const focusedAgentId = useWorkspaceStore((state) =>
    activeWorkspaceId ? state.focusedAgentByWorkspaceId[activeWorkspaceId] : undefined,
  )
  // The followed agent's checkout, else the mounted worktree, else the project
  // root (`followedCheckoutOf`).
  const openPath = activeWorkspace
    ? (followedCheckoutOf(activeWorkspace, focusedAgentId, terminalSessions)?.probePath ?? '')
    : ''
  const [failure, setFailure] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!activeWorkspaceId) return
    const platform = hostPlatform()
    const reveal = async (inEditor: boolean) => {
      // No resolved checkout means there is nothing to open.
      if (!openPath) return
      let label = folderOpenTargetLabel('finder', platform)
      try {
        let target: FolderOpenTargetId = 'finder'
        if (inEditor) {
          const editors = availableFolderOpenTargets(await window.api.listFolderOpenTargets()).filter(
            (id) => id !== 'finder',
          )
          const editor = resolveFolderOpenPrimary(
            editors,
            useWorkspaceStore.getState().appSettings.lastFolderOpenTarget,
          )
          if (!editor) {
            setFailure(copy.workspace.workspaceFolderReveal.noEditorIsInstalled)
            return
          }
          target = editor
          label = folderOpenTargetLabel(editor, platform)
        }
        const result = await window.api.openFolderInTarget({ target, path: openPath })
        if (!result.ok) setFailure(copy.workspace.workspaceFolderReveal.couldNotOpen(label, result.message))
      } catch (error) {
        // The channel itself failed, which is not one of the typed outcomes;
        // it still has to reach the person who pressed the keys.
        setFailure(copy.workspace.workspaceFolderReveal.couldNotOpen(label, errorMessage(error)))
      }
    }
    const onPanelCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; workspaceId?: string }>).detail
      if (detail?.id !== 'workspace.folder.reveal' && detail?.id !== 'workspace.folder.openInEditor') return
      if (detail.workspaceId && detail.workspaceId !== activeWorkspaceId) return
      void reveal(detail.id === 'workspace.folder.openInEditor')
    }
    window.addEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
    return () => window.removeEventListener(PANEL_COMMAND_EVENT, onPanelCommand)
  }, [openPath, activeWorkspaceId])

  if (!failure) return null
  // A shortcut has no control to anchor to, so the card sits under the window
  // band's centre.
  const anchor = { x: window.innerWidth / 2, y: 36 }
  return (
    <React.Suspense fallback={null}>
      <CursorErrorPopover key={failure} message={failure} anchor={anchor} onDismiss={() => setFailure(null)} />
    </React.Suspense>
  )
}
