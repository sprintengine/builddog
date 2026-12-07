// @vitest-environment jsdom
// The focus trap: a Tab that would leave wraps to the other end, and a Tab
// that comes in from outside lands on the near end.

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { FocusTrap } from './FocusTrap'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  document.body.innerHTML = ''
})

function trapped() {
  const before = document.createElement('button')
  before.textContent = 'Before'
  const host = document.createElement('div')
  const after = document.createElement('button')
  after.textContent = 'After'
  document.body.append(before, host, after)
  act(() =>
    createRoot(host).render(
      <FocusTrap>
        <div>
          <button>First</button>
          <button>Last</button>
        </div>
      </FocusTrap>,
    ),
  )
  const [start, end] = Array.from(host.querySelectorAll<HTMLElement>('[data-focus-sentinel]'))
  const named = (name: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === name)!
  return { before, after, start, end, first: named('First'), last: named('Last') }
}

/** Focus moving from one element to a sentinel, as a Tab or Shift+Tab moves it. */
function tabTo(from: HTMLElement, sentinel: HTMLElement): void {
  from.focus()
  act(() => sentinel.focus())
}

test('a Tab in from before the trap lands on its first control, and Shift+Tab in from after lands on its last', () => {
  const { before, after, start, end, first, last } = trapped()
  tabTo(before, start)
  expect(document.activeElement).toBe(first)
  tabTo(after, end)
  expect(document.activeElement).toBe(last)
})

test('a Tab that would leave the trap wraps to the other end', () => {
  const { start, end, first, last } = trapped()
  tabTo(last, end)
  expect(document.activeElement).toBe(first)
  tabTo(first, start)
  expect(document.activeElement).toBe(last)
})
