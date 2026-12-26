// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  DangerButton,
  FloatingButton,
  GhostButton,
  IconButton,
  OutlineButton,
  PrimaryButton,
  SendButton,
} from './Buttons'

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

test.each([
  ['PrimaryButton', PrimaryButton],
  ['SendButton', SendButton],
  ['DangerButton', DangerButton],
  ['GhostButton', GhostButton],
  ['OutlineButton', OutlineButton],
  ['FloatingButton', FloatingButton],
  ['IconButton', IconButton],
])('%s, busy, shows a spinner, keeps its name and its place in the tab order, and takes no press', (_name, kind) => {
  const Button = kind as typeof PrimaryButton
  let presses = 0
  let submits = 0
  const draw = (busy: boolean) =>
    act(() =>
      root.render(
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submits += 1
          }}
        >
          <Button type="submit" busy={busy} aria-label="Save it" onClick={() => (presses += 1)}>
            Save
          </Button>
        </form>,
      ),
    )
  draw(false)
  const button = host.querySelector('button')!
  act(() => button.click())
  expect([presses, submits]).toEqual([1, 1])
  expect(button.querySelector('.lifecycle-spin')).toBeNull()

  draw(true)
  act(() => button.click())
  expect([presses, submits]).toEqual([1, 1])
  expect(button.querySelector('.lifecycle-spin')).not.toBeNull()
  expect(button.textContent).toBe('Save')
  expect(button.disabled).toBe(false)
  expect(button.getAttribute('aria-busy')).toBe('true')
  // Full ink: at 45% the spinner could not be seen.
  expect(button.className).not.toMatch(/disabled:opacity-45|disabled:bg-/)
})

test('a long label is cut inside the button, as one piece with what is counted in it', () => {
  act(() =>
    root.render(
      <OutlineButton>
        <svg />
        Delete {3} worktrees
      </OutlineButton>,
    ),
  )
  const labels = host.querySelectorAll('button > span')
  expect(labels).toHaveLength(1)
  expect(labels[0].textContent).toBe('Delete 3 worktrees')
  expect(labels[0].className).toContain('truncate')
})
