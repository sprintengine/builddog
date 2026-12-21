import React from 'react'

import type { WorkspacePaneTab } from '../../../../../shared/workspace'
import { MenuDivider, MenuItem } from '../../ui'
import { bringBackPaneTab, canPopOutPane, popOutPaneTabs, showPanePopOut } from './popout/panePopOutHost'
import { copy } from '../../../../../shared/copy'

/**
 * What a tool tab's menu offers about its window: out into a window of its
 * own, or, out already, that window and the way back. Shared by the tab's menu
 * in the layout and its row in the agent's summary.
 */
export function PaneTabWindowMenuItems({
  workspaceId,
  tab,
  onDone,
  divider = true,
}: {
  workspaceId: string
  tab: WorkspacePaneTab
  onDone: () => void
  divider?: boolean
}) {
  // A window of its own is a desktop thing: the web client has no second
  // window to give a tab.
  if (!canPopOutPane()) return null
  return (
    <>
      {divider ? <MenuDivider /> : null}
      {tab.poppedOut ? (
        <>
          <MenuItem
            onClick={() => {
              onDone()
              showPanePopOut(tab.poppedOut!)
            }}
          >
            {copy.workspace.pane.workspacePane.showWindow}
          </MenuItem>
          {tab.kind === 'diff' ? null : (
            <MenuItem
              onClick={() => {
                onDone()
                bringBackPaneTab(workspaceId, tab)
              }}
            >
              {copy.workspace.pane.workspacePane.bringBack}
            </MenuItem>
          )}
        </>
      ) : (
        <MenuItem
          onClick={() => {
            onDone()
            void popOutPaneTabs(workspaceId, [tab.id])
          }}
        >
          {copy.workspace.pane.workspacePane.popOut}
        </MenuItem>
      )}
    </>
  )
}
