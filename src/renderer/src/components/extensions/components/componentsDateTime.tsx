// A components panel's DateTimeInput: a moment, typed as a day and a time of
// day with the controls of the app's own schedule editor (the kit's date field
// and the schedule's TimeField), never a calendar of the panel's making.
//
// The value is an instant, milliseconds since 1970 UTC, or null for none. The
// fields show it in the zone of the person's machine, which is where the person
// reads a clock, and the panel gets back the instant, which means the same
// moment wherever its worker runs. The fields set a day and a minute, so every
// value the person makes is on a whole minute.
//
// A value is committed, never sent per keystroke. The day field commits on
// Enter or when focus leaves it, and an empty or half-typed day is ignored, so
// typing a year digit by digit never sends year 2, then 20, then 202. The clear
// button is the one way to clear the moment. The time field commits as the
// schedule editor's does. Each commit brings the moment inside `min` and `max`
// (rounded inward to the whole minute), and afterwards both fields show the
// moment that was accepted, even when the commit changed nothing.
//
// It is a value control (the edit protocol, componentValue.ts): each change
// goes out numbered, and a render that has not caught up with it leaves the
// person's moment on screen.

import { useId, useState, type JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { CloseIconButton } from '../../ui/Buttons'
import { Input } from '../../ui/Input'
import { TimeField } from '../../workspace/agentComposer/schedule/TimeField'
import { minutesOfDay } from '../../workspace/agentComposer/schedule/sendTime'
import { callbackOf, editAckOf, useComponents } from './componentsContext'
import { useHostValue } from './componentValue'

type Props = { node: ComponentNode; path: string }

const t = copy.extensions.components.componentsDateTime

/** A time of day to start from while there is no moment yet: the schedule editor's own default. */
const DEFAULT_MINUTES = 9 * 60

const MINUTE_MS = 60_000

const moment = (value: unknown): number | null | undefined =>
  value === null ? null : typeof value === 'number' ? value : undefined

const pad = (value: number, width: number) => String(value).padStart(width, '0')

/** The day of a moment as a date field holds it ("2026-12-09"), the year at four digits or more. */
export function dayValue(at: number): string {
  const date = new Date(at)
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`
}

/**
 * A day from the date field at a time of day, in this machine's zone; null when
 * the field holds no whole day. Built with setFullYear, because the Date
 * constructor reads a year from 0 to 99 as 1900 to 1999.
 */
export function momentOf(day: string, minutes: number): number | null {
  const match = /^(\d{4,6})-(\d{2})-(\d{2})$/u.exec(day)
  if (!match) return null
  const month = Number(match[2]) - 1
  const date = Number(match[3])
  const at = new Date(2000, 0, 1)
  at.setFullYear(Number(match[1]), month, date)
  at.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0)
  // A day that does not exist (the 31st of a short month) rolls over; refuse it.
  if (Number.isNaN(at.getTime()) || at.getMonth() !== month || at.getDate() !== date) return null
  return at.getTime()
}

/**
 * A moment brought inside `min` and `max`, rounded inward to the whole minute,
 * as the fields can only reach those. Null when no whole minute lies between
 * them (12:00:20 to 12:00:40), so there is no moment that the fields can set.
 */
export function withinBounds(at: number, min: number | undefined, max: number | undefined): number | null {
  const low = min === undefined ? undefined : Math.ceil(min / MINUTE_MS) * MINUTE_MS
  const high = max === undefined ? undefined : Math.floor(max / MINUTE_MS) * MINUTE_MS
  if (low !== undefined && high !== undefined && low > high) return null
  if (low !== undefined && at < low) return low
  if (high !== undefined && at > high) return high
  return at
}

export function DateTimeInputView({ node }: Props): JSX.Element {
  const view = useComponents()
  const id = useId()
  const callback = callbackOf(node.props.onChange)
  const state = useHostValue<number | null>({
    value: moment(node.props.value),
    defaultValue: moment(node.props.defaultValue),
    fallback: null,
    acked: editAckOf(node),
    callback,
    send: (id, at, edit) => view.send(id, [at], edit),
  })
  // The time of day the field shows while there is no day: kept here, and sent
  // once a day is chosen.
  const [spareMinutes, setSpareMinutes] = useState(DEFAULT_MINUTES)
  // What the person is typing in the day field, until it is committed.
  const [dayDraft, setDayDraft] = useState<string | null>(null)
  // Counts commits, so the time field drops its draft after each one.
  const [commits, setCommits] = useState(0)
  const min = typeof node.props.min === 'number' ? node.props.min : undefined
  const max = typeof node.props.max === 'number' ? node.props.max : undefined
  const label = String(node.props.label ?? '')
  const invalid = node.props.invalid === true
  const locked = node.props.disabled === true || state.readOnly
  const at = state.value
  const minutes = at === null ? spareMinutes : minutesOfDay(at)

  const commit = (next: number | null) => {
    setCommits((count) => count + 1)
    if (view.inert || locked) return
    if (next === null) {
      if (at !== null) state.change(null)
      return
    }
    // With no whole minute between the bounds, the commit is refused.
    const bounded = withinBounds(next, min, max)
    if (bounded !== null && bounded !== at) state.change(bounded)
  }
  const commitDay = () => {
    const draft = dayDraft
    setDayDraft(null)
    if (draft === null) return
    // An empty or half-typed day is not a choice: the field goes back to the moment.
    const next = momentOf(draft, minutes)
    if (next === null) setCommits((count) => count + 1)
    else commit(next)
  }
  const day = at === null ? null : dayValue(at)
  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-invalid={invalid || undefined}
      className="flex min-w-0 flex-col gap-1"
    >
      <label
        id={`${id}-label`}
        htmlFor={`${id}-day`}
        className={
          node.props.labelHidden === true ? 'sr-only' : 'text-meta font-medium text-[color:var(--text-default)]'
        }
      >
        {label}
      </label>
      <span className="flex flex-wrap items-center gap-2">
        <Input
          id={`${id}-day`}
          type="date"
          size="sm"
          fullWidth={false}
          value={dayDraft ?? day ?? ''}
          {...(min === undefined ? {} : { min: dayValue(Math.ceil(min / MINUTE_MS) * MINUTE_MS) })}
          {...(max === undefined ? {} : { max: dayValue(Math.floor(max / MINUTE_MS) * MINUTE_MS) })}
          disabled={locked}
          aria-label={t.day(label)}
          aria-invalid={invalid || undefined}
          onChange={(event) => setDayDraft(event.currentTarget.value)}
          onBlur={commitDay}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            commitDay()
          }}
          className="tabular-nums"
        />
        <TimeField
          time={minutes}
          disabled={locked}
          invalid={invalid}
          ariaLabel={t.time(label)}
          resetKey={commits}
          onChange={(next) => {
            if (at === null) {
              setSpareMinutes(next)
              setCommits((count) => count + 1)
            } else commit(momentOf(dayValue(at), next))
          }}
        />
        {at !== null && !locked ? (
          <CloseIconButton size="xs" aria-label={t.clear(label)} onClick={() => commit(null)} />
        ) : null}
      </span>
    </div>
  )
}
