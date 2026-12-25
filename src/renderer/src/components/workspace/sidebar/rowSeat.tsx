// A chat row's status seat: the times it shows and the one action that takes
// their place on hover, for a chat on this computer and on any other machine.

import React from 'react'
import { copy } from '../../../../../shared/copy'
import { formatRelativeMs, formatRelativeMsAgo, relativeFromNow } from '../../../utils/relativeTime'
import { snoozeWakeLabel } from '../../../utils/workspaceSnooze'
import { IconButton, Tooltip } from '../../ui'

const words = copy.workspace.workspaceSidebar

/**
 * Settle. The one-click seat is rest, not removal (settled-chats, 2026-09-07). It used to be the ✕, which
 * terminates the row's terminals and removes the chat — the irreversible
 * gesture in the cheapest place on the row, and against this epic's own thesis
 * that a chat comes to rest instead of vanishing. Settle, the one you make
 * fifty times a day and can undo with the next click, takes the seat, and
 * since 2026-10-21 it is the only way a row is put away: Close is gone from
 * the menu, the keyboard and the middle button alike, so a chat holding
 * nothing but a shell goes the way every other chat goes.
 *
 * Neutral ink, deliberately: green already means "an agent finished while you
 * were away — come look" on this exact surface (`doneRowClass` washes the
 * whole row in --tone-good-faint), so a green tick would be the opposite
 * instruction in the same hue six pixels away — the mistake the green ring was
 * struck down for (owner ruling 2026-09-05). The tick's SHAPE says done; it
 * does not need the tone to say it.
 *
 * The drawing is `CheckIcon`'s geometry (24-grid, M5 12.5L10 17L19 7.5)
 * brought onto the 16-grid at its 1.4 stroke and inset to the 12×12 live area.
 */
const SETTLE = {
  tip: words.settle,
  label: words.settle2,
  glyph: (
    <svg viewBox="0 0 16 16" fill="none" className="icon-xs" aria-hidden="true">
      <path
        d="M3.75 8.5L6.5 11.25L12.25 5.25"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
}

/**
 * The one-click seat on a sleeping row is Wake. Settle is wrong here — the row
 * is not asking to be called finished, it is waiting on a clock — and an undo
 * arrow would be saying "put this back" about a state the row is going to
 * leave on its own anyway. The alarm-bell shape says the clock is what you are
 * cancelling.
 */
const WAKE = {
  tip: words.wakeNow,
  label: words.wake,
  glyph: (
    <svg viewBox="0 0 16 16" fill="none" className="icon-xs" aria-hidden="true">
      <circle cx="8" cy="9" r="4.6" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 6.6V9l1.6 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.6 4.2 4.7 2.5M13.4 4.2l-2.1-1.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  ),
}

/** What a chat already settled offers; its tick, in its ring, is the row's own to draw. */
const UN_SETTLE = { tip: words.unSettle, label: words.unSettle2, glyph: null }

const ROW_ACTIONS = { settle: SETTLE, wake: WAKE, 'un-settle': UN_SETTLE }

/**
 * The seat's one-click action, whose press is never also a press on the row.
 * `aria-disabled` while it waits for the chat's agents to finish, not
 * `disabled`: a disabled button takes no hover and no focus, so the tooltip
 * saying why it waits could never open.
 */
export function RowAction({
  action,
  name,
  waiting = false,
  onPress,
  children,
}: {
  action: keyof typeof ROW_ACTIONS
  /** The chat's name, for the button's label. */
  name: string
  waiting?: boolean
  onPress: () => void
  children?: React.ReactNode
}) {
  const { tip, label, glyph } = ROW_ACTIONS[action]
  return (
    <Tooltip content={waiting ? words.settleOnceItsAgentsFinish : tip}>
      <IconButton
        size="3xs"
        onClick={(event) => {
          event.stopPropagation()
          if (!waiting) onPress()
        }}
        tone="quiet"
        aria-disabled={waiting || undefined}
        aria-label={label(name)}
      >
        {children ?? glyph}
      </IconButton>
    </Tooltip>
  )
}

/** A time in a row's seat: short for the eye, whole in its tooltip and to a screen reader. */
export function SeatTime({
  tip,
  text,
  spoken,
  dim = true,
}: {
  tip: string
  text: string
  spoken: string
  dim?: boolean
}) {
  return (
    <Tooltip content={tip}>
      <span
        className={`text-meta tabular-nums ${dim ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-muted)]'}`}
      >
        <span aria-hidden="true">{text}</span>
        <span className="sr-only">{spoken}</span>
      </span>
    </Tooltip>
  )
}

/**
 * When a sleeping row comes back — the one thing it is for. Same seat, same
 * type step and the same muted ink as the idle clock it stands in for, because
 * it is the same kind of reading.
 */
export function WakeTime({ until, now }: { until: number; now: number }) {
  const when = snoozeWakeLabel(until, now)
  return (
    <SeatTime
      tip={words.wakes(relativeFromNow(until, now), new Date(until).toLocaleString())}
      text={when}
      spoken={words.wakesInWhen(when)}
    />
  )
}

/** How long since the chat last worked; nothing while that is too short to say. */
export function IdleTime({ since, now, dim }: { since: number; now: number; dim?: boolean }) {
  const text = formatRelativeMs(since, now)
  if (!text) return null
  const ago = formatRelativeMsAgo(since, now)
  return (
    <SeatTime
      tip={words.idle(ago, new Date(since).toLocaleString())}
      text={text}
      spoken={words.idleAgo(ago)}
      dim={dim}
    />
  )
}
