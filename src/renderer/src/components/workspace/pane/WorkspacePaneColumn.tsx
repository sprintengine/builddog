import React, { useEffect } from 'react'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspaceId } from '../../../../../shared/workspace'
import WorkspacePane from './WorkspacePane'
import { openUrlInPane, rewriteUnroutableHost } from './browser/openInPane'
import { agentBrowserTracker, shouldFloatAgentOpen } from './browser/agentBrowserFloat'
import { useAgentBrowserAutoFloat } from './browser/useAgentBrowserAutoFloat'
import { hiddenBrowserLayerStyle } from './WorkspacePaneBody'
import { useRecordingWorkspaceIds } from './browser/recordingTabs'
import { revealPoppedOutTab, usePanePopOutHost } from './popout/panePopOutHost'
import { closePaneTabAndItsTerminal } from './paneTerminals'
import { isPaneTabOnScreen } from './paneSlots'

// The host of every retained workspace's pane: the bodies of its tool tabs,
// each drawn over its tab's slot in the chat's layout (paneSlots.ts). It is a
// see-through layer over the whole window that takes no pointer itself. One
// workspace's pane is on screen, the active one's, and the others stay mounted
// and parked, the same retention the workspace layers use, so a terminal or a
// browser page survives a workspace switch.

type WorkspacePaneColumnProps = {
  activeWorkspaceId: WorkspaceId | null
  // The workspaces whose layers are mounted right now (WorkspaceManager's
  // retention set); a pane mounts for each that has tabs, plus the active one.
  renderedWorkspaceIds: readonly WorkspaceId[]
  // Every workspace this window holds, retained or not: a pane popped out of
  // this window lives only as long as its workspace stays here. Null while
  // this window's own record is missing from the registry, when that is not
  // known.
  windowWorkspaceIds: ReadonlySet<WorkspaceId> | null
  // The New chat door, or a page such as Settings, is over the chats: neither
  // shows the active chat, so no pane is on screen. Every pane stays mounted,
  // so closing the door or the page shows the active one as it was.
  suppressed?: boolean
}

/**
 * An agent's `browser.open` with the pane closed: its page comes up as the
 * floating player rather than opening the pane. Nothing is activated or opened
 * on the way, so the pane never opens under the player.
 *
 * The player is the person's once it is up. A page the person floated
 * themselves stays where it is — the agent's page opens behind it, in the
 * pane's strip — and a player the person closed stays closed while that agent
 * keeps working (agentBrowserFloat.AGENT_SESSION_QUIET_MS), whichever way the
 * agent names its page.
 */
function floatAgentOpen(
  workspaceId: WorkspaceId,
  request: { url: string | null; tabId: string | null; floatingTabId: string | null },
): void {
  const store = useWorkspaceStore.getState()
  const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
  if (request.floatingTabId) {
    if (!request.tabId && request.url)
      store.openPaneTab(workspaceId, { kind: 'browser', url: rewriteUnroutableHost(request.url), activate: false })
    return
  }
  let target: string | null
  if (request.tabId) {
    target = pane?.tabs.some((tab) => tab.id === request.tabId) ? request.tabId : null
  } else if (request.url) {
    // A new tab of its own: nobody has closed it yet.
    target = store.openPaneTab(workspaceId, {
      kind: 'browser',
      url: rewriteUnroutableHost(request.url),
      activate: false,
    })
  } else {
    target =
      activeBrowserTabId(workspaceId) ??
      pane?.tabs.find((tab) => tab.kind === 'browser' && !tab.poppedOut)?.id ??
      store.openPaneTab(workspaceId, { kind: 'browser', activate: false })
  }
  if (!target || agentBrowserTracker.isSuppressed(target, Date.now())) return
  store.setPaneTabFloating(workspaceId, target, true)
}

/** The pane's front tab when it is a browser, else null. */
function activeBrowserTabId(workspaceId: WorkspaceId): string | null {
  const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState
  const active = pane?.tabs.find((tab) => tab.id === pane.activeTabId)
  return active?.kind === 'browser' ? active.id : null
}

export function WorkspacePaneColumn({
  activeWorkspaceId,
  renderedWorkspaceIds,
  windowWorkspaceIds,
  suppressed = false,
}: WorkspacePaneColumnProps) {
  // The owner side of every pane, or tab, this window pops out: one per window,
  // so it rides the column rather than each workspace's pane.
  usePanePopOutHost(windowWorkspaceIds)
  // An agent taking a page that is not on screen brings the page up as the
  // floating player.
  useAgentBrowserAutoFloat(activeWorkspaceId, suppressed)
  // Ids with something to keep alive: a workspace with no tabs has nothing to
  // retain and mounts only while it is the active one.
  const mountedIds = useWorkspaceStore((s) =>
    renderedWorkspaceIds
      .filter((id) => id === activeWorkspaceId || (chatViewOfWorkspace(s, id)?.paneState?.tabs.length ?? 0) > 0)
      .join('\n'),
  )
  const ids = mountedIds ? mountedIds.split('\n') : []
  const recordingWorkspaceIds = useRecordingWorkspaceIds()

  // browser.open from an agent: the window SHOWING that workspace answers —
  // opens the tab, shows the pane — so the person sees what the agent is
  // about to do. A window that merely retains the workspace off screen stays
  // out of it, so no orphan tabs appear in a second window; with no window
  // showing it, the tool reports that honestly.
  //
  // With no browser on screen the page comes up as the floating player instead
  // (Settings → Agents, on by default), so the layout does not change under the
  // person. With a browser on screen, the page opens in a tab there.
  useEffect(
    () =>
      window.api.onBrowserOpenRequest(({ workspaceId, url, tabId }) => {
        if (workspaceId !== activeWorkspaceId) return
        const store = useWorkspaceStore.getState()
        const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
        // A floating tab is already in view. Re-opening the pane on top of it
        // would put the same page on screen twice and take back the width the
        // person floated it to reclaim.
        const floatingTabId = pane?.tabs.find((tab) => tab.floating)?.id ?? null
        if (tabId && tabId === floatingTabId) return
        // Out in a window of its own: that window brings it forward, and the
        // pane stays as it is rather than opening on a placeholder.
        if (tabId && revealPoppedOutTab(workspaceId, tabId)) return
        const browserOnScreen = pane?.tabs.some(
          (tab) => tab.kind === 'browser' && isPaneTabOnScreen(workspaceId, tab.id),
        )
        if (shouldFloatAgentOpen(browserOnScreen ?? false, store.appSettings.browserAutoFloatAgentPreview)) {
          floatAgentOpen(workspaceId, { url, tabId, floatingTabId })
          return
        }
        if (tabId) {
          // The agent navigated an existing tab: bring it to the front.
          if (pane?.tabs.some((tab) => tab.id === tabId)) store.setActivePaneTab(workspaceId, tabId)
        } else if (url) {
          if (!openUrlInPane(workspaceId, url, { forceNewTab: true })) return
        } else {
          // The menu may be up over the browser tab: the agent's page comes
          // forward, as `openPaneTab` brings a new one.
          const browser = pane?.tabs.find((tab) => tab.kind === 'browser')
          if (browser) store.setActivePaneTab(workspaceId, browser.id)
          else store.openPaneTab(workspaceId, { kind: 'browser' })
        }
      }),
    [activeWorkspaceId],
  )

  // A tab closed from the Processes list, or closed for going unused: closed
  // as its own close button closes it, by whichever window's pane holds it.
  useEffect(
    () =>
      window.api.onBrowserCloseRequest?.(({ workspaceId, tabId }) => {
        const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState
        const tab = pane?.tabs.find((candidate) => candidate.id === tabId)
        if (tab) closePaneTabAndItsTerminal(workspaceId, tab)
      }),
    [],
  )

  // tour.create from an agent: dock the Diff tab with the tour offered on it,
  // WITHOUT bringing it forward — an agent finishing its tour must
  // not move the owner's view. The tab's "tour ready" mark and the one
  // attention event main raises are the whole announcement; the answer tells
  // the tool the tab is there (`revealed: true`). Only the window SHOWING the
  // workspace answers, the same rule as the browser's.
  useEffect(
    () =>
      window.api.onTourRevealRequest(({ requestId, workspaceId, tourId }) => {
        if (workspaceId !== activeWorkspaceId) return
        const store = useWorkspaceStore.getState()
        const pane = chatViewOfWorkspace(store, workspaceId)?.paneState
        const existing = pane?.tabs.find((tab) => tab.kind === 'diff')
        const opened = store.openPaneTab(workspaceId, {
          kind: 'diff',
          diff: { ...(existing?.diff ?? { focusPath: null, focusKind: null }), tourOffer: tourId },
          activate: false,
        })
        if (opened === null) return
        window.api.tourAcknowledgeReveal(requestId)
      }),
    [activeWorkspaceId],
  )

  return (
    <div
      aria-hidden={ids.length === 0 || undefined}
      // Over the whole window, under menus and dialogs, and through to what is
      // beneath it everywhere but the layers themselves.
      className="pointer-events-none fixed inset-0 z-[var(--z-sticky)]"
    >
      {ids.map((workspaceId) => {
        // The door hides the active pane the way a workspace switch hides any
        // other: parked offscreen, its panels told they are out of sight.
        const active = workspaceId === activeWorkspaceId && !suppressed
        return (
          <div
            key={workspaceId}
            // Inactive panes park offscreen rather than `invisible`: a browser
            // guest under visibility:hidden blanks for good on macOS
            // (WorkspacePaneBody.OFFSCREEN_LAYER_STYLE). One with a tab being
            // recorded waits behind the front pane instead, so the tab keeps
            // painting (WorkspacePaneBody.hiddenBrowserLayerStyle).
            className="absolute inset-0"
            style={active ? undefined : hiddenBrowserLayerStyle(recordingWorkspaceIds.has(workspaceId))}
            aria-hidden={!active}
            // Agents still drive this pane's browser tabs: their input goes to
            // each guest over CDP, which `inert` does not touch (verified; see
            // WorkspacePaneBody's browser layers).
            inert={!active}
          >
            <WorkspacePane workspaceId={workspaceId} active={active} />
          </div>
        )
      })}
    </div>
  )
}
