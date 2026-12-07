// @vitest-environment jsdom
// A components panel's DateTimeInput: the schedule editor's day and time
// fields, showing an instant in this machine's zone and sending one back.

import { act } from 'react'
import { afterEach, expect, test } from 'vitest'

import { cb, click, draw, key, n, typeInto, type Drawn } from './componentsTestKit'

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

function leave(element: HTMLElement): void {
  act(() => {
    element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
}

/** The time field reads what was typed when focus leaves it, as in the schedule editor. */
function typeTime(text: string): void {
  typeInto(time(), text)
  leave(time())
}

/** The day field commits what was typed when focus leaves it. */
function typeDay(text: string): void {
  typeInto(day(), text)
  leave(day())
}

const clearButton = () => drawn!.host.querySelector<HTMLButtonElement>('button[aria-label="Clear Start at"]')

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
  typeDay('2026-12-11')
  expect(drawn.sent).toEqual([{ callback: 'when', args: [at(2026, 12, 11, 14, 30)], edit: 1 }])
  typeTime('9:15 AM')
  expect(drawn.sent.at(-1)).toEqual({ callback: 'when', args: [at(2026, 12, 11, 9, 15)], edit: 2 })
  // An echo of the old moment, from a render that has not seen the edits, leaves the person's.
  drawn.draw(input({ value: at(2026, 12, 9, 14, 30), $edit: 0 }))
  expect(day().value).toBe('2026-12-11')
})

test('with no moment the day is empty; choosing one uses the time shown, and the clear button sends null', () => {
  drawn = draw(input({ value: null, $edit: 0 }))
  expect(day().value).toBe('')
  expect(clearButton()).toBeNull()
  typeTime('8:00 AM')
  expect(drawn.sent).toEqual([])
  typeDay('2026-12-24')
  expect(drawn.sent).toEqual([{ callback: 'when', args: [at(2026, 12, 24, 8, 0)], edit: 1 }])
  click(clearButton()!)
  expect(drawn.sent.at(-1)).toEqual({ callback: 'when', args: [null], edit: 2 })
  expect(day().value).toBe('')
})

test('the day is sent on Enter or blur, never per keystroke, and an empty or half-typed day is ignored', () => {
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), $edit: 0 }))
  // Typing a year digit by digit sends nothing until the day is committed.
  typeInto(day(), '0002-12-09')
  typeInto(day(), '0020-12-09')
  expect(drawn.sent).toEqual([])
  typeInto(day(), '2027-12-09')
  key(day(), 'Enter')
  expect(drawn.sent).toEqual([{ callback: 'when', args: [at(2027, 12, 9, 14, 30)], edit: 1 }])
  // An emptied or half-typed day is not a choice, so the field shows the moment again.
  typeDay('')
  typeDay('2027-02-31')
  expect(drawn.sent).toHaveLength(1)
  expect(day().value).toBe('2027-12-09')
})

test('a year from 0 to 99 is kept as typed, not read as 1900 to 1999', () => {
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), $edit: 0 }))
  typeDay('0050-03-01')
  const sent = drawn.sent.at(-1)?.args[0] as number
  const date = new Date(sent)
  expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes()]).toEqual([
    50, 2, 1, 14, 30,
  ])
  expect(day().value).toBe('0050-03-01')
})

test('a moment outside min and max is brought to the nearer end on commit, rounded inward to the minute', () => {
  // Bounds that are not on a whole minute: min rounds up and max rounds down.
  const min = at(2026, 12, 9, 12, 0) + 20_000
  const max = at(2026, 12, 31, 18, 0) + 40_000
  drawn = draw(input({ value: at(2026, 12, 10, 9, 0), min, max, $edit: 0 }))
  expect(day().min).toBe('2026-12-09')
  expect(day().max).toBe('2026-12-31')
  typeDay('2026-12-01')
  expect(drawn.sent).toEqual([{ callback: 'when', args: [at(2026, 12, 9, 12, 1)], edit: 1 }])
  typeDay('2027-01-05')
  expect(drawn.sent.at(-1)).toEqual({ callback: 'when', args: [at(2026, 12, 31, 18, 0)], edit: 2 })
})

test('with no whole minute between min and max, a commit is refused and the fields show the moment again', () => {
  const noon = at(2026, 12, 9, 12, 0)
  drawn = draw(input({ value: noon - 60_000, min: noon + 20_000, max: noon + 40_000, $edit: 0 }))
  typeDay('2026-12-10')
  typeTime('3:00 PM')
  expect(drawn.sent).toEqual([])
  expect(day().value).toBe('2026-12-09')
  expect(time().value).toBe('11:59 AM')
  // Clearing still works, since null is no moment to bound.
  click(clearButton()!)
  expect(drawn.sent).toEqual([{ callback: 'when', args: [null], edit: 1 }])
})

test('after a commit that changes nothing or is refused, the time field shows the accepted time again', () => {
  const max = at(2026, 12, 9, 14, 30)
  drawn = draw(input({ value: max, max, $edit: 0 }))
  // A later time on the last day is brought back to the same moment, so nothing is sent.
  typeTime('6:00 PM')
  expect(drawn.sent).toEqual([])
  expect(time().value).toBe('2:30 PM')
  drawn.unmount()
  // Disabled, a time typed in anyway is refused and the field shows the moment again.
  drawn = draw(input({ value: max, $edit: 0 }))
  drawn.draw(input({ value: max, disabled: true, $edit: 0 }))
  typeTime('6:00 PM')
  expect(drawn.sent).toEqual([])
  expect(time().value).toBe('2:30 PM')
})

test('disabled, or a value with no handler, it cannot be changed', () => {
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), disabled: true }))
  expect(day().disabled).toBe(true)
  expect(time().disabled).toBe(true)
  expect(clearButton()).toBeNull()
  drawn.unmount()
  drawn = draw(input({ value: at(2026, 12, 9, 14, 30), onChange: undefined }))
  expect(day().disabled).toBe(true)
})
