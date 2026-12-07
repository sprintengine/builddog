// @vitest-environment jsdom
// A components panel's DateTimeInput: the schedule editor's day and time
// fields, showing an instant in this machine's zone and sending one back.

import { act } from 'react'
import { afterEach, expect, test } from 'vitest'

import { cb, draw, n, typeInto, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
afterEach(() => {
  drawn?.unmount()
  drawn = null
})

// Moments made in this machine's zone, as the fields read them.
const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m - 1, d, h, min).getTime()

const input = (props: Record<string, unknown>) =>
  n('DateTimeInput', { label: 'Start at', onChange: cb('when'), ...props })

const day = () => drawn!.host.querySelector<HTMLInputElement>('input[type="date"]')!
const time = () => drawn!.host.querySelector<HTMLInputElement>('input:not([type="date"])')!

/** The time field reads what was typed when focus leaves it, as in the schedule editor. */
function typeTime(text: string): void {
  typeInto(time(), text)
  act(() => {
    time().dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
}

test('it shows the moment as a day and a time of day, named by the label', () => {
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), $edit: 0 }))
  expect(day().value).toBe('2026-12-09')
  expect(time().value).toBe('2:30 PM')
  expect(day().getAttribute('aria-label')).toBe('Start at, day')
  expect(time().getAttribute('aria-label')).toBe('Start at, time')
  expect(drawn.host.querySelector('[role="group"]')?.getAttribute('aria-labelledby')).toBeTruthy()
})

test('a new day keeps the time, a new time keeps the day, and each goes out numbered as an instant', () => {
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), $edit: 0 }))
  typeInto(day(), '2026-12-11')
  expect(drawn.sent).toEqual([{ callback: 'when', args: [at(2026, 12, 11, 14, 30)], edit: 1 }])
  typeTime('9:15 AM')
  expect(drawn.sent.at(-1)).toEqual({ callback: 'when', args: [at(2026, 12, 11, 9, 15)], edit: 2 })
  // An echo of the old moment, from a render that has not seen the edits, leaves the person's.
  drawn.draw(input({ value: at(2026, 12, 9, 14, 30), $edit: 0 }))
  expect(day().value).toBe('2026-12-11')
})

test('with no moment the day is empty; choosing one uses the time shown, and clearing the day sends null', () => {
  drawn = draw(input({ value: null, $edit: 0 }))
  expect(day().value).toBe('')
  typeTime('8:00 AM')
  expect(drawn.sent).toEqual([])
  typeInto(day(), '2026-12-24')
  expect(drawn.sent).toEqual([{ callback: 'when', args: [at(2026, 12, 24, 8, 0)], edit: 1 }])
  typeInto(day(), '')
  expect(drawn.sent.at(-1)?.args).toEqual([null])
})

test('a moment outside min and max is brought to the nearer end', () => {
  const min = at(2026, 12, 9, 12, 0)
  drawn = draw(input({ value: at(2026, 12, 10, 9, 0), min, $edit: 0 }))
  expect(day().min).toBe('2026-12-09')
  typeInto(day(), '2026-12-01')
  expect(drawn.sent).toEqual([{ callback: 'when', args: [min], edit: 1 }])
})

test('disabled, or a value with no handler, it cannot be changed', () => {
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), disabled: true }))
  expect(day().disabled).toBe(true)
  expect(time().disabled).toBe(true)
  drawn.unmount()
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), onChange: undefined }))
  expect(day().disabled).toBe(true)
})
