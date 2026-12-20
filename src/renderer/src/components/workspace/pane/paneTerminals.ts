import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspacePaneTab } from '../../../../../shared/workspace'
import { keepFocusOutOfClosedPane } from './paneFocus'
import { paneTerminalsNow } from '../../panels/agentChat/paneChat'

// A pane terminal tab owns a pty the FlexLayout knows nothing about. Its
// session id follows PlainTerminalPanel's convention, and closing the tab
// kills the pty — the one rule, used by the strip's close affordance, the
// Primary+W handler and workspace teardown alike. The pty is on the machine
// the chat runs on, so a paired desktop's is ended on that desktop.

export function paneTerminalSessionId(terminalId: string): string {
  return `terminal-${terminalId}`
}

export function closePaneTabAndItsTerminal(workspaceId: string, tab: WorkspacePaneTab): void {
  if (tab.kind === 'terminal' && tab.terminalId) {
    void paneTerminalsNow(workspaceId)
      .closeTerminal(paneTerminalSessionId(tab.terminalId))
      .catch(() => {})
  }
  // The last tab takes the pane with it.
  keepFocusOutOfClosedPane(
    () => useWorkspaceStore.getState().closePaneTab(workspaceId, tab.id),
    () => Boolean(chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.open),
  )
}
