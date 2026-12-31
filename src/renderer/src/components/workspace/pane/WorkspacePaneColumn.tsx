import React, { useEffect } from 'react'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspaceId } from '../../../../../shared/workspace'
import WorkspacePane from './WorkspacePane'
import { showAgentPage } from './browser/agentPage'
import { hiddenBrowserLayerStyle } from './WorkspacePaneBody'
import { useRecordingWorkspaceIds } from './browser/recordingTabs'
import { usePanePopOutHost } from './popout/panePopOutHost'
import { closePaneTabAndItsTerminal } from './paneTerminals'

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

export function WorkspacePaneColumn({
  activeWorkspaceId,
  renderedWorkspaceIds,
  windowWorkspaceIds,
  suppressed = false,
}: WorkspacePaneColumnProps) {
  // The owner side of every pane, or tab, this window pops out: one per window,
  // so it rides the column rather than each workspace's pane.
  usePanePopOutHost(windowWorkspaceIds)
  // Ids with something to keep alive: a workspace with no tabs has nothing to
  // retain and mounts only while it is the active one.
  const mountedIds = useWorkspaceStore((s) =>
    renderedWorkspaceIds
      .filter((id) => id === activeWorkspaceId || (chatViewOfWorkspace(s, id)?.paneState?.tabs.length ?? 0) > 0)
      .join('\n'),
  )
  const ids = mountedIds ? mountedIds.split('\n') : []
  const recordingWorkspaceIds = useRecordingWorkspaceIds()

  // browser.open from an agent: the window SHOWING that workspace answers. A
  // window that merely retains the workspace off screen stays out of it, so no
  // orphan tabs appear in a second window; with no window showing it, the tool
  // reports that honestly.
  useEffect(
    () =>
      window.api.onBrowserOpenRequest(({ workspaceId, url, tabId }) => {
        if (workspaceId === activeWorkspaceId) showAgentPage(workspaceId, { url, tabId })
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
