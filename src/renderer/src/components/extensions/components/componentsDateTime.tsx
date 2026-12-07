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
// It is a value control (the edit protocol, componentValue.ts): each change
// goes out numbered, and a render that has not caught up with it leaves the
// person's moment on screen.

import { useId, useState, type JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { Input } from '../../ui/Input'
import { TimeField } from '../../workspace/agentComposer/schedule/TimeField'
import { dateFieldValue, minutesOfDay } from '../../workspace/agentComposer/schedule/sendTime'
import { callbackOf, editAckOf, useComponents } from './componentsContext'
import { useHostValue } from './componentValue'

type Props = { node: ComponentNode; path: string }

const t = copy.extensions.components.componentsDateTime

/** A time of day to start from while there is no moment yet: the schedule editor's own default. */
const DEFAULT_MINUTES = 9 * 60

const moment = (value: unknown): number | null | undefined =>
  value === null ? null : typeof value === 'number' ? value : undefined

/** A day from the date field at a time of day, in this machine's zone; null when the field holds no day. */
export function momentOf(day: string, minutes: number): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(day)
  if (!match) return null
  const at = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Math.floor(minutes / 60), minutes % 60)
  return Number.isNaN(at.getTime()) ? null : at.getTime()
}

/** A moment brought inside `min` and `max`, when the panel gave them. */
export function withinBounds(at: number, min: number | undefined, max: number | undefined): number {
  if (min !== undefined && at < min) return min
  if (max !== undefined && at > max) return max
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
  const min = typeof node.props.min === 'number' ? node.props.min : undefined
  const max = typeof node.props.max === 'number' ? node.props.max : undefined
  const label = String(node.props.label ?? '')
  const invalid = node.props.invalid === true
  const locked = node.props.disabled === true || state.readOnly
  const at = state.value
  const minutes = at === null ? spareMinutes : minutesOfDay(at)
  const change = (next: number | null) => {
    if (view.inert || locked) return
    const bounded = next === null ? null : withinBounds(next, min, max)
    if (bounded !== at) state.change(bounded)
  }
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
          value={at === null ? '' : dateFieldValue(at)}
          {...(min === undefined ? {} : { min: dateFieldValue(min) })}
          {...(max === undefined ? {} : { max: dateFieldValue(max) })}
          disabled={locked}
          aria-label={t.day(label)}
          aria-invalid={invalid || undefined}
          onChange={(event) => change(momentOf(event.currentTarget.value, minutes))}
          className="tabular-nums"
        />
        <TimeField
          time={minutes}
          disabled={locked}
          invalid={invalid}
          ariaLabel={t.time(label)}
          onChange={(next) => {
            if (at === null) setSpareMinutes(next)
            else change(momentOf(dateFieldValue(at), next))
          }}
        />
      </span>
    </div>
  )
}
