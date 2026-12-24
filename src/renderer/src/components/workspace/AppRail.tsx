import React from 'react'

import { ExtensionsGlyph } from '../AppIcons'
import { useDoorHasNav } from '../../modules/door-nav'
import type { RegisteredGlobalSurface, SurfaceIconComponent } from '../../modules/renderer-host'
import { Badge } from '../ui/Badge'
import { IconButton } from '../ui/Buttons'
import { type Tone } from '../ui/tokens'
import { Tooltip } from '../ui/Tooltip'
import { TITLE_BAR_HEIGHT, TITLE_BAR_HEIGHT_PX } from './AppTitleBar'
import { copy } from '../../../../shared/copy'

// The app rail (app shell, 2026-09-05): the narrow column of glyphs at
// the window's far left that decides what the sidebar column beside it shows,
// and holds the product's standing tools. The rail sits outside the sidebar — the rail names AREAS of the
// product, the sidebar lists the THINGS inside the chosen area, and the two
// never share a column.
//
// Glyphs only (owner ruling, 2026-09-05, revising the captioned first cut): a
// house and a tile grid do not need the words "Home" and "Extensions" under
// them, and the caption was what made the rail 76px wide. One glyph column
// keeps the name on hover and in the accessible name — the same idiom the
// sidebar's collapsed rows already use.
//
// Keeping the rail (owner ruling 2026-12-04, revising the footer row that
// would have deleted it): the rail only lost icons. Usage moved into the
// account menu, the add-extensions pill left (the Extensions glyph already
// opens everything under it), and the separate brand mark became the account
// button's signed-out face. The foot is the update glyph, Settings and the
// account, in that order. The bell that stood above them is gone (Settings ▸
// Log and a failure toast took its place).
// With the sidebar hidden, the rail stays, and resting on Home brings the chat
// list out beside it for a moment, in a tall card over the chat
// (sidebarHoverReveal.tsx). Resting on a door's glyph brings that door's list
// out in the same card, for a door that has set one.
//
// TWO glyphs at the top, the Dog bots under them while they are on, the
// extensions' doors under those, and three at the foot:
//   Home        — the chat (or New chat) in the main area, beside the chats.
//   Extensions  — the Extensions page takes the main area, and the sidebar
//                 keeps the chats (owner, 2026-12-04).
//   Dog bots    — opens the page of the person's long-lived agents
//                 (residents/ResidentsRailButton.tsx).
//   Doors       — one glyph for each extension door that names a `railIcon`
//                 in its extension.json, which opens that door (owner,
//                 2026-12-16). Each is the extension's own SVG image, in its
//                 own colours, drawn as a picture (modules/extension-rail-icons.tsx).
//                 They always show, with no setting and no cap, in order of
//                 the extension's name and then of the door's place in its
//                 extension.json (railDoorsOf). They stand below the app's own
//                 glyphs, which never move for them, and when there are more
//                 than the window's height holds, they scroll between Dog bots and
//                 the foot, which is never pushed off the window.
//   The foot    — the update glyph (while an update waits, or failed),
//                 Settings, and the account button, in that order.
// Plugins left the rail because it is one of the things under Extensions.
// Automations stood on it until scheduled agents replaced it (2026-09-30), and
// `RAIL_SURFACE_IDS` below, where a module's surface would stand, is empty.
//
// This is window chrome, not a rail in the context-rail sense
// (`design-system/patterns/context-rail.html`, "one rail, ever"). That ruling is
// about NAVIGATION columns — a list a person walks — and it still holds for the
// sidebar column: a door's rail replaces the sidebar's content, never sits
// beside it. The app rail holds no list. It is a fixed set of glyphs, the way
// the title strip is a fixed set of window controls, and it stays put while
// everything to its right swaps.
//
// Geometry. The rail is a layout measure like SIDEBAR_DEFAULT_WIDTH, not a
// token: a `size.control.lg` square plus a `space.sm` gutter each side, which
// is also the width the account cluster at its foot sits in. The rail's
// squares are a step above the product's largest in-panel control (owner ruling
// 2026-09-07, revising the 46px control-md cut): the point of the column is to
// be found from across the window, and 34px squares carrying 18px glyphs were
// read rather than seen. Its top reserves the title strip's height on every
// platform so the first glyph sits below the chrome row beside it.
//
// It has no ground of its own (owner ruling 2026-12-09): it takes the ground of
// whatever stands beside it, in every theme and every window material. Beside
// the chat list it is the chat list's, so the rail, the chat list and the title
// strip above them read as one surface and the chat keeps its own. With the
// chat list hidden it is the chat's, so the rail, the title strip and the chat
// read as one. A peek of the chat list from Home changes nothing: the list is
// visiting, not pinned. Either way the macOS traffic lights stand on one
// ground, so the rail no longer has to be as wide as they are. They start in
// its top reserve (window-factory.ts pins them at x:12) and run past its edge,
// and whatever strip stands beside the rail insets for the remainder
// (trafficLightOverhang).
export const APP_RAIL_WIDTH = 56
// Where the three lights end, as AppTitleBar's own reserve measures it.
export const TRAFFIC_LIGHT_RESERVE = 78
// Where the divider between the rail and what stands beside it starts: level
// with the top of the New chat row, which sits one `space.2xs` step (the
// sidebar card's `mt-1`) below the title strip. Above it the title strip is one
// surface across the window, with the traffic lights on it.
export const RAIL_DIVIDER_TOP_PX = TITLE_BAR_HEIGHT_PX + 4

/** What the traffic lights run past the rail: the inset that the strip beside it leaves. */
export function trafficLightOverhang({ isMac, isFullScreen }: { isMac: boolean; isFullScreen: boolean }): number {
  return isMac && !isFullScreen ? TRAFFIC_LIGHT_RESERVE - APP_RAIL_WIDTH : 0
}

// The registered surfaces that stand on the rail, in rail order. Ids, not
// modules. None today: Automations stood here until scheduled agents replaced
// it (2026-09-30). The mechanism stays a LIST because what the rail holds is a
// ruling rather than a constant of the code — a standing tool would join it
// here rather than be hand-placed in the JSX.
export const RAIL_SURFACE_IDS: readonly string[] = []

// A rail square needs a name and a glyph, and a door declares both
// optionally. Narrowing here
// rather than at the call site keeps the rail from ever having to render a
// nameless square.
export type RailSurface = RegisteredGlobalSurface & { label: string; Icon: SurfaceIconComponent }

/** The rail's surfaces, picked from the host's enablement-filtered list and put in rail order. */
export function railSurfacesOf(surfaces: readonly RegisteredGlobalSurface[]): RailSurface[] {
  return RAIL_SURFACE_IDS.flatMap((id) => {
    const surface = surfaces.find((candidate) => candidate.id === id)
    return surface?.label && surface.Icon ? [surface as RailSurface] : []
  })
}

/** A registered surface that asks for a glyph on the rail (an extension's door). */
type RailDoorSurface = RegisteredGlobalSurface & {
  label: string
  appRail: NonNullable<RegisteredGlobalSurface['appRail']>
}

/**
 * The extensions' doors that stand on the rail, below the app's own glyphs,
 * from the host's enablement-filtered list. Each wears its rail glyph, and they
 * are put in a stable order: by the extension's name, then by the extension's
 * install key (two extensions may share a name), then by the door's place in
 * its extension.json.
 */
export function railDoorsOf(surfaces: readonly RegisteredGlobalSurface[]): RailSurface[] {
  return surfaces
    .filter((surface): surface is RailDoorSurface => Boolean(surface.label && surface.appRail))
    .sort(
      (a, b) =>
        a.appRail.group.localeCompare(b.appRail.group) ||
        (a.moduleId < b.moduleId ? -1 : a.moduleId > b.moduleId ? 1 : 0) ||
        a.appRail.position - b.appRail.position,
    )
    .map((surface) => ({ ...surface, Icon: surface.appRail.Icon }))
}

// A house: the workspaces tree, where every chat lives.
function HomeGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M2.5 7.6 8 3l5.5 4.6V13a.5.5 0 0 1-.5.5H9.6V10H6.4v3.5H3a.5.5 0 0 1-.5-.5V7.6Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// What a rail square wears at its corner when its area has news: the count of
// things there that the person has not seen or that are waiting on them, in the
// tone of the loudest one. Null (or absent) is no badge at all — a zero is
// never drawn (badge spec: "a number that really is nothing is words").
export type RailBadge = {
  /** What is counted, without the place ("2 waiting on you, 1 new") — for a row that already names the place. */
  detail?: string
  count: number
  tone: Tone
  /** The accessible name — a bare "3" tells a screen reader nothing. */
  label: string
}

// Keyed by what the square opens: `home`, `extensions`, or a rail surface's id.
// (Which of Home and Extensions is current is `RailSection`.)
// Derived by the host (useRailBadges); the rail only wears them.
export type RailBadges = Readonly<Partial<Record<string, RailBadge | null>>>

/**
 * The two places the rail's top glyphs name: the chats (Home) and the
 * Extensions page.
 */
export type RailSection = 'home' | 'extensions'

type AppRailProps = {
  /**
   * Which of Home and Extensions the main area is showing, or null while it
   * shows something else (Settings, Usage, an extension's own page): then
   * neither glyph is current.
   */
  section: RailSection | null
  onSelectSection: (section: RailSection) => void
  badges?: RailBadges
  // The module surfaces promoted onto the rail (railSurfacesOf), already
  // enablement-filtered by the host.
  surfaces: readonly RailSurface[]
  // The extensions' doors that stand on the rail below Dog bots (railDoorsOf),
  // already enablement-filtered by the host and in rail order.
  doors?: readonly RailSurface[]
  activeGlobalSurface: string | null
  onOpenSurface: (surface: RailSurface) => void
  // The update glyph, Settings and the account stay at the rail's foot across
  // sections. Owned by the host; the rail only places them.
  accountSlot?: React.ReactNode
  // The Dog bots' button, under Extensions. Owned by the host, which knows how
  // to open their page; it draws nothing while they are off.
  botsSlot?: React.ReactNode
  // The chat list is hidden: Home brings it out beside the rail while the
  // pointer rests on it or the keyboard is on it (sidebarHoverReveal.tsx).
  // Absent while the chat list shows.
  homePeek?: RailPeek
  // The chat list is hidden: a door's glyph brings that door's list out beside
  // the rail in the same pop-out, for a door that has set a list
  // (sidebarHoverReveal.tsx). Absent while the chat list shows.
  doorPeek?: (doorId: string) => RailPeek
  // The chat list is hidden, so the chat stands beside the rail: the rail takes
  // the chat's ground, and keeps the card gap toward it itself, as the chat
  // list's column does when it is there.
  besideChat?: boolean
  // The app menu on a window without traffic lights (Windows and Linux). It
  // stands in the rail's top reserve, over the rail's own glyphs, so the
  // window's controls start at the window's left edge as the rail does.
  menuSlot?: React.ReactNode
}

/** What a rail square needs to bring a panel out beside the rail. */
export type RailPeek = {
  open: boolean
  triggerProps: Pick<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'onPointerEnter' | 'onPointerLeave' | 'onFocus' | 'onBlur' | 'onKeyDown'
  >
}

// One rail glyph on a control-lg square, named by its tooltip and accessible
// name. Selection is the neutral `bg-selected` fill — never the accent, never a
// bar on the window's edge (principles, "Selection is neutral"). A section
// glyph is `aria-current` while its section shows; a surface glyph is
// `aria-pressed` while its surface holds the card region — the two can light
// together, and they say different things: which column, and what is in the
// region beside it.
//
// The badge (owner, 2026-09-07) is the kit's corner counter docked on the
// square to count unread activity: a number in a circle, never a glass
// toast — a toast for every chat that finished would be over the top, and the
// count is what says "come back here" without interrupting what the person is
// doing. It sits ON the square, so its separating ring is the rail's own
// ground (--rail-ground) rather than the app ground the primitive assumes.
function RailGlyph({
  label,
  active,
  current,
  badge,
  peek,
  onClick,
  children,
}: {
  label: string
  active: boolean
  current: 'section' | 'surface'
  badge?: RailBadge | null
  // The panel this square brings out stands where its tooltip would, so the
  // tooltip stays shut while the square can bring it out.
  peek?: RailPeek
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    // No material paint of its own: under the tinted window material the
    // square is exactly the solid one, standing on the rail's ambient wash
    // (assets/index.css). A glow worn per square read as a tile behind every
    // button, so the material never decorates a single control.
    <Tooltip content={label} placement="right" wrapperClassName="flex" suppressed={peek !== undefined}>
      {/* The kit's icon button at its one `lg` step — the rail's own square,
          which is what `size.control.lg` exists for. `pressed` carries the
          neutral selection fill for BOTH rail states; the explicit
          `aria-pressed` after it keeps a section glyph out of the toggle
          vocabulary (it says `aria-current="page"` instead), which is exactly
          the tri-state contract the prop documents. */}
      <IconButton
        size="lg"
        pressed={active}
        onClick={onClick}
        aria-label={label}
        aria-current={current === 'section' && active ? 'page' : undefined}
        aria-pressed={current === 'surface' ? active : undefined}
        aria-expanded={peek ? peek.open : undefined}
        className="app-no-drag relative"
        {...peek?.triggerProps}
      >
        {children}
        {badge && badge.count > 0 ? (
          <Badge
            corner
            tone={badge.tone}
            count={badge.count}
            max={99}
            ariaLabel={badge.label}
            className="border-[color:var(--rail-ground)]"
          />
        ) : null}
      </IconButton>
    </Tooltip>
  )
}

export function AppRail({
  section,
  onSelectSection,
  badges,
  surfaces,
  doors = [],
  activeGlobalSurface,
  onOpenSurface,
  accountSlot,
  botsSlot,
  homePeek,
  doorPeek,
  besideChat = false,
  menuSlot = null,
}: AppRailProps) {
  return (
    <nav
      aria-label={copy.workspace.appRail.appRail}
      style={
        {
          // With the card gap, the gap is added outside the rail's own width.
          width: besideChat ? `calc(${APP_RAIL_WIDTH}px + var(--shell-card-gap))` : APP_RAIL_WIDTH,
          // The ground of what stands beside it. It changes in the same render
          // that shows or hides the chat list, so the two never disagree.
          '--rail-ground': besideChat ? 'var(--agent-surface)' : 'var(--bg-side-canvas)',
        } as React.CSSProperties
      }
      // The whole column is a drag region — it is window chrome — and each
      // control opts back out, exactly as the title strip does.
      // Beside the chat list, `window-chrome` travels with the left side's
      // ground: under the glass window material this column IS the OS frost,
      // so the squares' hover and their neutral selection fill tint it instead
      // of covering it (assets/index.css, the glass block). Beside the chat the
      // ground is the chat's opaque one under every material, so the squares
      // keep the opaque fills, and the card gap is painted with it: a strip of
      // another ground between the rail and the chat would be a second edge.
      // A theme's painting or diagonal lines (`side-lines`) are drawn only
      // beside the chat list, where the rail shares the list's ground.
      className={`app-drag relative flex shrink-0 flex-col items-stretch bg-[color:var(--rail-ground)] ${
        besideChat ? 'pr-[var(--shell-card-gap)]' : 'window-chrome side-lines'
      }`}
    >
      {/* The title strip's height, reserved: the first glyph sits below the
          chrome row beside it, and on macOS the native traffic lights start here.
          `chrome-bar` enrols it in the window's top band: it paints nothing on a
          solid window (it keeps inheriting the nav's ground), and under glass it
          takes --bg-chrome-bar, which is see-through, so this square carries
          the rail's ground whichever that is. */}
      {/* On Windows and Linux there are no traffic lights, and the app menu
          stands here instead, centred over the glyphs below it. */}
      {menuSlot ? (
        <div className={`chrome-bar ${TITLE_BAR_HEIGHT} flex shrink-0 items-center justify-center`}>{menuSlot}</div>
      ) : (
        <div aria-hidden="true" className={`chrome-bar ${TITLE_BAR_HEIGHT} shrink-0`} />
      )}
      {/* The divider between the rail and the sidebar (owner ruling
          2026-12-04). It is a positioned strip rather than a border, because it
          starts level with the top of New chat (RAIL_DIVIDER_TOP_PX): above
          it, the title strip with the window's buttons is one surface, and the
          traffic lights, which are wider than the rail, never have a line
          drawn through them. With the sidebar hidden, the rail stands on the
          chat's own ground, so there is nothing to divide and no line is drawn
          (owner ruling 2026-12-18). */}
      {besideChat ? null : (
        <div
          aria-hidden="true"
          data-rail-divider=""
          className="pointer-events-none absolute bottom-0 right-0 w-px bg-[color:var(--border-subtle)]"
          style={{ top: RAIL_DIVIDER_TOP_PX }}
        />
      )}
      <div className="flex flex-col items-center gap-1.5 px-2 pt-1">
        <RailGlyph
          label={copy.workspace.appRail.home}
          current="section"
          active={section === 'home'}
          badge={badges?.home}
          peek={homePeek}
          onClick={() => onSelectSection('home')}
        >
          <HomeGlyph className="icon-lg" />
        </RailGlyph>
        {surfaces.map((surface) => (
          <RailGlyph
            key={surface.id}
            label={surface.label}
            current="surface"
            active={activeGlobalSurface === surface.id}
            badge={badges?.[surface.id]}
            onClick={() => onOpenSurface(surface)}
          >
            <surface.Icon className="icon-lg" />
          </RailGlyph>
        ))}
        <RailGlyph
          label={copy.workspace.appRail.extensions}
          current="section"
          active={section === 'extensions'}
          badge={badges?.extensions}
          onClick={() => onSelectSection('extensions')}
        >
          <ExtensionsGlyph className="icon-lg" />
        </RailGlyph>
        {botsSlot}
      </div>
      {/* The extensions' doors, below the app's own glyphs. This is the part
          of the rail that gives way: it takes the height left between Dog bots and
          the foot and scrolls when its glyphs need more, so the foot always
          stays on the window. It draws no scroll bar in a column this narrow
          (`strip-scroll`). The column stays a drag region where it is empty;
          the list of glyphs opts out, so a wheel over it scrolls. */}
      <div data-rail-doors="" className="strip-scroll min-h-0 flex-1 overflow-y-auto">
        {doors.length > 0 ? (
          <div className="app-no-drag flex flex-col items-center gap-1.5 px-2 pb-1.5 pt-1.5">
            {doors.map((door) => (
              <RailDoorGlyph
                key={door.id}
                door={door}
                active={activeGlobalSurface === door.id}
                badge={badges?.[door.id]}
                peek={doorPeek}
                onOpen={onOpenSurface}
              />
            ))}
          </div>
        ) : null}
      </div>
      {accountSlot}
    </nav>
  )
}

// A door's glyph. It brings the door's list out beside the rail only once the
// door has set one (door-nav.ts remembers the last one across restarts): a
// door with nothing to list keeps its tooltip, and a press opens it.
function RailDoorGlyph({
  door,
  active,
  badge,
  peek,
  onOpen,
}: {
  door: RailSurface
  active: boolean
  badge?: RailBadge | null
  peek?: (doorId: string) => RailPeek
  onOpen: (surface: RailSurface) => void
}) {
  const hasNav = useDoorHasNav(door.id)
  return (
    <RailGlyph
      label={door.label}
      current="surface"
      active={active}
      badge={badge}
      {...(peek && hasNav ? { peek: peek(door.id) } : {})}
      onClick={() => onOpen(door)}
    >
      <door.Icon className="icon-lg" />
    </RailGlyph>
  )
}
