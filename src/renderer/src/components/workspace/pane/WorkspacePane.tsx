import React, { useEffect, useState } from 'react'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import type { WorkspacePaneTab } from '../../../../../shared/workspace'
import { WORKSPACE_PANE_DATA_ATTRIBUTE } from './paneFocus'
import { diffShowsInWindow, popOutPaneTabs } from './popout/panePopOutHost'
import { WorkspacePaneBody } from './WorkspacePaneBody'
import { setPaneDiffCount } from './paneDiffCount'
import { isPaneTabOnScreen } from './paneSlots'
import { copy } from '../../../../../shared/copy'
import { FOCUS_AREA_ATTRIBUTE } from '../focusAreas'

// One workspace's pane: the bodies of its tool tabs (Files, Git, a browser, a
// terminal, a diff), each drawn over its tab's slot in the chat's layout
// (paneSlots.ts). The tabs themselves, their strip, their order and where they
// are docked belong to the layout (WorkspaceLayout, usePaneTabDocking).
//
// Mounted once per retained workspace by WorkspacePaneColumn, so a terminal or
// a browser page survives a workspace switch; `active` says whether this is
// the one on screen.

const NO_TABS: WorkspacePaneTab[] = []

type WorkspacePaneProps = {
  workspaceId: string
  active: boolean
}

export default function WorkspacePane({ workspaceId, active }: WorkspacePaneProps) {
  const paneState = useWorkspaceStore((s) => chatViewOfWorkspace(s, workspaceId)?.paneState)
  const workspaceName = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === workspaceId)?.name ?? '')
  const tabs = paneState?.tabs ?? NO_TABS
  const activeTabId = paneState?.activeTabId ?? null

  // What the agent tools act on when they name no tab: the browser tab the
  // person last brought forward, or none when that is not a browser. A browser
  // tab out in a window of its own is that window's to name; main keeps this
  // pane's "none" from clearing it (browser:note-active).
  const activeBrowserTabId =
    tabs.find((tab) => tab.id === activeTabId && tab.kind === 'browser' && !tab.poppedOut)?.id ?? null
  useEffect(() => {
    void window.api.browserNoteActive(workspaceId, activeBrowserTabId)
  }, [activeBrowserTabId, workspaceId])

  // A Diff tab is shown in a window of its own (diffShowsInWindow). Most ways
  // in open it there directly; this catches the rest, a tab an agent docked in
  // the background and the person then brought forward, by sending the tab on
  // screen to its window. One that failed to go (the toast said why) is left
  // showing here rather than tried again on every render.
  const frontTab = active ? tabs.find((tab) => tab.id === activeTabId) : undefined
  const dockedDiffTabId =
    frontTab && frontTab.kind === 'diff' && !frontTab.poppedOut && diffShowsInWindow() ? frontTab.id : null
  const [diffPopOutTried, setDiffPopOutTried] = useState<string | null>(null)
  useEffect(() => {
    if (!dockedDiffTabId || dockedDiffTabId === diffPopOutTried) return
    if (!isPaneTabOnScreen(workspaceId, dockedDiffTabId)) return
    setDiffPopOutTried(dockedDiffTabId)
    void popOutPaneTabs(workspaceId, [dockedDiffTabId])
  }, [dockedDiffTabId, diffPopOutTried, workspaceId])

  return (
    <section
      aria-label={
        workspaceName
          ? copy.workspace.pane.workspacePane.pane(workspaceName)
          : copy.workspace.pane.workspacePane.workspacePane
      }
      // F6 reaches the tools of the chat in front through this area.
      {...{ [WORKSPACE_PANE_DATA_ATTRIBUTE]: workspaceId, ...(active ? { [FOCUS_AREA_ATTRIBUTE]: 'pane' } : {}) }}
      // The layers are placed in the window's own coordinates, over their
      // slots; the section itself takes no pointer.
      className="pointer-events-none absolute inset-0"
    >
      {tabs.length > 0 ? (
        <WorkspacePaneBody
          workspaceId={workspaceId}
          tabs={tabs}
          visible={active}
          onDiffCountChange={(count) => setPaneDiffCount(workspaceId, count)}
        />
      ) : null}
    </section>
  )
}
