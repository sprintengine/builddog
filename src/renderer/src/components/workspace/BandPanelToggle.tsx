// The band's button at the window's far right. It hides and shows the right
// side of the chat (pane/chatSide.ts), and is pressed while the side is shown.

import { IconButton, Tooltip } from '../ui'
import { useWorkspaceStore } from '../../store/workspaceStore'
import type { WorkspaceId } from '../../../../shared/workspace'
import { getEffectiveKeybindingLabel, platformKeybindingsFromApiPlatform } from '../../commands/effectiveKeybindings'
import { toggleChatSide, useChatSide } from './pane/chatSide'
import { copy } from '../../../../shared/copy'

export function BandPanelToggle({ activeWorkspaceId }: { activeWorkspaceId: WorkspaceId | null }) {
  const shown = useChatSide(activeWorkspaceId)?.shown ?? false
  const keybindingSettings = useWorkspaceStore((state) => state.appSettings.keybindings)
  if (!activeWorkspaceId) return null
  const words = copy.workspace.bandPanelToggle
  const label = shown ? words.hideSide : words.showSide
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
        pressed={shown}
        onClick={() => toggleChatSide(activeWorkspaceId)}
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
