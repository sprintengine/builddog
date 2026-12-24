// @vitest-environment jsdom
//
// What the keyboard gets from the overlay primitives: Escape closes one
// surface, and a surface that closes hands focus back to what opened it.
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { Modal } from './Modal'
import { OverflowMenu } from './OverflowMenu'
import { PointerPopover } from './PointerPopover'
import { Select } from './Select'
import { Tabs } from './Tabs'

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

test('choosing a menu item hands focus back to the trigger', async () => {
  const onSelect = vi.fn()
  await render(<OverflowMenu ariaLabel="More actions" items={[{ id: 'rename', label: 'Rename', onSelect }]} />)
  const trigger = document.querySelector<HTMLButtonElement>('button')!
  await act(async () => trigger.click())
  const item = document.querySelector<HTMLButtonElement>('[role="menuitem"]')!
  item.focus()
  await act(async () => item.click())
  expect(onSelect).toHaveBeenCalledTimes(1)
  expect(document.querySelector('[role="menu"]')).toBe(null)
  expect(document.activeElement).toBe(trigger)
})

test('a select opens with its chosen option scrolled into view, inside its own height cap', async () => {
  const seen: string[] = []
  Element.prototype.scrollIntoView = function (this: Element) {
    seen.push(this.textContent ?? '')
  }
  try {
    const items = Array.from({ length: 40 }, (_, index) => ({ value: `v${index}`, label: `Option ${index}` }))
    await render(<Select ariaLabel="Font" items={items} value="v30" onChange={() => undefined} />)
    await act(async () => document.querySelector<HTMLButtonElement>('[role="combobox"]')!.click())
    expect(seen).toContain('Option 30')
    // An inline max-height would beat the listbox's own `max-h-[240px]`.
    expect(document.querySelector<HTMLElement>('[role="listbox"]')!.style.maxHeight).toBe('')
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
  }
})

test('an arrow key past a disabled tab focuses the tab it selects', async () => {
  const onChange = vi.fn()
  const items = [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B', disabled: true },
    { id: 'c', label: 'C' },
    { id: 'd', label: 'D' },
  ]
  await render(<Tabs ariaLabel="Views" items={items} value="a" onChange={onChange} />)
  document.querySelector<HTMLButtonElement>('[role="tab"]')!.focus()
  await press('ArrowRight')
  expect(onChange).toHaveBeenLastCalledWith('c')
  expect(document.activeElement?.textContent).toBe('C')
})

test('Escape closes a pointer popover while focus is inside it', async () => {
  const onClose = vi.fn()
  await render(
    <PointerPopover x={10} y={10} ariaLabel="Conversation" onClose={onClose}>
      <button type="button">Copy path</button>
    </PointerPopover>,
  )
  document.querySelector<HTMLButtonElement>('[aria-label="Conversation"] button')!.focus()
  await press('Escape')
  expect(onClose).toHaveBeenCalledTimes(1)
})
