// @vitest-environment jsdom
// A contained modal covers one panel, not the app: it takes nothing app-wide.

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

const pause = vi.hoisted(() => ({ acquired: 0 }))
vi.mock('../../utils/terminalRepaintPause', () => ({
  acquireTerminalRepaintPause: () => {
    pause.acquired += 1
    return () => undefined
  },
}))

import { Modal } from './Modal'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  pause.acquired = 0
  document.body.innerHTML = ''
})

function mount(contained: boolean) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() =>
    root.render(
      <Modal open contained={contained} onClose={() => undefined} label="Delete">
        <button type="button">Delete</button>
      </Modal>,
    ),
  )
  return () => act(() => root.unmount())
}

test('a window-wide modal pauses the terminals, and a contained one leaves them writing', () => {
  const unmountWide = mount(false)
  expect(pause.acquired).toBe(1)
  unmountWide()
  mount(true)
  expect(pause.acquired).toBe(1)
})
