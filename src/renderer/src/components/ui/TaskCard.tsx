import React, { useId, useState } from 'react'
import { StatusDot } from './StatusDot'
import { FOCUS_RING_CLASS, type Tone } from './tokens'

/**
 * TaskCard — the canonical primitive for board-card and inbox-row task surfaces
 * (design-system/components/task-card).
 *
 * Two documented variants for the same anatomy. Both consume identical tokens
 * (StatusDot size, identifier font and color, title font weight) so every
 * worklist reads as one family even when its layout differs:
 *
 * - `variant="row"` — single line; identifier and title share a baseline; title
 *   truncates to one line. A footer sits at the end of that line.
 * - `variant="card"` — the board card. The title clamps to two lines by
 *   default (pass `clampTitle={false}` to wrap fully), an optional supporting
 *   line clamps to two, and an optional footer row never wraps: its marks keep
 *   their width and its text (`TaskCardFooterText`) takes the room that is left
 *   and truncates, so whatever follows the text sits at the end of the row.
 *   An identifier, where the board has one, sits above the title. Everything
 *   aligns to the start.
 *
 * An icon in the footer is never a control and never a tab stop: the card is
 * the one target. It may show a tooltip on pointer hover, and its words reach
 * assistive technology through the card's description, which points at the
 * supporting line and the footer (task-card/component.md, Usage).
 *
 * Family-resemblance contract:
 *   - StatusDot leading at 6 px.
 *   - Identifier: `font-mono tabular-nums text-meta text-[color:var(--text-subtle)]`.
 *   - Title: `text-body font-medium`.
 *   - Selected state: neutral `--bg-selected` fill + title ink at
 *     `--text-strong`. No left bar, no border box, no accent.
 *   - Hover: `--bg-hover` only — no shadow, no scale, no glow.
 */
type TaskCardVariant = 'row' | 'card'

export type TaskCardProps = {
  /** The tone of the default leading StatusDot; unused when `leading` is given. */
  tone?: Tone
  /** Streaming pulse on the dot — use only for live-running indicators. */
  pulse?: boolean
  /** Leading status mark. `undefined` keeps the default 6px StatusDot (tone +
   *  pulse). Pass a node (e.g. a LifecycleGlyph) to replace it, or `null` to
   *  render no leading mark — used on board cards where the lane already
   *  states the status. */
  leading?: React.ReactNode
  /** The task's identifier, where the board has one. */
  identifier?: React.ReactNode
  title: React.ReactNode
  supporting?: React.ReactNode
  /** The footer: a row under a card, the end of the line in a row. Display-only marks and short text;
   *  wrap the words that should truncate in `TaskCardFooterText`. */
  footer?: React.ReactNode
  /** Trailing slot (priority icon, role glyph). Display-only — must not host
   *  interactive elements; the card itself is the interactive surface. */
  trailing?: React.ReactNode
  selected?: boolean
  /** The card's machine is away: it is drawn faded, as what was last seen there. */
  dimmed?: boolean
  /** Variant of the card layout. Defaults to `row`. */
  variant?: TaskCardVariant
  /** `card` variant only: clamp the title to two lines. Defaults to `true`.
   *  Pass `false` to let the title wrap to as many lines as it needs — used by
   *  a board whose thin equal-width lanes would otherwise
   *  truncate descriptive titles. */
  clampTitle?: boolean
  /** A press, with the card's element (a pop-out anchors to it). */
  onSelect?: (element: HTMLLIElement) => void
  onContextMenu?: (event: React.MouseEvent<HTMLLIElement>) => void
  /** Keys on the card, before Enter and Space select it. A handler that calls
   *  `preventDefault` keeps the key from selecting (a board's keyboard move). */
  onKeyDown?: (event: React.KeyboardEvent<HTMLLIElement>) => void
  /** Join the tab order without a press: a card that can be moved by keyboard. */
  focusable?: boolean
  /** More ids for the card's description, after its supporting line and footer. */
  describedBy?: string
  /** Keys that act on the card beyond Enter and Space (`aria-keyshortcuts`), such as Shift+F10 for its context menu. */
  keyShortcuts?: string
  /** Drag-and-drop opt-in. When provided, the card becomes a drag source. */
  draggable?: boolean
  onDragStart?: (event: React.DragEvent<HTMLLIElement>) => void
  onDragEnd?: (event: React.DragEvent<HTMLLIElement>) => void
  /** FLIP reorder key for `useFlipReorder`. */
  flipKey?: string
  /** Apply the just-moved highlight keyframe. Pass the desired class:
   *  A drag-reordered board uses `card-just-moved`; a board whose cards move
   *  on their own uses `card-just-moved-gold`. */
  justMovedClassName?: string
  ariaLabel?: string
  /** `data-*` attributes for the caller's own queries and tests. */
  data?: Record<`data-${string}`, string | undefined>
  /** Inline custom properties only: `--task-card-bg` and `--task-card-shadow`
   *  re-home one card (a queued card's quieter ground, a board's own edge for
   *  the chosen card). */
  style?: React.CSSProperties
}

/** The footer's words: they take the room the footer's marks leave, and truncate. */
export function TaskCardFooterText({ children }: { children: React.ReactNode }) {
  return <span className="min-w-0 flex-1 truncate">{children}</span>
}

export function TaskCard({
  tone = 'neutral',
  pulse,
  leading,
  identifier,
  title,
  supporting,
  footer,
  trailing,
  selected = false,
  variant = 'row',
  clampTitle = true,
  onSelect,
  onContextMenu,
  onKeyDown,
  focusable = false,
  describedBy,
  keyShortcuts,
  draggable = false,
  onDragStart,
  onDragEnd,
  flipKey,
  justMovedClassName,
  dimmed = false,
  ariaLabel,
  data,
  style,
}: TaskCardProps) {
  const [dragging, setDragging] = useState(false)
  const ids = useId()
  const isCard = variant === 'card'
  const supportingId = `${ids}-supporting`
  const footerId = `${ids}-footer`
  const description =
    [supporting ? supportingId : '', footer ? footerId : '', describedBy ?? ''].filter(Boolean).join(' ') || undefined

  const handleKeyDown = (event: React.KeyboardEvent<HTMLLIElement>) => {
    if (event.target !== event.currentTarget) return
    onKeyDown?.(event)
    if (event.defaultPrevented || !onSelect) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect(event.currentTarget)
    }
  }

  // `--task-card-bg` / `--task-card-shadow` let a containing surface re-home the
  // card one elevation step up (e.g. BoardLane `surface` lifts cards to
  // --bg-surface-raised and adds an inset hairline). Both fall back to the
  // default flat-on-canvas card, so callers that don't set them are unaffected.
  const className = [
    'group relative flex items-start gap-2 text-left shadow-[var(--task-card-shadow,none)] transition-colors',
    isCard ? 'w-full rounded-md px-3 py-2' : 'rounded-sm px-2.5 py-1.5',
    FOCUS_RING_CLASS,
    draggable ? (dragging ? 'cursor-grabbing opacity-60' : 'cursor-grab') : onSelect ? 'cursor-pointer' : '',
    justMovedClassName ?? '',
    dimmed ? 'opacity-50' : '',
    // Selection is the neutral fill plus the ink lift — no left bar, no accent
    // (`design-system/components/task-card/component.md`). aria-pressed below
    // carries the state for assistive technology.
    selected
      ? 'bg-[color:var(--bg-selected)] text-[color:var(--text-strong)]'
      : `${isCard ? 'bg-[color:var(--task-card-bg,var(--bg-surface))]' : ''} text-[color:var(--text-default)] hover:bg-[color:var(--bg-hover)]`,
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <li
      {...data}
      data-task-card={variant}
      data-flip-key={flipKey}
      draggable={draggable}
      tabIndex={onSelect || focusable ? 0 : undefined}
      role={onSelect ? 'button' : undefined}
      aria-pressed={onSelect ? selected : undefined}
      aria-label={ariaLabel}
      aria-describedby={description}
      aria-keyshortcuts={keyShortcuts}
      onClick={onSelect ? (event) => onSelect(event.currentTarget) : undefined}
      onContextMenu={onContextMenu}
      onKeyDown={onSelect || onKeyDown ? handleKeyDown : undefined}
      onDragStart={
        draggable
          ? (event) => {
              setDragging(true)
              onDragStart?.(event)
            }
          : undefined
      }
      onDragEnd={
        draggable
          ? (event) => {
              setDragging(false)
              onDragEnd?.(event)
            }
          : undefined
      }
      className={className}
      style={style}
    >
      {leading === undefined ? (
        <StatusDot tone={tone} pulse={pulse} className="mt-1" />
      ) : leading ? (
        <span className={`shrink-0 ${isCard ? 'mt-0.5' : 'mt-[2px]'}`}>{leading}</span>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        {isCard ? (
          <>
            {/* `meta` in `text.subtle`, per design-system/components/task-card.
               The identifier shipped at `micro` and — only on this
                variant — in `text.muted`, so the same identifier read at a
                different weight of ink depending on which variant showed it. */}
            {identifier ? (
              <div className="mb-0.5 font-mono tabular-nums text-meta text-[color:var(--text-subtle)]">
                {identifier}
              </div>
            ) : null}
            <div
              className={`text-body font-medium leading-[1.25] text-[color:var(--text-strong)] [overflow-wrap:anywhere] ${
                clampTitle ? 'line-clamp-2' : 'break-words'
              }`}
            >
              {title}
            </div>
            {supporting ? (
              <div
                id={supportingId}
                className="mt-1 line-clamp-2 text-micro leading-4 text-[color:var(--text-muted)] [overflow-wrap:anywhere]"
              >
                {supporting}
              </div>
            ) : null}
            {footer ? (
              <div
                id={footerId}
                data-task-card-footer=""
                className="mt-1.5 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-micro leading-4 tabular-nums text-[color:var(--text-subtle)]"
              >
                {footer}
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex items-baseline gap-2">
            {identifier ? (
              <span className="font-mono tabular-nums text-meta text-[color:var(--text-subtle)]">{identifier}</span>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-body font-medium leading-[1.4]">{title}</span>
            {footer ? (
              <span
                id={footerId}
                data-task-card-footer=""
                className="flex max-w-[50%] shrink-0 items-center gap-2 self-center overflow-hidden whitespace-nowrap text-meta tabular-nums text-[color:var(--text-subtle)]"
              >
                {footer}
              </span>
            ) : null}
          </div>
        )}
        {!isCard && supporting ? (
          <div id={supportingId} className="mt-0.5 truncate text-micro leading-4 text-[color:var(--text-muted)]">
            {supporting}
          </div>
        ) : null}
      </div>
      {trailing ? <div className="shrink-0">{trailing}</div> : null}
    </li>
  )
}
