import React, { useEffect, useRef, type JSX } from 'react'
import { createPortal } from 'react-dom'

import { IconButton } from '../../ui'
import { SIDEBAR_DEFAULT_WIDTH } from '../sidebarWidth'
import { useContextRailSlot } from './contextRail'
import { useGlobalSurfaceBarSlot } from './surfaceBarSlot'
import { copy } from '../../../../../shared/copy'

// The shared frame for door-routed full-page surfaces (global-surfaces epic
// 1704, mockup §1/§2 anatomy): a surface bar (the surface's name), an
// optional attention strip, and a body of an optional internal list rail beside a full-width canvas. It owns only layout, the token surface,
// and the region landmark — every surface (Design, Automations, Reviews)
// supplies its own bar content, rail, and canvas. The rail belongs to the
// surface, never the app sidebar.
//
// Slots are optional so a surface can adopt the anatomy incrementally: a
// tenant may render canvas-only while its board keeps its own header, and lift
// its bar and rail into these slots later. This is not a modal — it fills the
// card region as a page — so it carries no scrim and no focus trap.
//
// Both chrome slots LIFT into the app shell when the host offers a destination:
// the bar into the top strip, and the rail into the app sidebar's own
// column, replacing the workspaces rail for as long as the surface is open. A
// surface writes its bar and rail once and does not know which host it got.

// The bar is the door's NAME and nothing else. It rides the app's one top
// strip, beside the window's own controls, so a page's filters, switches and
// buttons go in the page itself and have no slot here (owner ruling
// 2026-12-22). A status chip ("Draft",
// "In progress", "2 ready to launch") and a counts line ("318 in marketplace ·
// 1 installed") both restate what the page under them already shows, which is
// why neither has a slot any more: state belongs to the thing that has the
// state, not to the title of the room it is in.
export type GlobalSurfaceBar = {
  /** The surface name. Rendered as the page-region heading. */
  title: React.ReactNode
  /**
   * The page inside the surface, for a surface whose rail picks pages
   * (Settings). The bar then reads as a breadcrumb — "Settings › General" —
   * and the page does not open on a second big title of its own: one name per
   * band, and the band is the bar.
   */
  crumb?: string
}

// The bar's name, with the page as a breadcrumb when there is one. The surface
// name steps back to muted ink once a page follows it: the page is what the
// person is looking at, and the surface is where it lives.
function BarTitle({
  title,
  crumb,
  className,
}: {
  title: React.ReactNode
  crumb?: string
  className: string
}): JSX.Element {
  if (!crumb) return <h2 className={`truncate text-[color:var(--text-strong)] ${className}`}>{title}</h2>
  return (
    <h2 className={`flex min-w-0 items-baseline gap-2 ${className}`}>
      <span className="shrink-0 text-[color:var(--text-muted)]">{title}</span>
      <span aria-hidden="true" className="shrink-0 text-[color:var(--text-disabled)]">
        ›
      </span>
      <span className="truncate text-[color:var(--text-strong)]">{crumb}</span>
    </h2>
  )
}

export type GlobalSurfaceShellProps = {
  /** Accessible name for the surface region landmark, e.g. "Design". */
  ariaLabel: string
  /** The surface bar. Omit for a canvas-only surface that self-chromes. */
  bar?: GlobalSurfaceBar
  /** Internal list rail left of the canvas; optional. */
  rail?: React.ReactNode
  /**
   * Back affordance for the surface bar (mockup #view-doors). When `canGoBack`
   * is true the bar shows a leading chevron that invokes `onBack` — leaving the
   * door. Omit for a surface with nowhere to go back to; surfaces derive both
   * from `useSurfaceBackNav`.
   *
   * Rendered by BOTH hosts, inline and lifted. It used to be suppressed whenever
   * the host took the surface's rail, on the grounds that the rail's pinned
   * `Back` row was the one way out — but every door in the product
   * hands over a rail, so the suppression was total: the chevron never rendered
   * and the only exit sat at the bottom-left of a scrolling column, the last
   * place the eye goes and the furthest point from the title of the thing it
   * leaves. The chevron is back, glued to the door's name, and the rail row is
   * gone with it. Still ONE affordance, just the one that reads.
   */
  onBack?: () => void
  canGoBack?: boolean
  /** `clear` paints no ground, for a page that brings a picture of its own to the card's edges. */
  ground?: 'surface' | 'clear'
  /** The full-width canvas. */
  children: React.ReactNode
}

export function GlobalSurfaceShell({
  ariaLabel,
  bar,
  rail,
  onBack,
  canGoBack,
  ground = 'surface',
  children,
}: GlobalSurfaceShellProps): JSX.Element {
  // When a lift target is provided the bar rides the app's top strip instead of a
  // second row here; `liftBar` stays true even while `el` is momentarily null so
  // the inline bar never flashes in during the settle.
  const barSlot = useGlobalSurfaceBarSlot()
  const liftBar = barSlot !== null
  // Item 1993: a host that replaces its rail takes this surface's rail into the
  // app sidebar's own column. Same settle rule as the bar, and the same reason:
  // the inline aside must never flash in. The rail no longer owns `Back` — that
  // is the bar chevron's job on either host.
  const railSlot = useContextRailSlot()
  const liftRail = railSlot !== null
  const hasRail = Boolean(rail)
  const onRailPresence = railSlot?.onRailPresence
  // Tell the host whether there is a rail to take. Every door DECLARES one in
  // every load state, so this is true for the whole of a door's visit; a
  // surface that genuinely brings none replaces nothing (the host keeps its own
  // rail) and therefore keeps its bar chevron — otherwise it would be a page
  // with no way out at all.
  useEffect(() => {
    if (!onRailPresence) return undefined
    onRailPresence(hasRail)
    return () => onRailPresence(false)
  }, [onRailPresence, hasRail])
  const showBack = Boolean(canGoBack && onBack)
  // Keyboard focus follows the surface that just mounted, but only when the
  // click that opened it left focus nowhere. A tile on the Extensions home
  // unmounts with the page it is on, so its click dropped focus to `<body>` and
  // the next Tab restarted at the top of the window; a drawer row survives its
  // own click and keeps focus, which is why it never showed the same fault. The
  // region is a `tabIndex={-1}` landmark, so this is a programmatic focus that
  // never draws a ring and never steals focus from a control the person moved
  // to themselves.
  const regionRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const active = document.activeElement
    if (active && active !== document.body) return
    regionRef.current?.focus({ preventScroll: true })
  }, [ariaLabel])
  return (
    <section
      ref={regionRef}
      tabIndex={-1}
      aria-label={ariaLabel}
      className={`flex h-full min-h-0 w-full flex-col outline-none ${
        ground === 'clear' ? '' : 'overflow-hidden bg-[color:var(--bg-surface)]'
      }`}
    >
      {bar && !liftBar ? (
        <div className="flex h-[36px] shrink-0 items-center gap-2.5 border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3">
          {showBack && onBack ? <BarBackChevron onBack={onBack} /> : null}
          <BarTitle title={bar.title} crumb={bar.crumb} className="text-body font-semibold" />
        </div>
      ) : null}
      {bar && liftBar && barSlot.el
        ? createPortal(
            // A leading back chevron appears when the door has somewhere to go
            // back to; the title truncates.
            <div className="contents">
              {showBack && onBack ? <BarBackChevron onBack={onBack} inGutter /> : null}
              <BarTitle title={bar.title} crumb={bar.crumb} className="text-body font-semibold" />
            </div>,
            barSlot.el,
          )
        : null}
      {rail && liftRail && railSlot.el ? createPortal(<div className="contents">{rail}</div>, railSlot.el) : null}
      <div className="flex min-h-0 flex-1">
        {rail && !liftRail ? (
          <aside
            aria-label={copy.workspace.globalSurface.globalSurfaceShell.list(ariaLabel)}
            // The sidebar's DEFAULT width, deliberately — not the person's
            // current one. When the host lifts a surface's rail into the app
            // sidebar the rail IS that column and wears whatever
            // width it was dragged to. This aside is the other case: a second
            // column, inside the card region, standing BESIDE the sidebar
            // rather than replacing it (`railPlacement: 'inline'`). Tying it to
            // the live `sidebarWidth` would make a door's own rail jump every
            // time the unrelated column next to it was dragged. So it takes the
            // scale's number from the same constant — which is still what
            // retired the second, unrelated `w-[224px]` that made a door two
            // rails wide. It scrolls and insets nothing: the rail owns both, so
            // its create/search head can sit outside the scrollport and paint no
            // ground of its own.
            style={{ width: SIDEBAR_DEFAULT_WIDTH }}
            className="flex min-h-0 shrink-0 flex-col border-r border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)]"
          >
            {rail}
          </aside>
        ) : null}
        <div className={`min-h-0 min-w-0 flex-1 ${ground === 'clear' ? '' : 'overflow-hidden'}`}>{children}</div>
      </div>
    </section>
  )
}

// The bar-slot back chevron (mockup #view-doors): a compact ghost affordance that
// leaves the door. It is the door's ONE exit, and Escape is its keyboard twin.
//
// `inGutter` is optical alignment, not a nudge. The lifted bar slot indents by the
// 20px door gutter so the door's name shares a vertical line with the content
// under it (WorkspaceBand). A chevron placed at that line would push the title
// off it and put a 24px button's worth of padding where 20px was measured, so the
// button hangs 8px back instead: its glyph — inset ~7px inside the box — lands on
// the gutter line, and the LEADING EDGE OF THE BAR keeps the alignment the title
// used to keep alone. The inline fallback bar has no gutter to align to, so it
// takes the plain box.
// The kit's `IconButton` (26px, the one icon-button size) rather than a hand
// 24px box: the chevron used to be the only icon control in the strip at its
// own size, radius and hover recipe.
function BarBackChevron({ onBack, inGutter = false }: { onBack: () => void; inGutter?: boolean }): JSX.Element {
  return (
    <IconButton
      onClick={onBack}
      aria-label={copy.workspace.globalSurface.globalSurfaceShell.back}
      className={`shrink-0 ${inGutter ? '-ml-2' : ''}`}
    >
      <svg viewBox="0 0 16 16" fill="none" className="icon-md" aria-hidden="true">
        <path
          d="M10 3.5 5.5 8l4.5 4.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </IconButton>
  )
}
