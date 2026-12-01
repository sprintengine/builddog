import type { Workspace, WorkspacePaneState, WorkspaceWindowState } from '../../../../shared/workspace'
import { ownChatView } from '../../../../shared/chat-views.test-helper'
import { windowChatView, type WindowChatView } from '../windowChatViews'

/**
 * What the pane slice mutates, holding one chat of this Studio's: its record,
 * and its view with `paneState` (panes are a view's, `windowChatViews.ts`).
 */
export function paneCarrier(
  workspaceId: string,
  paneState: WorkspacePaneState | undefined,
): { workspaces: Workspace[]; chatViews: WindowChatView[]; workspaceWindows: WorkspaceWindowState[] } {
  const view = windowChatView(ownChatView(workspaceId))
  return {
    workspaces: [{ id: workspaceId } as Workspace],
    chatViews: [paneState === undefined ? view : { ...view, paneState }],
    workspaceWindows: [],
  }
}
