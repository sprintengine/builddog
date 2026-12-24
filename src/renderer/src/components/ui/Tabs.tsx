import React, { useId } from 'react'
import { AGENT_TAB_CLASS, AGENT_TAB_RING_CLASS, AgentPill } from './AgentPresence'
import { Badge } from './Badge'
import { Tooltip } from './Tooltip'
import { FOCUS_RING_CLASS, FOCUS_RING_INSET_CLASS } from './tokens'
import { useFadingScroll } from './useFadingScroll'
import { copy } from '../../../../shared/copy'

export type TabItem<T extends string = string> = {
  id: T
  label: string
  /** Optional canonical count rendered next to the label. */
  count?: number | string
  /** Optional leading icon. Pass a node (e.g. <InboxIcon />) or a render
   *  function that receives a className. */
  icon?: React.ReactNode | ((props: { className?: string }) => React.ReactNode)
  disabled?: boolean
  /** Accessible name of the tab's close affordance ("Close Files"). Rendered
   *  only when the strip also has `onCloseItem`; a tab without one cannot be
   *  closed from the strip. */
  closeLabel?: string
  /** Hover/focus text on an `iconOnly` strip; defaults to `label`. This is
   *  where a count the glyph cannot show belongs ("Log \u00b7 3,057 commits"):
   *  an icon-only tab draws no `count`, so anything the number has to say has
   *  to be said here. */
  tooltip?: string
  /** The tab's accessible name, when the words on it are not the whole of what
   *  it says. A labelled tab that also draws a state glyph is the case: the
   *  glyph is `aria-hidden`, so without this the state exists for the eye and
   *  for nobody else ("anthropics/skills — update available"). */
  ariaLabel?: string
  /**
   * News waiting INSIDE this tab, as the kit's corner counter docked on the
   * tab's top-right — the same unread pip the app rail's squares and the
   * Extensions drawer's rows wear, so "there is something here" is one drawing
   * wherever the product says it (owner, 2026-09-10).
   *
   * It is not `count`. `count` is how many things this tab holds and rides
   * beside the label in the reading line; this is how many of them want the
   * person, and it sits above the words because it is not part of them.
   * Undefined or 0 draws nothing: a badge reading "0" is a badge spent saying
   * there is no news.
   */
  badgeCount?: number
  /** What the corner count is, with the tab in it ("Plugins: 3 updates"). A
   *  bare number docked on a word is not a sentence, so the badge is always
   *  named — never `decorative`, because nothing else on the tab says this. */
  badgeLabel?: string
  /**
   * An agent is using what this tab shows right now: driving its page, drawing
   * on its board, editing its file. The tab is outlined in the agent violet and
   * wears an "Agent" pill after its label, the same violet and pill a Files
   * tree row an agent is in wears, so "an agent is here" reads as one thing
   * across the app. Say it in `ariaLabel` too; the pill is drawn for the eye.
   */
  agent?: boolean
  /**
   * A document tab with unsaved edits (a file in an editor). On a closable
   * strip its close glyph gives way to the unsaved mark, named by
   * `modifiedLabel`: a tab whose edits would be lost is not closed by one click
   * in the strip, so it is saved, or closed from wherever asks first.
   */
  modified?: boolean
  /** The unsaved mark's accessible name ("Unsaved changes"). */
  modifiedLabel?: string
}

type TabsProps<T extends string = string> = {
  /** Required accessible name for the tablist. */
  ariaLabel: string
  items: TabItem<T>[]
  value: T
  onChange: (id: T) => void
  /** Stable id prefix; auto-generated when not supplied. */
  idPrefix?: string
  className?: string
  /** Omit the built-in bottom hairline so a parent container can own the row
   *  border (needed when the tab row hosts trailing inline controls). A
   *  borderless strip sits where its band centres it. */
  borderless?: boolean
  /** Closable strips (the workspace pane): a close glyph revealed on hover and
   *  focus sits in each closable tab's trailing padding. It is a sibling of the
   *  tab button, not a child — a button inside a button is invalid — and stays
   *  out of the tab order, so the strip remains one tab stop; keyboard closing
   *  is the host's shortcut. */
  onCloseItem?: (id: T) => void
  /** Middle-click and the like on a tab. */
  onItemAuxClick?: (id: T, event: React.MouseEvent<HTMLButtonElement>) => void
  onItemContextMenu?: (id: T, event: React.MouseEvent<HTMLButtonElement>) => void
  /** Glyph-only strip: each tab renders its `icon` alone, `label` becomes the
   *  accessible name, and `tooltip ?? label` shows on hover and focus. For a
   *  strip whose choices have settled glyphs and whose band cannot spend the
   *  width on words — the Git view strip riding the panel's own chrome row.
   *  Every item MUST carry an `icon`; a labelless tab with no glyph is a blank
   *  button. */
  iconOnly?: boolean
}

export function Tabs<T extends string = string>({
  ariaLabel,
  items,
  value,
  onChange,
  idPrefix,
  className,
  borderless,
  onCloseItem,
  onItemAuxClick,
  onItemContextMenu,
  iconOnly = false,
}: TabsProps<T>) {
  const fallbackPrefix = useId()
  const prefix = idPrefix ?? fallbackPrefix

  // Arrow keys and Home/End select, and carry focus to the tab they select.
  // Disabled tabs are skipped.
  const onKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'))
    const current = tabs.indexOf(event.target as HTMLButtonElement)
    if (current === -1) return
    let next: number
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    else return
    event.preventDefault()
    const item = items.find((each) => each.id === tabs[next].dataset.tabId)
    if (item) onChange(item.id)
    tabs[next].focus()
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKey}
      className={[
        // The fanned-out pills' own gap, so a strip that is always out reads as
        // the strip that folds does when it comes forward.
        'flex items-center gap-1',
        // Off the row's hairline: a raised pill stood on a line reads as sitting
        // in it, and the line is the row's, not the tab's. `border.subtle`: the
        // strip is chrome over a pane, and a rule at `border.default` there
        // outweighed the pane's own edge.
        borderless ? '' : 'border-b border-[color:var(--border-subtle)] py-1',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {items.map((item) => {
        const selected = item.id === value
        const tabId = `${prefix}-tab-${item.id}`
        const panelId = `${prefix}-panel-${item.id}`
        // 16px on an icon-only strip (the toolbar step), 13px beside a label
        // (the inline step) — the ramp's two answers to "is this glyph the
        // control, or a mark next to the word that is".
        const iconClass = iconOnly ? 'size-icon-sm shrink-0' : 'size-icon-xs shrink-0'
        const iconNode = typeof item.icon === 'function' ? item.icon({ className: iconClass }) : item.icon
        const closable = Boolean(onCloseItem && item.closeLabel)
        // An icon-only strip draws no badge: its pill is 30px wide with no
        // room to dock one clear of the glyph, and the tooltip is where that
        // strip already puts what the glyph cannot show. A closable tab draws
        // none either — its trailing padding is already spoken for by the close
        // glyph, and two things docked in one corner is neither of them.
        const badged = !iconOnly && !closable && typeof item.badgeCount === 'number' && item.badgeCount > 0
        const tab = (
          <button
            key={closable ? undefined : item.id}
            id={tabId}
            role="tab"
            type="button"
            data-tab-id={item.id}
            aria-selected={selected}
            aria-controls={panelId}
            // The glyph carries no words, so the name comes from the label the
            // tooltip is also showing — one name, two renderings. A labelled tab
            // names itself, unless it draws something the label does not say.
            //
            // A badged tab is one of those. The counter is a named live region
            // (it has to be — the number moves while the reader is elsewhere),
            // and a named child inside a button lands in the button's own
            // name-from-contents: the tab announced as "Studio: 3 updates
            // available Studio 10". An explicit name wins over name-from-
            // contents, so the tab says its piece once and the counter keeps
            // announcing changes on its own.
            aria-label={
              item.ariaLabel ??
              (badged
                ? (item.badgeLabel ?? copy.ui.tabs.waiting(item.label, item.badgeCount))
                : iconOnly
                  ? item.label
                  : undefined)
            }
            disabled={item.disabled}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              if (!item.disabled) onChange(item.id)
            }}
            // A strip that acts on a middle-click owns that button's release
            // too: left alone, Chromium on Linux pastes the primary selection
            // into the focused field (the composer) as the tab closes.
            onMouseUp={
              onItemAuxClick
                ? (event) => {
                    if (event.button === 1) event.preventDefault()
                  }
                : undefined
            }
            onAuxClick={onItemAuxClick ? (event) => onItemAuxClick(item.id, event) : undefined}
            onContextMenu={onItemContextMenu ? (event) => onItemContextMenu(item.id, event) : undefined}
            className={[
              // `shrink-0 whitespace-nowrap`: a tab row in a narrow panel scrolls
              // inside its own overflow container rather than compressing its
              // labels — a flex child otherwise shrinks to fit its parent.
              //
              // `tab-pill` is the tab's whole look, one rule in index.css beside
              // the workspace strips' (owner ruling 2026-11-09): every tab in the
              // app is this pill. A sibling of the height, not a part of it:
              // the row around a tab decides how much of the pill's height it
              // can give, and the kit's strips all give `control.xs`.
              'tab-pill relative inline-flex h-control-xs shrink-0 items-center gap-1.5 whitespace-nowrap text-meta',
              // Icon-only tabs are a short pill around the glyph: wider than
              // tall, so it stays a pill and not a disc, and the label's inline
              // padding around a 16px glyph would read as a gap, not a tab.
              //
              // The inline padding is emitted per SIDE whenever a trailing
              // reservation follows. `px-3` next to `pr-8` is two utilities
              // setting the same edge, and which one wins is decided by
              // stylesheet order, not by this list. The app's own sheet sorts
              // `pr-8` last, but a module's stylesheet is injected after it and
              // re-declares the utilities that module uses in the same layer —
              // with `px-3` among them the shorthand won, the reserved 32px
              // collapsed to 12, and the close glyph was drawn on top of the
              // last letters of the label. Two utilities that never share an
              // edge cannot be reordered into a bug.
              iconOnly ? 'w-control-sm justify-center px-0' : closable || badged ? 'pl-3' : 'px-3',
              'transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              // The close glyph sits in this reserved trailing padding, so
              // revealing it never reflows the label. A closable tab is a
              // document tab (a page title, a file), so it also caps its
              // width and truncates rather than letting one title own the row.
              closable ? 'max-w-[220px] pr-8' : '',
              // The pill's own fill is what selection is, so the selected tab
              // takes the violet outline alone: two fills on one element are
              // decided by stylesheet order, not by intent.
              item.agent ? (selected ? AGENT_TAB_RING_CLASS : AGENT_TAB_CLASS) : '',
              // The corner count sits in reserved trailing padding rather than
              // overhanging the tab's box: this strip scrolls inside an
              // `overflow-x` container, which clips anything hanging past the
              // edge.
              badged ? 'pr-6' : '',
              selected ? 'tab-pill--selected' : '',
              FOCUS_RING_CLASS,
            ].join(' ')}
          >
            {badged ? (
              // Docked by this strip rather than by the badge's own `corner`
              // mode: `corner` hangs the counter 4px outside its trigger, and
              // outside this trigger is the scroll container's clip. It sits in
              // the trailing padding reserved above instead — the same top-right
              // corner, drawn where it survives. No keyline either: `corner`'s
              // ring exists to lift the badge off the glyph it covers, and this
              // one covers nothing but the band.
              <span className="absolute right-1 top-0.5 inline-flex">
                <Badge
                  tone="accent"
                  count={item.badgeCount as number}
                  max={99}
                  ariaLabel={item.badgeLabel ?? copy.ui.tabs.waiting(item.label, item.badgeCount)}
                />
              </span>
            ) : null}
            {iconNode ? (
              <span aria-hidden="true" className="inline-flex">
                {iconNode}
              </span>
            ) : null}
            {iconOnly ? null : (
              <>
                <span className={closable ? 'min-w-0 truncate' : undefined}>{item.label}</span>
                {item.count !== undefined ? (
                  <span className="tabular-nums text-micro text-[color:var(--text-muted)]">{item.count}</span>
                ) : null}
                {item.agent ? <AgentPill /> : null}
              </>
            )}
          </button>
        )
        if (iconOnly) {
          return (
            <Tooltip key={item.id} content={item.tooltip ?? item.label} placement="bottom">
              {tab}
            </Tooltip>
          )
        }
        if (!closable) return tab
        if (item.modified)
          return (
            <span key={item.id} className="group/tab relative inline-flex shrink-0">
              {tab}
              <span
                role="img"
                aria-label={item.modifiedLabel}
                className="pointer-events-none absolute right-2 top-1/2 inline-flex size-icon-sm -translate-y-1/2 items-center justify-center text-[color:var(--tone-warn)]"
              >
                •
              </span>
            </span>
          )
        return (
          <span key={item.id} className="group/tab relative inline-flex shrink-0">
            {tab}
            <button
              type="button"
              tabIndex={-1}
              aria-label={item.closeLabel}
              onClick={(event) => {
                event.stopPropagation()
                onCloseItem?.(item.id)
              }}
              className={[
                'absolute right-2 top-1/2 inline-flex size-icon-sm -translate-y-1/2 items-center justify-center rounded-full',
                'text-[color:var(--text-muted)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-strong)]',
                selected ? 'opacity-100' : 'opacity-0 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100',
                FOCUS_RING_CLASS,
              ].join(' ')}
            >
              <svg viewBox="0 0 16 16" fill="none" className="icon-xs" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </span>
        )
      })}
    </div>
  )
}

type TabsScrollerProps = {
  children: React.ReactNode
  /** Classes on the scroll container itself (sizing, alignment). */
  className?: string
}

/**
 * The overflow container a tab strip lives in when it can outgrow its band.
 *
 * Three rules, and each is a thing the plain `overflow-x-auto` it replaces got
 * wrong on a 36px strip:
 *
 * - **No scrollbar, ever.** A 10px bar under the tabs is a second horizontal
 *   line in a band that already has one, and it eats a third of the row.
 * - **The overflow says so itself.** Each edge with content past it fades to
 *   transparent, so a clipped tab reads as "there is more this way" rather than
 *   as a tab that has been cut in half.
 * - **A plain vertical wheel scrolls it.** A horizontal row has no vertical
 *   axis to spend the gesture on, and the wheel over a strip of tabs is the
 *   gesture people actually make. Wired natively (not via React's passive
 *   `onWheel`) so the gesture can be claimed instead of also scrolling an
 *   ancestor.
 */
export function TabsScroller({ children, className }: TabsScrollerProps) {
  const { ref, className: fadeClass } = useFadingScroll<HTMLDivElement>([children], { claimWheel: true })
  return (
    <div
      ref={ref}
      className={[
        // The inline padding is the room a pill's shadow and focus ring need
        // past its edge inside a clip that would otherwise cut them off.
        'strip-scroll overflow-x-auto overflow-y-hidden px-1',
        fadeClass,
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  )
}

type TabPanelProps = {
  /** Stable id prefix matching the parent Tabs. */
  idPrefix: string
  tabId: string
  active: boolean
  children: React.ReactNode
  className?: string
  ref?: React.Ref<HTMLDivElement>
}

export function TabPanel({ idPrefix, tabId, active, children, className, ref }: TabPanelProps) {
  if (!active) return null
  return (
    <div
      ref={ref}
      role="tabpanel"
      id={`${idPrefix}-panel-${tabId}`}
      aria-labelledby={`${idPrefix}-tab-${tabId}`}
      // The panel is a focusable scroll container, so it is a tab stop and needs
      // a signal that the keyboard is driving the region. Without this it falls
      // back to Chromium's UA outline — the one treatment the design system
      // cannot theme. Inset, as the door listboxes already do, because the
      // indicator sits at the edge of a scrolling region.
      className={[className ?? '', FOCUS_RING_INSET_CLASS].filter(Boolean).join(' ')}
      tabIndex={0}
    >
      {children}
    </div>
  )
}
