import { useEffect, useRef } from 'react'

import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import type { WorkspaceId } from '../../../../../../shared/workspace'
import { agentBrowserTracker, shouldFloatForAgent } from './agentBrowserFloat'
import { isPaneTabOnScreen } from '../paneSlots'

// The window's ear on every browser tab main drives: the floating player comes
// up when an agent takes a page that is not on screen. Mounted once per
// window, in the pane column.

/** Float `tabId` for its agent, when the rules and the person's setting allow it. */
function floatForAgent(workspaceId: WorkspaceId, tabId: string, now: number): void {
  const store = useWorkspaceStore.getState()
  if (!store.appSettings.browserAutoFloatAgentPreview) return
  if (agentBrowserTracker.isSuppressed(tabId, now)) return
  const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
  if (!shouldFloatForAgent(pane, tabId, (id) => isPaneTabOnScreen(workspaceId, id))) return
  store.setPaneTabFloating(workspaceId, tabId, true)
}

/**
 * @param activeWorkspaceId the workspace this window shows; only its tabs float.
 * @param suppressed the New chat door is up, and no workspace's page belongs over it.
 */
export function useAgentBrowserAutoFloat(activeWorkspaceId: WorkspaceId | null, suppressed: boolean): void {
  // Read through refs: the subscriptions below must not drop and re-take main's
  // stream on a workspace switch, or a report arriving in between is lost and
  // the tracker's history with it.
  const target = useRef({ activeWorkspaceId, suppressed })
  target.current = { activeWorkspaceId, suppressed }

  useEffect(
    () =>
      window.api.onBrowserState((state) => {
        const now = Date.now()
        const tookOver = agentBrowserTracker.observe(state.tabId, state.controller, now)
        const { activeWorkspaceId: workspaceId, suppressed: doorUp } = target.current
        if (!tookOver || doorUp || !workspaceId) return
        floatForAgent(workspaceId, state.tabId, now)
      }),
    [],
  )
}
