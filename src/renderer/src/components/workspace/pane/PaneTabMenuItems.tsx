import React from 'react'

import type { WorkspacePaneTab } from '../../../../../shared/workspace'
import { MenuDivider, MenuItem } from '../../ui'
import { bringBackPaneTab, canPopOutPane, popOutPaneTabs, showPanePopOut } from './popout/panePopOutHost'
import { paneKindPopsOut } from './paneKinds'
import { copy } from '../../../../../shared/copy'

/**
 * What a tool tab's menu offers about its window: out into a window of its
 * own, or, out already, that window and the way back.
 */
export function PaneTabWindowMenuItems({
  workspaceId,
  tab,
  onDone,
}: {
  workspaceId: string
  tab: WorkspacePaneTab
  onDone: () => void
}) {
  // A window of its own is a desktop thing: the web client has no second
  // window to give a tab.
  if (!canPopOutPane() || !paneKindPopsOut(tab.kind)) return null
  return (
    <>
      <MenuDivider />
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
