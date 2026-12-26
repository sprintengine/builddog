import React, { useLayoutEffect, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'

import { copy } from '../../../../shared/copy'
import { CloseIconButton } from './Buttons'
import { useExitMotion } from './motion'

// A small terminal that floats just under the thing that opened it, for one
// command that the person may need to answer: an install that asks for a
// password, a sign-in that waits for Enter. design-system/components/terminal-popover.
//
// It is a popover in its chrome and its entrance, but it does not close on a
// click outside or on Escape, as a popover does: the terminal takes every key,
// Escape included, and a stray click elsewhere must not end an install. The
// close button is the one way out, and the owner ends the process with it.

/** How far in from the anchor's left edge the terminal sits, and how far under it. */
const INDENT = 12
const GAP = 4
const VIEWPORT_EDGE = 8
const WIDTH = 380
const HEIGHT = 150

type Position = { left: number; top: number }

function positionUnder(anchor: DOMRect): Position {
  const left = Math.max(VIEWPORT_EDGE, Math.min(anchor.left + INDENT, window.innerWidth - WIDTH - VIEWPORT_EDGE))
  const below = anchor.bottom + GAP
  // Above the anchor when there is no room under it.
  const top = below + HEIGHT > window.innerHeight - VIEWPORT_EDGE ? anchor.top - GAP - HEIGHT : below
  return { left, top: Math.max(VIEWPORT_EDGE, top) }
}

export function TerminalPopover({
  anchor,
  done,
  onClose,
  closeLabel = copy.ui.terminalPopover.close,
  children,
}: {
  /** The element that the terminal sits under, followed as the page scrolls. */
  anchor: HTMLElement | null
  /** The command finished well: the done line shows over the foot of the terminal. */
  done: boolean
  /** The close button was pressed. */
  onClose: () => void
  closeLabel?: string
  /** The terminal itself. */
  children: React.ReactNode
}): JSX.Element | null {
  const [position, setPosition] = useState<Position | null>(null)
  const frame = useRef(0)
  const surfaceRef = useExitMotion(useRef<HTMLDivElement>(null))

  useLayoutEffect(() => {
    if (!anchor) return
    const place = (): void => {
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => setPosition(positionUnder(anchor.getBoundingClientRect())))
    }
    setPosition(positionUnder(anchor.getBoundingClientRect()))
    // Capture, so a scroll of the transcript under it moves it too.
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      cancelAnimationFrame(frame.current)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor])

  if (!anchor || !position) return null
  return createPortal(
    <div
      ref={surfaceRef}
      role="dialog"
      aria-label={closeLabel}
      className={
        'terminal-popover-enter app-no-drag fixed z-[var(--z-popover)] overflow-hidden rounded-md border ' +
        'border-[color:var(--border-default)] bg-[color:var(--bg-surface-raised)] shadow-[var(--shadow-popover)]'
      }
      style={{ left: position.left, top: position.top, width: WIDTH, height: HEIGHT }}
      // Keys and pastes stop at its edge, or the chat under it would take typing meant for the terminal.
      onKeyDown={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
    >
      {/* Isolated, so that the terminal's own layers stay under the close button and the done line, which follow it. */}
      <div className="absolute inset-0 isolate">{children}</div>
      <div className="absolute right-1 top-1">
        <CloseIconButton aria-label={closeLabel} onClick={onClose} />
      </div>
      {done ? (
        <div
          role="status"
          className={
            'absolute inset-x-0 bottom-0 bg-[color:var(--bg-surface-raised)] px-3 py-1.5 ' +
            'text-meta font-semibold text-[color:var(--tone-good)]'
          }
        >
          {copy.ui.terminalPopover.done}
        </div>
      ) : null}
    </div>,
    document.body,
  )
}
