// The band's button for the agent's card, at the window's far right. Where the
// chat has room beside its text, it opens and closes the card that floats over
// the chat (pane/panel/ChatCardHost.tsx), and is pressed while that is open.
// Where the chat has none, the card opens from here as a popover. In a
// project's chat, which has no card, it hides and shows the right side
// (pane/projectSide.ts).

import { useCallback, useEffect } from 'react'

import { IconButton, Popover, Tooltip } from '../ui'
import { useWorkspaceStore } from '../../store/workspaceStore'
import type { WorkspaceId } from '../../../../shared/workspace'
import { getEffectiveKeybindingLabel, platformKeybindingsFromApiPlatform } from '../../commands/effectiveKeybindings'
import { ChatPanel } from './pane/panel/ChatPanel'
import { dismissChatCard, toggleChatCard, useChatCard } from './pane/panel/chatCardStore'
import { useProjectSide } from './pane/projectSide'
import { copy } from '../../../../shared/copy'

/** The chat's pill in the band toggles the card too, so a press on it is not a press outside the popover. */
const isChatPill = (target: Element): boolean =>
  target.closest('.flexlayout__tab_button')?.querySelector('[data-tab-pill="chat"]') != null

/** What on the card opens something behind the popover. */
const OPENS_SOMETHING = '[data-panel-row="action"]:not([aria-haspopup]), [data-create-pull-request]'

export function BandPanelToggle({ activeWorkspaceId }: { activeWorkspaceId: WorkspaceId | null }) {
  const card = useChatCard(activeWorkspaceId)
  const side = useProjectSide(activeWorkspaceId)
  const shown = side ? side.shown : card.shown
  const keybindingSettings = useWorkspaceStore((state) => state.appSettings.keybindings)
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open && activeWorkspaceId) dismissChatCard(activeWorkspaceId)
    },
    [activeWorkspaceId],
  )
  // A popover belongs to the view that it was opened in: another chat, or a page over this one, ends it.
  useEffect(() => () => onOpenChange(false), [onOpenChange])
  if (!activeWorkspaceId) return null
  const words = copy.workspace.bandPanelToggle
  const label = side ? (shown ? words.hideSide : words.showSide) : shown ? words.hideCard : words.showCard
  const shortcut = getEffectiveKeybindingLabel(
    'pane.toggle',
    keybindingSettings,
    platformKeybindingsFromApiPlatform(window.api.platform),
  )
  return (
    <Popover
      open={!side && card.shown && !card.fits}
      onOpenChange={onOpenChange}
      ariaLabel={copy.workspace.pane.panel.chatPanel.agentDetails}
      popupRole="dialog"
      placement="bottom-end"
      surfaceClassName="flex flex-col"
      isOwnControl={isChatPill}
      onOpenAutoFocus={focusCard}
      renderTrigger={({ ref, triggerProps }) => (
        <Tooltip content={shortcut ? `${label} (${shortcut})` : label} placement="bottom">
          {/* The kit's icon toggle. `pressed` is the neutral selection fill, and it
              supplies `aria-pressed` as `false` while off, which is what a toggle
              owes a screen reader. `app-no-drag` is the drag-region opt-out this
              control needs in the band. */}
          <IconButton
            ref={ref}
            pressed={shown}
            onClick={() => toggleChatCard(activeWorkspaceId)}
            aria-label={label}
            className="app-no-drag"
            data-pane-switch=""
            {...(side || card.fits ? {} : triggerProps)}
          >
            {/* SidebarChrome's collapse glyph mirrored: the same rect, the same 1.5
                stroke, the divider moved from x=6 to x=10. One idiom, both edges. */}
            <svg viewBox="0 0 16 16" fill="none" className="size-icon-sm" aria-hidden="true">
              <rect x="2.5" y="3" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
              <path d="M10 3V13" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </IconButton>
        </Tooltip>
      )}
    >
      {/* A row that opens something ends the popover, as a menu's does: what it
          opened is behind it. The servers' row opens a menu of its own. "Create
          PR" is a button on its row, and the popover would cover the dialog. */}
      <div
        className="flex max-h-[calc(100vh-52px)] min-h-0 flex-col"
        onClick={(event) => {
          if ((event.target as Element).closest(OPENS_SOMETHING)) onOpenChange(false)
        }}
      >
        <ChatPanel workspaceId={activeWorkspaceId} agentId={card.agentId} />
      </div>
    </Popover>
  )
}

function focusCard(surface: HTMLElement): void {
  surface.querySelector<HTMLElement>('[data-chat-panel]')?.focus({ preventScroll: true })
}
