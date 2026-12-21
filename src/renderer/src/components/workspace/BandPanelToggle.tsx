// The band's panel toggle, at the window's far right. It shows the agent's
// summary as a tab of the chat's layout and brings it forward, or takes that
// tab away (`togglePaneMenu`). It is pressed while the summary is shown.

import { IconButton, Tooltip } from '../ui'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../store/windowChatViews'
import type { WorkspaceId } from '../../../../shared/workspace'
import { getEffectiveKeybindingLabel, platformKeybindingsFromApiPlatform } from '../../commands/effectiveKeybindings'
import { copy } from '../../../../shared/copy'

export function BandPanelToggle({ activeWorkspaceId }: { activeWorkspaceId: WorkspaceId | null }) {
  // Subscribed, so the control follows any path that shows or hides the
  // summary: a click, the chord, its tab's own close, a reveal from elsewhere.
  const paneOpen = useWorkspaceStore((state) => chatViewOfWorkspace(state, activeWorkspaceId)?.paneState?.open ?? false)
  const togglePaneMenu = useWorkspaceStore((state) => state.togglePaneMenu)
  const keybindingSettings = useWorkspaceStore((state) => state.appSettings.keybindings)
  if (!activeWorkspaceId) return null
  const label = paneOpen ? copy.workspace.bandPanelToggle.closePanel : copy.workspace.bandPanelToggle.openPanel
  const shortcut = getEffectiveKeybindingLabel(
    'pane.toggle',
    keybindingSettings,
    platformKeybindingsFromApiPlatform(window.api.platform),
  )
  return (
    <Tooltip content={shortcut ? `${label} (${shortcut})` : label} placement="bottom">
      {/* The kit's icon toggle. `pressed` is the neutral selection fill, and it
          supplies `aria-pressed` as `false` while off, which is what a toggle
          owes a screen reader. `app-no-drag` is the drag-region opt-out this
          control needs in the band. */}
      <IconButton
        pressed={paneOpen}
        onClick={() => togglePaneMenu(activeWorkspaceId)}
        aria-label={label}
        className="app-no-drag"
        data-pane-switch=""
      >
        {/* SidebarChrome's collapse glyph mirrored: the same rect, the same 1.5
            stroke, the divider moved from x=6 to x=10. One idiom, both edges. */}
        <svg viewBox="0 0 16 16" fill="none" className="size-icon-sm" aria-hidden="true">
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10 3V13" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </IconButton>
    </Tooltip>
  )
}
