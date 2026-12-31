import type { WorkspaceId } from '../../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { mayComeForward } from '../chatSide'
import { paneTabNodeId } from '../paneDock'
import { revealPoppedOutTab } from '../popout/panePopOutHost'
import { dockTabInSide } from '../usePaneTabDocking'
import { rewriteUnroutableHost } from './openInPane'

// A page that an agent opens is a browser tab in the right side of its chat.
// With the side open it comes forward once, as it is opened. What the agent
// does with it after that never takes the person off the tab that they chose.
// With the side closed the page waits in its tab, behind what was in front,
// and its layer is drawn out of view meanwhile (WorkspacePaneBody), so the
// agent can use it all the same.

/** The tabs that came forward for their agent, or waited where they were, the once that they may. */
const shown = new Set<string>()

/** Answers an agent's `browser.open`: a new page at `url`, or the tab that it goes on in. */
export function showAgentPage(
  workspaceId: WorkspaceId,
  { url, tabId }: { url: string | null; tabId: string | null },
): void {
  const store = useWorkspaceStore.getState()
  if (tabId) {
    // One that is out in a window of its own comes forward there.
    if (revealPoppedOutTab(workspaceId, tabId) || shown.has(tabId)) return
    const tabs = chatViewOfWorkspace(store, workspaceId)?.paneState?.tabs
    if (!tabs?.some((tab) => tab.id === tabId)) return
    shown.add(tabId)
    if (mayComeForward(workspaceId, paneTabNodeId(tabId))) store.setActivePaneTab(workspaceId, tabId)
    return
  }
  const opened = store.openPaneTab(workspaceId, {
    kind: 'browser',
    ...(url ? { url: rewriteUnroutableHost(url) } : {}),
    activate: false,
  })
  if (!opened) return
  dockTabInSide(opened)
  shown.add(opened)
  if (mayComeForward(workspaceId, null)) store.setActivePaneTab(workspaceId, opened)
}
