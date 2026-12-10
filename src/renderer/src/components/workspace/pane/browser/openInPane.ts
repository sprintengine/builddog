import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { showPaneTab } from '../popout/panePopOutHost'
import { paneOpensHandedOff } from '../popout/panePopOutRedirect'

// Open a URL in the workspace pane's browser (browser-pane epic): the active
// browser tab if one is showing, else the first browser tab, else a new one.
// A link click must not mint a tab per click. Returns false when the pane
// could not take it (no such workspace, tab cap reached) so the caller can
// fall back to the system browser.
export function openUrlInPane(workspaceId: string, rawUrl: string, options: { forceNewTab?: boolean } = {}): boolean {
  const url = rewriteUnroutableHost(rawUrl)
  const store = useWorkspaceStore.getState()
  const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
  const browserTabs = pane?.tabs.filter((tab) => tab.kind === 'browser') ?? []
  const target = options.forceNewTab
    ? undefined
    : (browserTabs.find((tab) => tab.id === pane?.activeTabId) ?? browserTabs[0])
  if (target) {
    // A tab out in a window of its own navigates there, and that window comes
    // forward: the person clicked to see the page.
    showPaneTab(workspaceId, target.id, { focus: true })
    // A tab whose guest has not registered yet refuses the navigation; the
    // URL then goes to a fresh tab rather than being dropped.
    void window.api.browserNavigate(target.id, url).then((ok) => {
      if (!ok) useWorkspaceStore.getState().openPaneTab(workspaceId, { kind: 'browser', url })
    })
    return true
  }
  // In a pop-out window the open goes to the owner, which answers with a push
  // rather than an id: taken all the same, and not one for the system browser
  // to open a second time.
  return store.openPaneTab(workspaceId, { kind: 'browser', url }) !== null || paneOpensHandedOff(workspaceId)
}

// Chromium refuses to navigate to 0.0.0.0 (the wildcard bind a server prints
// is not an address a client can use); the same server answers on localhost.
export function rewriteUnroutableHost(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.hostname === '0.0.0.0') {
      parsed.hostname = 'localhost'
      return parsed.toString()
    }
    return url
  } catch {
    return url
  }
}

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(/^[a-z]+:\/\//iu.test(url) ? url : `http://${url}`).host || url
  } catch {
    return url
  }
}

/**
 * Show the page that an agent used: the tab that it drove, found by the
 * page's host while that tab is still open, else a new tab on the page. The
 * pane opens on it, since the person asked to see it.
 */
export function showAgentPage(workspaceId: string, url: string | null): void {
  const store = useWorkspaceStore.getState()
  const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
  const host = hostOf(url)
  const tab = pane?.tabs.find((candidate) => candidate.kind === 'browser' && host && hostOf(candidate.url) === host)
  if (tab) {
    showPaneTab(workspaceId, tab.id, { focus: true })
    // A tab out in a window of its own is shown there, not in the pane.
    if (!tab.poppedOut) store.setPaneOpen(workspaceId, true)
    return
  }
  store.openPaneTab(workspaceId, {
    kind: 'browser',
    ...(url ? { url: rewriteUnroutableHost(/^[a-z]+:\/\//iu.test(url) ? url : `http://${url}`) } : {}),
  })
}
