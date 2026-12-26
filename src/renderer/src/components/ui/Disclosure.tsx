import React, { useEffect, useLayoutEffect, useRef, useState, type JSX } from 'react'
import { flushSync } from 'react-dom'
import { MOTION_EASE, MOTION_NORMAL_MS, motionAllowed, usePresence } from './motion'
import { FOCUS_RING_CLASS } from './tokens'

/**
 * The part of a fold that opens. The host keeps its own button (a row, a
 * heading, a link) with `aria-expanded` and `aria-controls`, puts a `Chevron`
 * in it, and gives this the state: the panel grows to its own height and
 * shrinks away, so what is under it moves rather than jumps.
 *
 * Closed, the children are not mounted, so a panel that reads something as it
 * mounts reads only when it is opened. While it closes it shows the last
 * children it had open.
 *
 * Not for a transcript: its rows are measured as they stream in, and a height
 * that is still moving would move the reader's place with it.
 */
export function Disclosure({
  open,
  id,
  className,
  children,
}: {
  open: boolean
  /** What the button's `aria-controls` names. */
  id?: string
  className?: string
  children: React.ReactNode
}): JSX.Element | null {
  const panelRef = useRef<HTMLDivElement>(null)
  const { present, left } = usePresence(open)
  const [retained, setRetained] = useState<React.ReactNode>(children)
  if (open && retained !== children) setRetained(children)

  const shown = useRef(open)
  const running = useRef<{ stop: () => void } | null>(null)
  useLayoutEffect(() => {
    // One that starts open is simply there.
    if (shown.current === open) return
    shown.current = open
    const panel = panelRef.current
    if (!panel || !motionAllowed()) return
    // Pressed again on the way: carry on from where it has got to.
    const reached = running.current ? panel.getBoundingClientRect().height : null
    running.current?.stop()
    const full = panel.offsetHeight
    panel.style.overflow = 'hidden'
    const animation = panel.animate(
      [
        { height: `${reached ?? (open ? 0 : full)}px`, opacity: open ? 0 : 1 },
        { height: `${open ? full : 0}px`, opacity: open ? 1 : 0 },
      ],
      { duration: MOTION_NORMAL_MS, easing: MOTION_EASE, fill: open ? 'none' : 'forwards' },
    )
    const finish = () => {
      // The panel goes before its animation does: let go first, and it is
      // painted once more at its full height.
      if (!open) flushSync(left)
      stop()
    }
    // A window hidden mid-way may never report the finish.
    const fallback = window.setTimeout(finish, MOTION_NORMAL_MS * 2)
    const stop = () => {
      window.clearTimeout(fallback)
      animation.onfinish = null
      animation.cancel()
      panel.style.overflow = ''
      running.current = null
    }
    animation.onfinish = finish
    running.current = { stop }
  }, [open, left])
  useEffect(() => () => running.current?.stop(), [])

  if (!present) return null
  return (
    <div ref={panelRef} id={id} inert={!open} className={`flow-root ${className ?? ''}`}>
      {open ? children : retained}
    </div>
  )
}

/**
 * The one mark of a fold: a chevron that turns, so the eye follows one object.
 * `right` points along the row when closed and down when open. `down` is for a
 * mark at the row's trailing end, which points down when closed and up when
 * open. Decorative: the button beside it says its state with `aria-expanded`.
 * `className` gives its size and ink.
 */
export function Chevron({
  open,
  rest = 'right',
  className = 'size-icon-xs',
}: {
  open: boolean
  rest?: 'right' | 'down'
  className?: string
}): JSX.Element {
  const turn = rest === 'right' ? (open ? 'rotate-90' : '') : open ? 'rotate-180' : ''
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 transition-transform duration-[var(--motion-fast)] ease-[var(--motion-ease)] motion-reduce:transition-none ${turn} ${className}`}
    >
      <path
        d={rest === 'right' ? 'M6 4L10 8L6 12' : 'M4 6L8 10L12 6'}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * A small fold that keeps itself: the raw words behind an error, a log, the
 * long version of a line. It is the browser's own `<details>`, so what is
 * inside can be found with the page's search and needs no state in the host;
 * assets/index.css gives it the kit's chevron and its height.
 */
export function Details({
  summary,
  className,
  summaryClassName = 'text-meta',
  children,
}: {
  summary: React.ReactNode
  className?: string
  /** The type size of the line that is pressed. */
  summaryClassName?: string
  children: React.ReactNode
}): JSX.Element {
  return (
    <details className={`fold ${className ?? ''}`}>
      <summary
        className={`inline-flex cursor-pointer list-none items-center gap-1 rounded-xs text-[color:var(--text-muted)] select-none hover:text-[color:var(--text-default)] ${FOCUS_RING_CLASS} ${summaryClassName}`}
      >
        <Chevron open={false} className="fold-chevron icon-xs" />
        {summary}
      </summary>
      {children}
    </details>
  )
}
