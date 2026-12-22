// The sidebar's own top chrome — the left half of the split top chrome. It runs
// to the very top of the window, so the
// window's leftmost controls live here rather than in a full-width title bar.
//
// ONE 36px row (owner, 2026-07-30: one chrome row per content region):
//
//   [traffic-light reserve] collapse back forward ···
//
// On Windows and Linux the app menu is not in this row. It stands over the app
// rail (AppRail's menuSlot), at the window's left edge, and the collapse
// control stays here, just past the rail's divider, beside the panel it hides.
//
// The row is an `app-drag` region; every interactive control opts back out with
// `app-no-drag`. On macOS its leftmost slice is reserved for the native traffic
// lights inset by the hiddenInset frame (window-factory.ts); the reserve
// collapses in fullscreen where the lights are hidden. The right-side window
// controls (min/max/close) are NOT here on win/linux — they pin to the window's
// top-right corner over the content, since the aside can own that corner.
//
// No brand here (owner ruling 2026-10-30): the wordmark and the Nightly chip
// beside it left this row, and the icon's dog is now the signed-out face of
// the account button at the rail's foot (brand/BrandMark), so the row is only
// the window's own controls.
//
// This row is chrome, not rail content: WorkspaceSidebar mounts it
// above both the workspaces rail and a door's context rail, and outside the
// tree's scroll container — so a drill-in that swaps the rail underneath leaves
// the row untouched, and the row never scrolls away. Collapsed, the whole
// sidebar is hidden and the expand control moves to WorkspaceBand's launcher.
//
// The collapse control stands first, beside the traffic lights, where the
// band's open control stands while the chat list is hidden: one place for it
// in both states. Search and New chat are not here (owner ruling 2026-12-09):
// the chat list under this row carries both, and so does its peek from Home.

import React from 'react'
import { IconButton, MenuItem, Popover, Tooltip } from '../ui'
import { MENU_LIST_CLASS } from '../ui/menuClasses'
import { trafficLightOverhang } from './AppRail'
import { appMenuBarLabel, type AppMenuBarId } from '../../../../shared/app-menu-bar'
import { copy } from '../../../../shared/copy'

// The row's icon buttons are the kit's `IconButton` at its default `sm` step —
// `size.control.xs`, the system's icon-button step (principles.md, "Space and
// size").
//
// The ink is a TONE, never a className: `subtle` is this row's pair
// (`--text-subtle` at rest lifting to `--bg-hover` + `--text-default`), and
// `strong` is the open-panel one that holds its ink flat while only the ground
// moves. Both used to be local constants here, spelled with the focus-ring
// literal first so the conformance guard could see it; the kit carries all of
// that now, so the constants are gone.

type SidebarChromeProps = {
  isMac: boolean
  isFullScreen: boolean
  /** Left out where the sidebar cannot be hidden, which is in Settings. */
  onToggleSidebar?: () => void
  onNavigateBack: () => void
  onNavigateForward: () => void
  // Collapsed, and shown at the window's edge over the workspace
  // (sidebarHoverReveal.tsx). The toggle then docks it rather than collapsing
  // something already collapsed, and says so.
  revealed?: boolean
}

// Sidebar toggle: white (text-strong) while its
// panel — the sidebar — is open. This button only renders in the expanded chrome
// row, so it's always the open state here; the collapsed-state open button lives
// in WorkspaceBand's launcher and stays muted. That is why it is the one glyph
// in the row brighter than its neighbours: the pair is a state contrast read
// across the two states, not decoration.
function CollapseButton({ onToggle, revealed }: { onToggle: () => void; revealed: boolean }) {
  // Shown at the edge, the sidebar is collapsed and only visiting: the same
  // glyph docks it, at the muted ink of the band's open button, because the
  // panel is not open in the sense the strong ink claims.
  const label = revealed ? copy.workspace.sidebarChrome.keepSidebarOpen : copy.workspace.sidebarChrome.collapseSidebar
  return (
    <Tooltip content={label} placement="bottom">
      {/* `aria-pressed` stays an explicit attribute rather than the `pressed`
          prop: the fact is true, but the neutral selection fill `pressed`
          paints is not what this control wears — the strong ink IS its open
          state. An attribute after the props still wins. */}
      <IconButton
        tone={revealed ? 'subtle' : 'strong'}
        onClick={onToggle}
        aria-label={label}
        aria-pressed={!revealed}
        className="app-no-drag"
      >
        <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6 3V13" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </IconButton>
    </Tooltip>
  )
}

function NavHistoryButton({ direction, onClick }: { direction: 'back' | 'forward'; onClick: () => void }) {
  const label = direction === 'back' ? copy.workspace.sidebarChrome.back : copy.workspace.sidebarChrome.forward
  return (
    <Tooltip content={label} placement="bottom">
      <IconButton tone="subtle" onClick={onClick} aria-label={label} className="app-no-drag">
        <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
          <path
            d={direction === 'back' ? 'M10 3.5L5.5 8L10 12.5' : 'M6 3.5L10.5 8L6 12.5'}
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </IconButton>
    </Tooltip>
  )
}

// The win/linux app menu, always a single hamburger (no inline label bar). It
// stands over the app rail (AppRail's menuSlot), and in WorkspaceBand's
// launcher when the narrow layout has hidden the rail.
export function AppMenuButton({
  menuItems,
  onShowMenu,
}: {
  menuItems: readonly AppMenuBarId[]
  onShowMenu: (event: React.MouseEvent<HTMLButtonElement>, menuId: AppMenuBarId) => void
}) {
  const [menuOpen, setMenuOpen] = React.useState(false)
  return (
    <Popover
      open={menuOpen}
      onOpenChange={setMenuOpen}
      ariaLabel={copy.workspace.sidebarChrome.applicationMenu}
      popupRole="menu"
      placement="bottom-start"
      surfaceClassName={`w-44 ${MENU_LIST_CLASS}`}
      renderTrigger={({ ref, triggerProps, togglePopover }) => (
        <Tooltip content={copy.workspace.sidebarChrome.menu} placement="bottom">
          {/* The kit's icon button at `md` (size.control.sm): the neutral ghost
              tone IS this control's ink pair (--text-muted, lifting to
              --bg-hover + --text-strong), and rounded-sm and rounded-md are the
              same 7px step today. It also arrives with the focus ring this
              hand-rolled trigger never drew — the one thing that made it
              unreachable to say where it was from the keyboard. */}
          <IconButton
            ref={ref}
            size="md"
            onClick={togglePopover}
            aria-label={copy.workspace.sidebarChrome.applicationMenu}
            className="app-no-drag"
            {...triggerProps}
          >
            <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
              <path
                d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </IconButton>
        </Tooltip>
      )}
    >
      {menuItems.map((menuId) => (
        // The kit's menu row. Its `onClick` now receives the event, which is the
        // one thing that kept this a raw button element: the win/linux app menu
        // positions the native popup from the clicked row's rect.
        <MenuItem
          key={menuId}
          onClick={(event) => {
            setMenuOpen(false)
            onShowMenu(event, menuId)
          }}
        >
          {appMenuBarLabel(menuId)}
        </MenuItem>
      ))}
    </Popover>
  )
}

export function SidebarChrome({
  isMac,
  isFullScreen,
  onToggleSidebar,
  onNavigateBack,
  onNavigateForward,
  revealed = false,
}: SidebarChromeProps) {
  // Only rendered while the sidebar is expanded (the whole sidebar is hidden when
  // collapsed — the collapsed launcher lives in WorkspaceBand instead), or while
  // a collapsed one is shown at the window's edge.
  //
  // The app rail stands between this column and the window's left edge
  // (app shell, 2026-09-05), and the native macOS traffic lights start
  // in its top reserve — but the rail is a glyph column, narrower than the
  // lights' 78px span, so the remainder of that span is this row's leading
  // inset. In fullscreen the lights are hidden and the inset collapses.
  //
  // In the rail's pop-out the row stands in a card under the window's band, so
  // the lights are nowhere near it, and it is part of the card rather than of
  // the window's frame, so it does not drag the window.
  const trafficLightInset = revealed ? 0 : trafficLightOverhang({ isMac, isFullScreen })

  return (
    // ONE row (owner, 2026-07-30): one chrome row per content region. Height-
    // locked to WorkspaceBand's 36px so the two halves of the split chrome meet
    // at the same line across the column seam, and no divider under it — the rail
    // below owns the single "the list starts here" rule (principles.md,
    // Composition).
    <div className={`chrome-bar flex h-[36px] shrink-0 items-center ${revealed ? '' : 'app-drag'}`}>
      {trafficLightInset > 0 ? (
        <div aria-hidden="true" className="shrink-0" style={{ width: trafficLightInset }} />
      ) : null}
      {/* Every control at the `control-xs` step, the system's icon-button
          step, from the row's leading edge. */}
      <div className="flex shrink-0 items-center gap-0.5 pl-1.5">
        {onToggleSidebar ? (
          <CollapseButton onToggle={onToggleSidebar} revealed={revealed} />
        ) : (
          // Its room is kept, so that Back and Forward stay under the pointer
          // of someone stepping through pages.
          <div aria-hidden="true" className="w-control-xs shrink-0" />
        )}
        <NavHistoryButton direction="back" onClick={onNavigateBack} />
        <NavHistoryButton direction="forward" onClick={onNavigateForward} />
      </div>
    </div>
  )
}
