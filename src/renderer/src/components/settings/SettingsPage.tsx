import React, { type JSX } from 'react'

import { useWorkspaceStore } from '../../store/workspaceStore'
import SettingsPanel from './SettingsPanel'

// The Settings page (owner, 2026-12-03: "the sidebar is the navigation menu
// and the right hand side is the actual display"). Settings was a centred
// modal, then a door (owner, 2026-07-30), then a modal again (2026-09-01), and
// is a page once more: its sections take the sidebar's column, with a row back
// to the chats at the top, and the section fills the main area with no frame
// around it. The rail's Settings glyph, the Settings shortcut and the command
// palette open it.
//
// Store-wired so SettingsPanel stays a plain component: this reads the request
// that opened the page (which section, and whether the caller asked for an
// update check), writes the section back as the person moves between them, so
// the window's history can return to it, and hands back the way out.
//
// The panel is imported here directly, so that the page and the panel are one
// chunk. When the panel was a lazy import of its own, the first open waited on
// two chunks in turn, and React held each one back behind its loading state.

export default function SettingsPage(): JSX.Element {
  const request = useWorkspaceStore((state) => state.settingsOverlay)
  const closeSettingsOverlay = useWorkspaceStore((state) => state.closeSettingsOverlay)
  const setSettingsSection = useWorkspaceStore((state) => state.setSettingsSection)

  return (
    <SettingsPanel
      chrome="door"
      initialTab={request.initialTab}
      onTabChange={setSettingsSection}
      checkForUpdatesRequestId={request.checkForUpdatesRequestId ?? undefined}
      agentsMachineRequest={request.agentsMachineRequest}
      onClose={closeSettingsOverlay}
    />
  )
}
