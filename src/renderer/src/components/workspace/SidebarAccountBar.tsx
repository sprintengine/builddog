import React from 'react'
import {
  Badge,
  IconButton,
  MenuDivider,
  MenuItem,
  Popover,
  type PopoverPlacement,
  SlidingMenu,
  SlidingMenuRow,
  focusSlidingMenu,
  TONE_COLOR_VAR,
  TONE_SOFT_VAR,
  Tooltip,
  TruncatedText,
} from '../ui'
import type { SprintEngineAuthState } from '../../../../shared/electron-api'
import { AccountAvatar } from './AccountAvatar'
import { AccountUsageRow } from './AccountUsageRow'
import { RemoteMachineGlyph } from '../AppIcons'
import { BrandMark, useBuildIdentity, type BuildIdentity } from '../brand/BrandMark'
import type { RailBadge } from './AppRail'
import { MENU_LIST_CLASS } from '../ui/menuClasses'
import type { Tone } from '../ui/tokens'
import { SessionsIcon } from './topbar/SessionsPopover'
import { ProcessesIcon } from './topbar/ProcessesPopover'
import { copy as appCopy } from '../../../../shared/copy'

// The account + Settings cluster lives at the sidebar bottom, relocated from
// WorkspaceTopBar. The account menu, its trigger, and
// the Settings gear keep their original handlers — only the mount point moved.
//
// Four controls, and no more (owner ruling 2026-12-04, keeping the rail): the
// bell, the app update, Settings and the account, in that order down the
// rail's foot. Usage is the account menu's first row now, and the
// add-extensions pill left: the rail's Extensions glyph opens everything under
// it. The bell goes when the log replaces it, leaving the three that the
// ruling names.
//
// How it got here: the bell came down from the top row (owner ruling 2026-11-07), and
// Remote and Sessions came with it, behind the account: the account menu opens
// for everyone, signed in or not, because neither of those is about an account. For four days it also hosted a trigger glyph per registered modal
// surface (doors→modals, 2026-09-01): Plugins, Automations and Design left the top-nav door band and
// opened as modals from beside the gear. The Extensions drawer ruling
// (2026-09-05) sent all three back to being doors — a destination the shell's
// own chrome offers routes the card region — so nothing renders a module's
// modal trigger here. Settings stays because it belongs to the WINDOW rather
// than to whichever section the sidebar is showing, and Usage is the account
// menu's first row for the same reason: what every agent on this machine has
// spent is nobody's section. Both open as pages (owner, 2026-12-03). The app
// update's glyph joined them on top (owner ruling 2026-10-30): a newer build of
// the app is the window's news, not any section's.

// The account disc's ring and fill. One colour for every account: signing in
// unlocks nothing (the app is open source, owner ruling 2026-09-27), so the
// disc says who is signed in and nothing about what they may do.
const ACCOUNT_DISC_STYLE = {
  borderColor: TONE_COLOR_VAR.good,
  backgroundColor: TONE_SOFT_VAR.good,
  color: TONE_COLOR_VAR.good,
}

// Symmetric 8-lobe cog (lucide "settings" geometry), centered in the viewBox so
// it reads balanced at small sizes. Replaces an earlier hand-rolled gear whose
// teeth were unevenly spaced.
function GearIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

// The footer cluster is `IconButton`, not a local lookalike. The helper that
// used to live here painted a `control-md` (34px) box with `rounded-md` — the
// OVERLAY radius, on a control — and carried its open state as a border plus
// `bg-hover`, where the kit's pressed state is the neutral `bg-selected` fill.
// Three divergences from the primitive it was imitating, on the most-used
// glyphs in the app. Retired 2026-09-02; the cluster now sits on the kit's
// icon ramp (30px) and speaks the kit's one pressed language.
//
// Deliberately ghost. The cluster is a row of controls inside the rail's
// surface, tier 3 of the control tiers (owner ruling 2026-10-04): the only
// highlight a control carries belongs to the view's one primary action, and a
// row of lifted glyphs would read as a row of tiles.

// The modal-surface trigger glyphs that used to sit here beside the gear
// (doors→modals, 2026-09-01) are rows of the sidebar's Extensions section now
// (ExtensionsRail, app shell 2026-09-05): one home for every surface a
// person can open, whether it mounts as a door or as a modal.

/** A row the account menu slides from: what it says before its ›, and the page it slides to. */
export type AccountMenuRow = {
  meta: string | null
  tooltip?: string
  /** The glyph's ink, where the row's state is worn on it. */
  toneClass?: string
  /** The page's body, mounted while the page is on the menu's stack. */
  content: React.ReactNode
  /** The page's width, where its rows need more room than the menu's first page. */
  width?: number
}

/** What the avatar wears for the rows behind it. */
export type AccountBadge = { count: number; tone: Tone; label: string }

/** The account menu's pages, by the id a row slides to. */
export type AccountMenuPageId = 'remote' | 'sessions' | 'processes'

/**
 * Open the menu at one of its pages, from outside the menu (an OS notification
 * about a pair request opens Remote). `request` tells one ask from the next, so
 * a second ask while the menu is open starts it over at that page.
 */
export type AccountMenuOpenAt = { page: AccountMenuPageId; request: number }

/** The menu's first page is as wide as it always was. */
export const ACCOUNT_MENU_WIDTH = 256

function AccountMenuRoot({
  authState,
  build,
  message,
  onRetry,
  onLogout,
  onSignIn,
  openUsage = null,
  remote,
  sessions,
  processes = null,
  onChosen,
}: {
  authState: SprintEngineAuthState
  /** What the signed-out header names: the app and its version. */
  build: BuildIdentity | null
  message: string | null
  onRetry: () => void
  onLogout: () => void
  onSignIn: () => void
  /** Null: no Usage row, where the window has no dashboard to open. */
  openUsage?: (() => void) | null
  remote: AccountMenuRow | null
  sessions: AccountMenuRow | null
  processes?: AccountMenuRow | null
  /** A row that opens something else was pressed: the menu closes, and what it opened stands on its own. */
  onChosen: () => void
}) {
  const signedIn = authState.authenticated
  const metaLine = authState.selectedOrganization?.name ?? null
  // Signed out, the header names the app and its version beside the logo
  // that the button wears (owner ruling 2026-12-03), and says nobody is
  // signed in. Signed in, it names the account beside its photo or initials.
  const primaryLine = signedIn
    ? (authState.user?.displayName ?? authState.user?.email ?? 'Your account')
    : appCopy.workspace.sidebarAccountBar.appAndVersion(build?.version ?? null)
  const email = signedIn && authState.user?.displayName ? authState.user?.email : null
  const words = appCopy.workspace.sidebarAccountBar

  return (
    <div data-account-menu="true">
      {/* The header carries the same identity disc as the footer badge, one
          step larger, so the photo (or initials) sits beside the full name. */}
      <div className="flex items-center gap-2.5 px-2.5 pb-2.5 pt-2">
        {signedIn ? (
          <AccountAvatar
            user={authState.user}
            className="size-control-sm text-body"
            style={ACCOUNT_DISC_STYLE}
            glyphClassName="icon-md"
          />
        ) : (
          <span className="flex size-control-sm shrink-0 items-center justify-center">
            <BrandMark identity={build} className="icon-lg" tileClassName="size-control-sm" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <TruncatedText
            as="div"
            text={primaryLine}
            className="text-heading font-medium text-[color:var(--text-strong)]"
          />
          {email ? (
            <TruncatedText as="div" text={email} className="mt-0.5 text-body text-[color:var(--text-muted)]" />
          ) : null}
          {!signedIn ? (
            <div className="mt-0.5 text-meta text-[color:var(--text-muted)]">{words.notSignedIn}</div>
          ) : null}
          {signedIn && metaLine ? (
            <TruncatedText as="div" text={metaLine} className="mt-1 text-meta text-[color:var(--text-subtle)]" />
          ) : null}
        </div>
      </div>

      {/* The groups are told apart by space and by the menu's own inset
          divider, never by a full-bleed rule: a rule that meets the popover's
          border reads as the card splitting into panels (design-system/
          components/menu, Divider). The identity header needs neither — it is
          the menu's title, and space separates a title in an overlay. */}
      {message ? (
        <div className="pb-1">
          <div className="px-2.5 pb-1 text-body leading-5 text-[color:var(--tone-warn)]">{message}</div>
          <MenuItem data-account-item="true" onClick={onRetry}>
            {words.tryAgain}
          </MenuItem>
        </div>
      ) : null}
      {/* Usage opens its page in the main area, so it is one click, not a
          page of the menu. */}
      {openUsage ? (
        <div className="pb-1">
          <AccountUsageRow
            onSelect={() => {
              onChosen()
              openUsage()
            }}
          />
        </div>
      ) : null}
      {openUsage && (remote || sessions || processes) ? <MenuDivider /> : null}
      {/* Remote, Sessions and Processes slide to their lists, which carry
          their own buttons (Revoke, Stop, Close), as every menu with pages in
          the app slides (owner ruling 2026-12-03). */}
      {remote || sessions || processes ? (
        <div className="pb-1">
          {remote ? (
            <SlidingMenuRow
              to="remote"
              data-account-item="true"
              icon={<RemoteMachineGlyph className={`icon-sm ${remote.toneClass ?? ''}`} />}
              hint={remote.meta ?? undefined}
              tooltip={remote.tooltip}
            >
              {words.remote}
            </SlidingMenuRow>
          ) : null}
          {sessions ? (
            <SlidingMenuRow
              to="sessions"
              data-account-item="true"
              icon={<SessionsIcon className="icon-sm" />}
              hint={sessions.meta ?? undefined}
              tooltip={sessions.tooltip}
            >
              {words.sessions}
            </SlidingMenuRow>
          ) : null}
          {processes ? (
            <SlidingMenuRow
              to="processes"
              data-account-item="true"
              icon={<ProcessesIcon className="icon-sm" />}
              hint={processes.meta ?? undefined}
              tooltip={processes.tooltip}
            >
              {words.processes}
            </SlidingMenuRow>
          ) : null}
        </div>
      ) : null}
      {message || openUsage || remote || sessions || processes ? <MenuDivider /> : null}
      <div className="pb-1">
        {signedIn ? (
          <MenuItem data-account-item="true" onClick={onLogout}>
            {words.signOut}
          </MenuItem>
        ) : (
          <MenuItem data-account-item="true" onClick={onSignIn}>
            {words.signIn}
          </MenuItem>
        )}
      </div>
    </div>
  )
}

function pageTitle(id: AccountMenuPageId): string {
  const words = appCopy.workspace.sidebarAccountBar
  return id === 'remote' ? words.remote : id === 'sessions' ? words.sessions : words.processes
}

export type AccountControlProps = {
  authState: SprintEngineAuthState
  authMessage: string | null
  accountOpen: boolean
  setAccountOpen: React.Dispatch<React.SetStateAction<boolean>>
  startLogin: () => void | Promise<void>
  refreshAuthState: () => void | Promise<void>
  logout: () => void | Promise<void>
  /** Null: the row is absent, as its glyph was while the feature is off. */
  remoteRow?: AccountMenuRow | null
  sessionsRow?: AccountMenuRow | null
  /** What agents started and left running here, and the built-in browser's tabs. */
  processesRow?: AccountMenuRow | null
  /** What the avatar wears for those rows, which would go quiet inside a menu. */
  accountBadge?: AccountBadge | null
  /** Opens the usage dashboard from the menu's Usage row; absent, there is no row. */
  openUsage?: () => void
  /** The page the menu opens at when something outside it asked for one; else its first page. */
  openAt?: AccountMenuOpenAt | null
}

export type SidebarAccountBarProps = AccountControlProps & {
  collapsed: boolean
  /** The bell, above the account. Null where the window's band has it. */
  bellSlot?: React.ReactNode
  /** The band has the account: the rail is hidden. */
  accountInBand?: boolean
  openSettings: (checkForUpdates?: boolean, targetTab?: string | null) => void
  settingsOpen: boolean
  /**
   * The updates waiting in Settings — an agent CLI or the app itself (owner
   * ruling 2026-09-25) — worn on the gear as the rail's own corner count.
   */
  settingsBadge?: RailBadge | null
  /**
   * The app update's glyph (AppUpdateRailButton), at the top of the cluster:
   * it lights up when a release is waiting, and pressing it downloads and
   * then restarts into it (owner ruling 2026-10-30).
   */
  updateButton?: React.ReactNode
}

/**
 * The account button and its menu. One square in every place it stands
 * (owner, 2026-09-01, restated 2026-12-03): no name, gap or arrow beside it.
 * Signed in, it wears the account's photo or initials. Signed out, which is
 * the usual case today, it wears the app's logo, so the window shows the
 * brand exactly once (owner ruling 2026-12-04: the brand mark that stood
 * below Settings became this face). The pairing count sits on its corner, the
 * hover tooltip carries the name, and the menu keeps the full detail.
 *
 * It opens for everyone: the web client is always signed out, and Usage,
 * Remote and Sessions are not an account's. Sign in or out is the menu's last row.
 *
 * The menu is the sliding menu that every menu with pages in the app is made
 * of (owner ruling 2026-12-03): Remote, Sessions and Processes slide to their
 * lists, the back arrow, ArrowLeft and Escape slide back, and the arrows walk
 * the rows of the page in view. It opens upward from the button at the rail's
 * foot, beside the rail.
 */
export function AccountControl({
  authState,
  authMessage,
  accountOpen,
  setAccountOpen,
  startLogin,
  refreshAuthState,
  logout,
  remoteRow = null,
  sessionsRow = null,
  processesRow = null,
  accountBadge = null,
  openUsage,
  openAt = null,
  onRail,
  placement = 'top-start',
}: AccountControlProps & { onRail: boolean; placement?: PopoverPlacement }) {
  const signedIn = authState.authenticated
  const build = useBuildIdentity()
  // The button, so a row that opens something can hand focus back to it
  // before the menu closes. Usage opens a dialog, which returns focus to
  // whatever held it as it opened: the row would be gone by then, and focus
  // would fall to the page.
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  // The menu's pages, so a page asked for while the menu is already open (an
  // OS notification about a pair request) gets focus: the menu starts over at
  // that page, and the row that held focus is gone with the old one. The
  // popover's own focus runs only as it opens.
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  const openAtRequest = openAt?.request
  React.useEffect(() => {
    if (accountOpen && openAtRequest !== undefined && menuRef.current) focusSlidingMenu(menuRef.current)
    // Only a new ask moves focus; the menu opening is the popover's to focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAtRequest])
  const accountName = signedIn
    ? (authState.user?.displayName ?? authState.user?.email ?? 'Your account')
    : 'Your account'
  const shownBadge = accountBadge && accountBadge.count > 0 ? accountBadge : null
  const accessibleName = [`Account · ${accountName}`, shownBadge?.label].filter(Boolean).join(', ')
  const tooltipPlacement = onRail ? 'right' : placement.startsWith('top') ? 'top' : 'bottom'
  // The ring stays around the photo, and the photo replaces only the initials
  // inside it. On the rail the disc steps up with the square it sits in —
  // control-sm inside the rail's control-lg, the same glyph-to-square ratio the
  // section squares keep — so the foot is not a small cluster under big glyphs.
  const avatar = (
    <AccountAvatar
      user={authState.user}
      className={onRail ? 'size-control-sm text-body' : 'size-control-xs text-meta'}
      style={ACCOUNT_DISC_STYLE}
      glyphClassName="icon-sm"
    />
  )
  const corner = shownBadge ? (
    <Badge
      corner
      decorative
      tone={shownBadge.tone}
      count={shownBadge.count}
      max={99}
      // The rail's ground there, the band's here.
      className={onRail ? 'border-[color:var(--bg-side-canvas)]' : 'border-[color:var(--bg-canvas)]'}
    />
  ) : null
  return (
    <Popover
      open={accountOpen}
      onOpenChange={setAccountOpen}
      ariaLabel={appCopy.workspace.sidebarAccountBar.account}
      popupRole="menu"
      placement={placement}
      surfaceClassName={MENU_LIST_CLASS}
      // Module-level and so stable: the popover runs it again whenever it
      // changes while open, and an inline one pulled focus back to the first
      // row from wherever the arrows had moved it.
      onOpenAutoFocus={focusSlidingMenu}
      renderTrigger={({ ref, triggerProps, togglePopover }) => (
        <Tooltip content={accountName} placement={tooltipPlacement}>
          {/* One square either way: the kit's icon button, ghost like the
              rail's other squares. The old signed-out face was an outlined
              square with a person glyph, which read as a field to fill in. */}
          <IconButton
            ref={(node) => {
              ref.current = node
              triggerRef.current = node
            }}
            size={onRail ? 'lg' : 'md'}
            pressed={accountOpen}
            onClick={togglePopover}
            aria-label={accessibleName}
            aria-busy={signedIn ? undefined : authState.status === 'checking'}
            data-account-trigger=""
            data-account-face={signedIn ? 'account' : 'brand'}
            className="relative"
            {...triggerProps}
          >
            {signedIn ? (
              avatar
            ) : (
              <BrandMark
                identity={build}
                className={onRail ? 'icon-lg' : 'icon-md'}
                tileClassName={onRail ? 'size-control-sm' : 'size-control-xs'}
              />
            )}
            {corner}
          </IconButton>
        </Tooltip>
      )}
    >
      <div ref={menuRef}>
        <SlidingMenu
          // A page asked for from outside while the menu is open starts the menu
          // over at that page; the menu reads where to open only as it mounts.
          key={openAt?.request ?? 'menu'}
          initialPath={openAt ? [openAt.page] : undefined}
          width={ACCOUNT_MENU_WIDTH}
          root={
            <AccountMenuRoot
              authState={authState}
              build={build}
              message={authMessage}
              onRetry={() => void refreshAuthState()}
              onLogout={() => void logout()}
              onSignIn={() => {
                setAccountOpen(false)
                void startLogin()
              }}
              openUsage={openUsage ?? null}
              remote={remoteRow}
              sessions={sessionsRow}
              processes={processesRow}
              onChosen={() => {
                triggerRef.current?.focus()
                setAccountOpen(false)
              }}
            />
          }
          page={(id) => {
            const row =
              id === 'remote' ? remoteRow : id === 'sessions' ? sessionsRow : id === 'processes' ? processesRow : null
            if (!row) return null
            return { title: pageTitle(id as AccountMenuPageId), content: row.content, width: row.width }
          }}
        />
      </div>
    </Popover>
  )
}

// Sidebar-bottom account + Settings row. Expanded: the account avatar opens the
// account menu, and the Settings gear sits to its right.
// Collapsed: the avatar and gear stack as centred icons in the rail.
export default function SidebarAccountBar({
  collapsed,
  authState,
  authMessage,
  accountOpen,
  setAccountOpen,
  startLogin,
  refreshAuthState,
  logout,
  openSettings,
  settingsOpen,
  settingsBadge,
  updateButton,
  openUsage,
  remoteRow = null,
  sessionsRow = null,
  processesRow = null,
  accountBadge = null,
  openAt = null,
  bellSlot = null,
  accountInBand = false,
}: SidebarAccountBarProps) {
  // The gear wears the updates waiting inside Settings the way the rail's
  // squares wear their news: the kit's corner count, ringed in the rail's own
  // canvas (AppRail's RailGlyph). Named — "2 updates available" — so the number
  // is never the whole message, and never drawn at zero.
  const shownSettingsBadge = settingsBadge && settingsBadge.count > 0 ? settingsBadge : null
  // On the rail the gear sits right above the account button, so a tooltip on
  // top would cover the update glyph; it opens beside the rail instead, as the
  // rail's own squares' tooltips do.
  const settingsButton = (
    <Tooltip content={appCopy.workspace.sidebarAccountBar.settings} placement={collapsed ? 'right' : 'top'}>
      <IconButton
        size={collapsed ? 'lg' : 'md'}
        pressed={settingsOpen}
        onClick={() => openSettings(false)}
        aria-label={appCopy.workspace.sidebarAccountBar.settings}
        className={shownSettingsBadge ? 'relative' : undefined}
      >
        <GearIcon className={collapsed ? 'size-icon-lg' : 'size-icon-md'} />
        {shownSettingsBadge ? (
          <Badge
            corner
            tone={shownSettingsBadge.tone}
            count={shownSettingsBadge.count}
            max={99}
            ariaLabel={shownSettingsBadge.label}
            className="border-[color:var(--bg-side-canvas)]"
          />
        ) : null}
      </IconButton>
    </Tooltip>
  )

  return (
    // `app-no-drag` on the cluster, not on each button: the cluster mounts at the
    // foot of the app rail (app shell, 2026-09-05), and the rail is an
    // `app-drag` region the way the title strip is. A drag region swallows the
    // pointer before React sees it, so from the day the cluster moved there the
    // account badge and the gear painted but did not click. Every control in
    // this footer opts out here in one place, the popover trigger included.
    //
    // No rule above the cluster (owner, 2026-09-07): the rail is one column of
    // squares from its first glyph to its foot, and a hairline cutting the
    // account off from the sections above it boxed a strip that the space
    // already separates (principles, "Hairlines carry the structure").
    <div
      className={`app-no-drag shrink-0 ${
        collapsed ? 'flex flex-col items-center gap-1.5 px-2 py-2' : 'flex items-center gap-1.5 px-2 py-1.5'
      }`}
    >
      {/* On the rail, top to bottom: the bell (until the log replaces it), the
          update glyph, Settings, and the account last (owner ruling
          2026-12-04). In a row the account holds the left edge, and the
          update glyph and the gear sit at the right. */}
      {bellSlot}
      {collapsed ? updateButton : null}
      {collapsed ? settingsButton : null}
      {accountInBand ? null : (
        <AccountControl
          authState={authState}
          authMessage={authMessage}
          accountOpen={accountOpen}
          setAccountOpen={setAccountOpen}
          startLogin={startLogin}
          refreshAuthState={refreshAuthState}
          logout={logout}
          remoteRow={remoteRow}
          sessionsRow={sessionsRow}
          processesRow={processesRow}
          accountBadge={accountBadge}
          openUsage={openUsage}
          openAt={openAt}
          onRail={collapsed}
        />
      )}
      {collapsed ? null : (
        // With the account control icon-only, the settings gear pins to the
        // row's right edge, and the account badge holds the left.
        <div className="ml-auto flex items-center gap-1.5">
          {updateButton}
          {settingsButton}
        </div>
      )}
    </div>
  )
}
