// Canonical right-slide-in Drawer primitive. Consumers do not roll their own
// drawer chrome: this primitive owns the elevation (`--shadow-drawer`), the
// slide-in motion (.drawer-panel + `--motion-deliberate`), focus capture,
// Escape close, focus restoration to the opener, and body scroll-lock.
//
// API:
//   <Drawer open onClose title ariaLabel>
//     <Drawer.Body>...</Drawer.Body>
//   </Drawer>

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { watchAnchorHidden } from './anchorVisibility'
import { CloseIconButton } from './Buttons'
import { CONTAINED_OVERLAY_ATTR, coverPanel, listenForContainedEscape } from './containedOverlay'
import { FocusTrap } from './FocusTrap'
import { OverlaySurfaceContext } from './overlaySurface'
import { ScrollArea } from './ScrollArea'
import { TruncatedText } from './TruncatedText'
import { modalSurfaceAbove } from './Modal'
import { FOCUS_RING_INSET_CLASS } from './tokens'
import { copy as appCopy } from '../../../../shared/copy'
import { isImeKey } from '../../utils/imeKey'

type DrawerLifecycle = 'closed' | 'entering' | 'open' | 'closing'

const EXIT_FALLBACK_MS = 320

const DRAWER_TITLE_TYPE =
  'text-[length:var(--text-size-md)] font-semibold tracking-tight text-[color:var(--text-strong)]'

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

type DrawerProps = {
  open: boolean
  onClose: () => void
  /** Visible header title. */
  title: string
  /** Accessible name for the dialog. Use a sentence that matches the drawer purpose. */
  ariaLabel: string
  /** Accessible name of the close control. Defaults to `Close <title>` — the
   *  spec wants the name to say WHAT it closes, because several surfaces can
   *  be dismissible at once. Override when the title is not the right noun. */
  closeLabel?: string
  /** Drawer width in pixels. Defaults to 360, the shared panel-aside width. */
  width?: number
  /**
   * The title is content (a task's or a message's own words) rather than the
   * surface's name, so it wraps instead of truncating (the drawer spec's
   * wrapping title).
   */
  titleWraps?: boolean
  /**
   * Bounded by the nearest positioned ancestor (an extension's panel) instead
   * of the window, and the page's scroll is not locked (the drawer spec's
   * contained variant). It is modal for that panel only: it does not claim
   * `aria-modal` for the window and is not a `MODAL_SURFACE_SELECTOR` surface.
   */
  contained?: boolean
  /**
   * Whether the drawer moves focus into itself as it lands open. A window-wide
   * drawer always does. A contained one is told by its host, which knows
   * whether the person was working in that panel.
   */
  takeFocus?: boolean
  children: React.ReactNode
}

function DrawerRoot({
  open,
  onClose,
  title,
  ariaLabel,
  closeLabel,
  width = 360,
  titleWraps = false,
  contained = false,
  takeFocus = true,
  children,
}: DrawerProps) {
  const [lifecycle, setLifecycle] = useState<DrawerLifecycle>('closed')
  const panelRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const exitTimerRef = useRef<number | null>(null)
  const enterFrameRef = useRef<number | null>(null)
  const titleId = useId()
  // Where it was opened from. The drawer leaves that pane's box, so it has to be
  // told when the pane is put away (another tab, another workspace): it is not
  // drawn then, and is there as it was when the pane is back.
  const anchorRef = useRef<HTMLSpanElement>(null)
  const [away, setAway] = useState(false)
  // What the drawer shows while it slides shut: the children of its last open
  // render. A consumer clears what it shows in the same update that closes it
  // (the side question drops its entries with the drawer), and drawing that
  // live would flash the empty state across the exit. Keyed off `open`, which
  // changes a render before the lifecycle turns `closing`, and let go once the
  // exit lands.
  const [retained, setRetained] = useState<React.ReactNode>(null)
  if (open && retained !== children) setRetained(children)

  useEffect(() => {
    if (open) {
      if (lifecycle === 'closed') {
        const active = document.activeElement
        restoreFocusRef.current = active instanceof HTMLElement ? active : null
        setLifecycle('entering')
      } else if (lifecycle === 'closing') {
        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current)
          exitTimerRef.current = null
        }
        setLifecycle('open')
      }
      return
    }

    if (!open && (lifecycle === 'open' || lifecycle === 'entering')) {
      setLifecycle('closing')
    }
  }, [open, lifecycle])

  useEffect(() => {
    if (lifecycle !== 'entering') return undefined
    enterFrameRef.current = window.requestAnimationFrame(() => {
      enterFrameRef.current = window.requestAnimationFrame(() => {
        setLifecycle('open')
      })
    })
    return () => {
      if (enterFrameRef.current !== null) {
        window.cancelAnimationFrame(enterFrameRef.current)
        enterFrameRef.current = null
      }
    }
  }, [lifecycle])

  // A contained drawer makes the panel's content under it inert while it is
  // open (containedOverlay.ts), so a control that the scrim hides cannot be
  // reached by the keyboard. It lets go as it starts to close, before it gives
  // focus back to what opened it.
  const covers = contained && (lifecycle === 'entering' || lifecycle === 'open')
  useLayoutEffect(() => {
    if (!covers || !rootRef.current) return undefined
    return coverPanel(rootRef.current)
  }, [covers])

  useEffect(() => {
    if (lifecycle !== 'closing') return undefined
    const reduced = prefersReducedMotion()
    // A contained drawer gives focus back only when it holds focus as it
    // closes: the person may have moved on to the rest of the window.
    const holdsFocus = !contained || panelRef.current?.contains(document.activeElement) === true
    const finish = () => {
      setLifecycle('closed')
      setRetained(null)
      exitTimerRef.current = null
      const target = restoreFocusRef.current
      restoreFocusRef.current = null
      if (holdsFocus && target && document.contains(target)) {
        target.focus()
      }
    }
    if (reduced) {
      finish()
      return undefined
    }
    exitTimerRef.current = window.setTimeout(finish, EXIT_FALLBACK_MS)
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current)
        exitTimerRef.current = null
      }
    }
  }, [lifecycle, contained])

  // Move focus into the panel when it lands open; a contained drawer only when
  // its host says the person was working in that panel.
  useEffect(() => {
    if (lifecycle !== 'open' || (contained && !takeFocus)) return undefined
    const handle = window.requestAnimationFrame(() => {
      const node = panelRef.current
      if (!node) return
      if (node.contains(document.activeElement)) return
      node.focus()
    })
    return () => window.cancelAnimationFrame(handle)
    // Read as it lands open, not again while it is up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lifecycle])

  const closed = lifecycle === 'closed'
  useEffect(() => {
    const pane = anchorRef.current?.parentElement
    if (closed || contained || !pane) return undefined
    const stop = watchAnchorHidden(pane, setAway)
    return () => {
      stop()
      setAway(false)
    }
  }, [closed, contained])

  // Body scroll-lock while the drawer is mounted. A contained drawer covers
  // only its panel, so the rest of the window keeps its scroll.
  useEffect(() => {
    if (lifecycle === 'closed' || contained) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [lifecycle, contained])

  // Escape closes the topmost surface only: a popover or menu open inside the
  // drawer marks the event handled, and a dialog stacked above it wins even
  // though this window listener was registered first.
  useEffect(() => {
    if (lifecycle === 'closed') return undefined
    // A contained drawer hears Escape only when it was pressed inside it
    // (containedOverlay.ts): the window's other surfaces keep the key.
    if (contained) {
      const root = rootRef.current
      return root ? listenForContainedEscape(root, onClose) : undefined
    }
    const onKey = (event: KeyboardEvent) => {
      if (
        !away &&
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !isImeKey(event) &&
        !modalSurfaceAbove(panelRef.current)
      ) {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lifecycle, onClose, contained, away])

  if (lifecycle === 'closed') return null

  const drawer = (
    <div
      ref={rootRef}
      // A closing drawer is on its way out and no longer the panel's topmost overlay.
      {...(contained && lifecycle !== 'closing' ? { [CONTAINED_OVERLAY_ATTR]: 'drawer' } : {})}
      className={`${contained ? 'absolute' : 'fixed'} app-no-drag inset-0 z-[var(--z-drawer)]`}
      style={away ? { display: 'none' } : undefined}
    >
      <div
        aria-hidden="true"
        className="overlay-scrim absolute inset-0 transition-opacity duration-[var(--motion-normal)] motion-reduce:transition-none"
        style={{ opacity: lifecycle === 'open' ? 1 : 0 }}
        onMouseDown={onClose}
      />

      {/* Same trap as every dialog in the kit — the drawer used to
          carry its own copy of it. */}
      <FocusTrap>
        <div
          ref={panelRef}
          role="dialog"
          // Modal for the window only when it covers the window.
          aria-modal={contained || away ? undefined : 'true'}
          aria-label={ariaLabel}
          aria-labelledby={titleId}
          tabIndex={-1}
          data-state={lifecycle}
          style={{ width }}
          // The shell is the tab stop focus lands on when the drawer opens
          // (above), so it wears the ring like every other focusable — inset,
          // as `TabPanel` does, because the indicator sits at the edge of a
          // full-height surface. `outline-none` here was the one suppressed
          // ring in the kit.
          className={`drawer-panel absolute inset-y-0 right-0 flex h-full max-w-full flex-col border-l border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] ${FOCUS_RING_INSET_CLASS}`}
        >
          {/* No rule under the header: a drawer is an overlay, and space
              separates there. The body is a ScrollArea, so the edge is marked
              by its top fade, and only while a row is scrolled beneath. */}
          <header
            className={`flex shrink-0 ${titleWraps ? 'items-start' : 'items-center'} justify-between gap-3 px-3 py-2`}
          >
            {titleWraps ? (
              <h2 id={titleId} className={`min-w-0 [overflow-wrap:anywhere] ${DRAWER_TITLE_TYPE}`}>
                {title}
              </h2>
            ) : (
              <TruncatedText as="h2" id={titleId} text={title} className={DRAWER_TITLE_TYPE} />
            )}
            <CloseIconButton aria-label={closeLabel ?? appCopy.ui.drawer.close(title)} onClick={onClose} />
          </header>

          <OverlaySurfaceContext.Provider value={true}>{open ? children : retained}</OverlaySurfaceContext.Provider>
        </div>
      </FocusTrap>
    </div>
  )
  // Out of the pane that opened it, as a Modal is: drawn in place, it stood under
  // the window's own band, and its close button under the window's. A contained
  // drawer stays where it is, bounded by its panel.
  if (contained || typeof document === 'undefined') return drawer
  return (
    <>
      <span ref={anchorRef} hidden />
      {createPortal(drawer, document.body)}
    </>
  )
}

function DrawerBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <ScrollArea
      className={[
        'flex-1 px-3 py-3 text-[length:var(--text-size-sm)] text-[color:var(--text-default)]',
        className ?? '',
      ].join(' ')}
    >
      {children}
    </ScrollArea>
  )
}

export const Drawer = Object.assign(DrawerRoot, { Body: DrawerBody })
export type { DrawerProps }
