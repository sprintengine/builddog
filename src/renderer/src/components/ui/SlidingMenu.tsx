import React from 'react'

import { IconButton } from './Buttons'
import { DescribedMenuItem, MenuItem } from './ContextMenu'
import { copy } from '../../../../shared/copy'

// A menu with pages (design-system/components/sliding-menu, owner ruling
// 2026-12-03): a row with › slides the menu to the next page, the back arrow at
// the head of that page and Escape slide it back, the menu takes each page's
// height (and its width, where a page names one), and a final choice applies
// and closes it with no Save. It is the one menu for every choice that leads
// to another choice, because a flyout that
// opens sideways has nowhere to go at phone width, and a menu that opens a
// second menu beside itself reads as two menus.
//
// It is the LIST layer only. The surface is the host's: a `Popover` with
// `popupRole="menu"` and `MENU_LIST_CLASS`, like any other menu, so the chrome,
// the outside click and the Escape that closes the whole menu at its first page
// stay where every menu has them. What this adds is the stack of pages:
//
//   - every page stays mounted while it is on the stack, side by side on one
//     track that slides by a page width, and every page but the one in view is
//     `inert` (out of the tab order, the pointer and the accessibility tree);
//   - a page beyond the first is a `group` named by its title, so moving focus
//     into it is what announces it;
//   - focus moves to the new page's first row when it slides in, and back to
//     the row that opened it when it slides out;
//   - Escape and ArrowLeft go back a page before the host's Escape closes the
//     menu; ArrowRight on a row with › opens its page; ArrowUp, ArrowDown, Home
//     and End rove the page in view only.
//
// Three levels at most (the menu, a page, and a page from that page). A fourth
// is refused: a choice that deep is a card, not a menu.

/** The menu and two pages under it. */
export const SLIDING_MENU_MAX_DEPTH = 3

export type SlidingMenuPage = {
  /** The page's head, beside the back arrow, and the name it is announced by. */
  title: string
  /** The head's glyph; size and colour stay with the caller's node. */
  icon?: React.ReactNode
  /** The page's rows. */
  content: React.ReactNode
  /**
   * The page's width in pixels, where it needs another width than the menu's
   * first page (a list whose rows carry buttons). The menu takes it as the page
   * slides in, as it takes the page's height. Absent, the page keeps the width
   * the menu has.
   */
  width?: number
}

type SlidingMenuApi = {
  /** Slide to page `id`. `opener` is the row focus returns to when it slides back. */
  open: (id: string, opener?: HTMLElement | null) => void
  /** Slide back a page; does nothing on the first. */
  back: () => void
  /** How many pages are on the stack, the first included. */
  depth: number
  /** Whether page `id` is on the stack (the row that opened it is then expanded). */
  isOpen: (id: string) => boolean
  /**
   * Whether a row on page `fromIndex` (0 for the first) can slide to page `id`:
   * the page exists, and it would not be a fourth level.
   */
  canOpen: (id: string, fromIndex: number) => boolean
}

// Outside a sliding menu there is one page and nowhere to slide: a row that
// slides is then a row that stays where it is.
const SlidingMenuContext = React.createContext<SlidingMenuApi>({
  open: () => undefined,
  back: () => undefined,
  depth: 1,
  isOpen: () => false,
  canOpen: () => false,
})

// Which page a row is on, so a row on the last level does not offer a page.
const SlidingMenuPageIndex = React.createContext(0)

/** The enclosing sliding menu, for a row that slides or a page that goes back by itself. */
export function useSlidingMenu(): SlidingMenuApi {
  return React.useContext(SlidingMenuContext)
}

export type SlidingMenuProps = {
  /** The first page: the menu's own rows. It has no head; the surface's name is its name. */
  root: React.ReactNode
  /** The page with this id, or null when there is none: a row that slides to it then stays where it is. */
  page: (id: string) => SlidingMenuPage | null
  /**
   * Open at a deeper page, the pages under the first in order: a chip that opens
   * the "+" menu at its Knowledge base page passes `['knowledge']`. Each still
   * has its back arrow. Read when the menu mounts.
   */
  initialPath?: readonly string[]
  /**
   * The first page's width in pixels, for a menu whose pages are not all one
   * width: the menu then takes each page's width as it slides, as it takes its
   * height. Absent, the surface's own width holds for every page.
   */
  width?: number
}

type StackEntry = { id: string; key: number; opener: HTMLElement | null }
type LeavingEntry = StackEntry & { position: number }

// A page never runs wider than the window, less the 8px that a surface keeps
// from each edge and its 1px border on each side: a phone's width is narrower
// than a page that lists machines.
const WINDOW_MARGIN_PX = 18

/** The viewport's width for `px`, held inside the window. */
function widthWithinWindow(px: number): string {
  return `min(${px}px, calc(100vw - ${WINDOW_MARGIN_PX}px))`
}

// Long enough for the slide to finish before the page it left is unmounted.
// The slide reads `--motion-deliberate` (260ms); a reduced-motion setting
// drops the transition, and the page then goes a moment later, unseen.
const LEAVING_PAGE_MS = 320

const PAGE_ATTR = 'data-sliding-menu-page'
// not-copy: keyboard event key names, which code compares and no person reads.
const ROVE_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End'])

function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
  )
}

/** The enabled rows of one page, not of a page nested in it. */
function rowsOf(page: HTMLElement): HTMLElement[] {
  return Array.from(page.querySelectorAll<HTMLElement>('[data-menu-item="true"]:not([disabled])')).filter(
    (row) => row.closest(`[${PAGE_ATTR}]`) === page,
  )
}

function focusQuietly(target: HTMLElement): void {
  // Without `preventScroll` the browser scrolls the clipped viewport sideways to
  // bring a row on a page still sliding in into view, and the track then sits
  // half a page off. The surface's own scroll, when the window is too short for
  // the menu, is still owed the row: that one is vertical, and done here.
  target.focus({ preventScroll: true })
  revealVertically(target)
}

function revealVertically(target: HTMLElement): void {
  for (let box = target.parentElement; box; box = box.parentElement) {
    const overflow = getComputedStyle(box).overflowY
    if ((overflow !== 'auto' && overflow !== 'scroll') || box.scrollHeight <= box.clientHeight) continue
    const row = target.getBoundingClientRect()
    const frame = box.getBoundingClientRect()
    if (row.top < frame.top) box.scrollTop -= frame.top - row.top
    else if (row.bottom > frame.bottom) box.scrollTop += row.bottom - frame.bottom
    return
  }
}

/**
 * Where focus lands on the page in view: a field the page marks with
 * `data-sliding-menu-autofocus` (a search), else the row carrying the value in
 * force, else the first row that is not the back arrow.
 */
function focusPage(page: HTMLElement): void {
  const marked = page.querySelector<HTMLElement>('[data-sliding-menu-autofocus]')
  if (marked && marked.closest(`[${PAGE_ATTR}]`) === page) {
    focusQuietly(marked)
    return
  }
  const rows = rowsOf(page)
  const target =
    rows.find((row) => row.getAttribute('aria-checked') === 'true') ??
    rows.find((row) => row.dataset.slidingMenuBack !== 'true') ??
    rows[0]
  if (target) focusQuietly(target)
}

/**
 * For the host's `Popover` `onOpenAutoFocus`: focus the page in view, the way
 * the menu moves focus as it slides. Stable, so the popover runs it once.
 */
export function focusSlidingMenu(surface: HTMLElement): void {
  const page = surface.querySelector<HTMLElement>(`[${PAGE_ATTR}][data-active="true"]`)
  if (page) focusPage(page)
}

export function SlidingMenu({ root, page, initialPath, width }: SlidingMenuProps): React.JSX.Element {
  const nextKey = React.useRef(0)
  const makeEntry = (id: string, opener: HTMLElement | null): StackEntry => ({ id, key: nextKey.current++, opener })
  const pageRef = React.useRef(page)
  pageRef.current = page
  const [stack, setStack] = React.useState<StackEntry[]>(() => [
    makeEntry('', null),
    ...(initialPath ?? [])
      .filter((id) => page(id) !== null)
      .slice(0, SLIDING_MENU_MAX_DEPTH - 1)
      .map((id) => makeEntry(id, null)),
  ])
  // The pages that just slid out, kept on the track until their slide is over.
  const [leaving, setLeaving] = React.useState<LeavingEntry[]>([])
  const leavingTimers = React.useRef(new Set<number>())
  const [height, setHeight] = React.useState<number | null>(null)
  // No slide on the first paint, including one that opens at a deeper page.
  const [animated, setAnimated] = React.useState(false)
  const activePageRef = React.useRef<HTMLDivElement | null>(null)
  // What to focus once the page in view has changed and is no longer inert.
  const pendingFocus = React.useRef<HTMLElement | 'page' | null>(null)
  const stackRef = React.useRef(stack)
  stackRef.current = stack

  const open = React.useCallback((id: string, opener?: HTMLElement | null) => {
    const current = stackRef.current
    if (current.length >= SLIDING_MENU_MAX_DEPTH || pageRef.current(id) === null) return
    pendingFocus.current = 'page'
    setLeaving([])
    setStack([...current, { id, key: nextKey.current++, opener: opener ?? null }])
  }, [])

  const back = React.useCallback(() => {
    const current = stackRef.current
    if (current.length < 2) return
    const top = current[current.length - 1]
    pendingFocus.current = top.opener ?? 'page'
    setLeaving((pages) => [...pages, { ...top, position: current.length - 1 }])
    // Each page that slid out goes on its own clock, so a second back during the
    // first slide does not pull the first page off the track half way.
    const timer = window.setTimeout(() => {
      leavingTimers.current.delete(timer)
      setLeaving((pages) => pages.filter((entry) => entry.key !== top.key))
    }, LEAVING_PAGE_MS)
    leavingTimers.current.add(timer)
    setStack(current.slice(0, -1))
  }, [])

  React.useEffect(() => {
    const timers = leavingTimers.current
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [])

  // A page on the stack that the host no longer has (the list behind it went
  // away while it was open) would leave a blank menu with no way back. The
  // menu goes back to the page above it instead, and focus to the row that
  // opened it.
  const gone = stack.findIndex((entry, index) => index > 0 && page(entry.id) === null)
  React.useLayoutEffect(() => {
    if (gone < 1) return
    const current = stackRef.current
    pendingFocus.current = current[gone]?.opener ?? 'page'
    setLeaving([])
    setStack(current.slice(0, gone))
  }, [gone])

  const api = React.useMemo<SlidingMenuApi>(
    () => ({
      open,
      back,
      depth: stack.length,
      isOpen: (id) => stack.some((entry, index) => index > 0 && entry.id === id),
      canOpen: (id, fromIndex) => fromIndex + 1 < SLIDING_MENU_MAX_DEPTH && pageRef.current(id) !== null,
    }),
    [open, back, stack],
  )

  React.useEffect(() => {
    // A host without frames (a bare DOM under test) has nothing to animate.
    if (typeof requestAnimationFrame !== 'function') return
    const frame = requestAnimationFrame(() => setAnimated(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  const top = stack[stack.length - 1]
  const activeKey = top.key
  // The width of the page in view, where the menu's pages are not all one width.
  const activeWidth = stack.length === 1 ? width : (page(top.id)?.width ?? width)

  // The menu takes the height of the page in view, and follows it while it is
  // there (a filtered list, a row that says why it cannot be picked). A page
  // that measures nothing (no layout, as under a test) leaves the height alone.
  React.useLayoutEffect(() => {
    const element = activePageRef.current
    if (!element) return
    const measure = () => {
      const next = element.offsetHeight
      setHeight(next > 0 ? next : null)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [activeKey])

  React.useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    if (target !== 'page' && target.isConnected && activePageRef.current?.contains(target)) focusQuietly(target)
    else if (activePageRef.current) focusPage(activePageRef.current)
  }, [activeKey])

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // React carries a key through portals: a popover opened from a page (a
    // select on a custom-time page) is not this menu's, and its Escape is its own.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
    // A field on the page that spent the key already (a search's Escape
    // clearing what was typed) leaves the page where it is.
    if (event.defaultPrevented) return
    const deeper = stackRef.current.length > 1
    if (deeper && (event.key === 'Escape' || (event.key === 'ArrowLeft' && !isTextField(event.target)))) {
      // Before the popover's own Escape, which would close the whole menu.
      event.preventDefault()
      event.stopPropagation()
      back()
      return
    }
    if (!ROVE_KEYS.has(event.key)) return
    if (isTextField(event.target) && (event.key === 'Home' || event.key === 'End')) {
      // The caret's, in a page's search: not the host menu's walk to its first
      // or last row, which would take focus out of the field.
      event.stopPropagation()
      return
    }
    const pageElement = activePageRef.current
    if (!pageElement) return
    const rows = rowsOf(pageElement)
    if (rows.length === 0) return
    if (
      isTextField(event.target) &&
      !rows.some((row) => (event.target as Node).compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)
    ) {
      // A field with no row after it on the page (a pairing code among a
      // list's buttons) is not a search over rows: its arrows are its own.
      event.stopPropagation()
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    let index = focused ? rows.indexOf(focused) : -1
    if (index < 0 && focused && pageElement.contains(focused)) {
      // Focus is on the page but not on a row (its search field): the walk goes
      // on from where the field sits, so ArrowDown reaches the first result
      // below it rather than the back arrow above it.
      const below = rows.findIndex((row) => focused.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)
      const nextIndex = below < 0 ? rows.length : below
      index = event.key === 'ArrowDown' ? nextIndex - 1 : nextIndex
    }
    const next =
      event.key === 'Home'
        ? rows[0]
        : event.key === 'End'
          ? rows[rows.length - 1]
          : event.key === 'ArrowDown'
            ? rows[(index + 1 + rows.length) % rows.length]
            : rows[(index - 1 + rows.length) % rows.length]
    focusQuietly(next)
  }

  const shown = [...stack, ...leaving.slice().sort((a, b) => a.position - b.position)]
  const activeIndex = stack.length - 1
  return (
    <SlidingMenuContext.Provider value={api}>
      {/* The viewport: one page wide, the height of the page in view. */}
      <div
        className={`overflow-hidden ${
          animated
            ? 'transition-[height,width] duration-[var(--motion-deliberate)] ease-[var(--motion-ease)] motion-reduce:transition-none'
            : ''
        }`}
        style={
          height === null && activeWidth === undefined
            ? undefined
            : {
                ...(height === null ? {} : { height }),
                ...(activeWidth === undefined ? {} : { width: widthWithinWindow(activeWidth) }),
              }
        }
        data-sliding-menu="true"
        data-depth={stack.length}
        onKeyDown={onKeyDown}
        // A clipped box still scrolls when something inside asks to be shown
        // (find in page, a focus without `preventScroll`); the slide is the
        // track's transform, never this box's scroll.
        onScroll={(event) => {
          event.currentTarget.scrollLeft = 0
        }}
      >
        <div
          className={`flex items-start ${
            animated
              ? 'transition-transform duration-[var(--motion-deliberate)] ease-[var(--motion-ease)] motion-reduce:transition-none'
              : ''
          }`}
          style={{ transform: `translateX(${-100 * activeIndex}%)` }}
        >
          {shown.map((entry, index) => {
            const active = index === activeIndex
            const first = index === 0
            const resolved = first ? null : page(entry.id)
            return (
              <div
                key={entry.key}
                ref={active ? activePageRef : undefined}
                {...{ [PAGE_ATTR]: first ? 'root' : entry.id }}
                data-active={active ? 'true' : 'false'}
                role={first ? undefined : 'group'}
                aria-label={first ? undefined : resolved?.title}
                inert={!active}
                className="w-full min-w-0 shrink-0"
              >
                <SlidingMenuPageIndex.Provider value={index}>
                  {first ? root : resolved ? <SlidingMenuPageView page={resolved} /> : null}
                </SlidingMenuPageIndex.Provider>
              </div>
            )
          })}
        </div>
      </div>
    </SlidingMenuContext.Provider>
  )
}

function SlidingMenuPageView({ page }: { page: SlidingMenuPage }): React.JSX.Element {
  const menu = useSlidingMenu()
  return (
    <>
      {/* Air above the back arrow, so the viewport's clip does not cut its focus ring. */}
      <div className="flex items-center gap-1.5 pb-1 pl-1 pr-2.5 pt-1" data-sliding-menu-head="true">
        <IconButton
          // design-tokens-allow: 2026-12-03 — the page head's back arrow, not a
          // menu row: a menuitem only so the arrows walk to it.
          role="menuitem"
          aria-label={copy.ui.slidingMenu.back}
          data-menu-item="true"
          data-sliding-menu-back="true"
          tabIndex={-1}
          className="shrink-0"
          onClick={menu.back}
        >
          <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
            <path
              d="M10 3.5 5.5 8l4.5 4.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </IconButton>
        {page.icon ?? null}
        <span className="min-w-0 flex-1 truncate text-meta font-medium text-[color:var(--text-strong)]">
          {page.title}
        </span>
      </div>
      {page.content}
    </>
  )
}

export type SlidingMenuRowProps = {
  /** The page this row slides to. */
  to: string
  children: React.ReactNode
  /** Leading glyph; size and colour stay with the caller's node. */
  icon?: React.ReactNode
  /** The value in force, said quietly before the ›. */
  hint?: React.ReactNode
  /** Why the row cannot be opened now is the caller's to say, in `hint`. */
  disabled?: boolean
  /** What the row does, beside it on hover and focus, as `DescribedMenuItem`'s. */
  tooltip?: React.ReactNode
  /**
   * The row is the value in force among its siblings (a machine whose page
   * picks where on it): a `menuitemradio`, checked, which is also where focus
   * lands when its page opens.
   */
  checked?: boolean
} & Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'onClick' | 'onContextMenu' | 'onKeyDown' | 'role' | 'type' | 'children'
>

/** A row with ›: choosing it leads to another choice, so it slides to that page. */
export function SlidingMenuRow({ to, children, icon, hint, disabled, tooltip, checked, ...rest }: SlidingMenuRowProps) {
  const menu = useSlidingMenu()
  const pageIndex = React.useContext(SlidingMenuPageIndex)
  // A row that says what it does is the described row; the rest is the same.
  const Row = tooltip === undefined ? MenuItem : DescribedMenuItem
  const value = checked === undefined ? {} : { checked, selection: 'one-of' as const }
  if (!menu.canOpen(to, pageIndex)) {
    // A page that is not there, or would be a fourth level: a row that promised
    // a page and did nothing would be worse than a row that says it is off.
    return (
      <Row {...rest} {...value} tooltip={tooltip} icon={icon} hint={hint} disabled onClick={() => undefined}>
        {children}
      </Row>
    )
  }
  return (
    <Row
      {...rest}
      {...value}
      tooltip={tooltip}
      icon={icon}
      hint={hint}
      disabled={disabled}
      aria-haspopup="menu"
      expanded={menu.isOpen(to)}
      data-sliding-menu-to={to}
      onClick={(event) => menu.open(to, event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowRight') return
        event.preventDefault()
        event.stopPropagation()
        menu.open(to, event.currentTarget)
      }}
      trailing={
        <svg
          viewBox="0 0 16 16"
          fill="none"
          className="icon-xs shrink-0 text-[color:var(--text-disabled)]"
          aria-hidden="true"
        >
          <path
            d="M6 4L10 8L6 12"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      }
    >
      {children}
    </Row>
  )
}
