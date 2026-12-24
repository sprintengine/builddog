// @vitest-environment jsdom
//
// What the keyboard gets from the overlay primitives: Escape closes one
// surface, and a surface that closes hands focus back to what opened it.
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { Modal } from './Modal'

let root: Root | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.innerHTML = ''
})

async function render(node: React.ReactNode): Promise<void> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root!.render(node))
}

const press = (key: string) =>
  act(async () => {
    ;(document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    )
  })

// A confirm asked from inside a dialog: the first Escape answers the confirm.
test('Escape closes only the topmost of two stacked dialogs', async () => {
  function Stacked() {
    const [outer, setOuter] = useState(true)
    const [inner, setInner] = useState(true)
    return (
      <>
        <Modal open={outer} onClose={() => setOuter(false)} label="Machines">
          <p>Machines</p>
        </Modal>
        <Modal open={inner} onClose={() => setInner(false)} label="Remove this machine?">
          <p>Remove?</p>
        </Modal>
      </>
    )
  }
  await render(<Stacked />)
  const names = () =>
    Array.from(document.querySelectorAll('[role="dialog"]')).map(
      (node) => node.ariaLabel ?? node.getAttribute('aria-label'),
    )
  expect(names()).toEqual(['Machines', 'Remove this machine?'])
  await press('Escape')
  expect(names()).toEqual(['Machines'])
  await press('Escape')
  expect(names()).toEqual([])
})
