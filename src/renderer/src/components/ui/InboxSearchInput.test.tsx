// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { InboxSearchInput } from './InboxSearchInput'

let root: Root
let host: HTMLDivElement
const onKeyDown = vi.fn((event: React.KeyboardEvent) => {
  if (event.key === 'ArrowDown') event.preventDefault()
})

function Field() {
  const [value, setValue] = useState('git')
  return (
    <InboxSearchInput
      value={value}
      onChange={setValue}
      ariaLabel="Search skills"
      inputProps={{ role: 'combobox', 'aria-controls': 'list', 'aria-activedescendant': 'option-2', onKeyDown }}
    />
  )
}

beforeEach(async () => {
  onKeyDown.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<Field />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const field = () => host.querySelector('input')!
const press = async (key: string) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  await act(async () => field().dispatchEvent(event))
  return event
}

test('it is the combobox that its list needs, and the arrow keys go to the list', async () => {
  expect(field().getAttribute('role')).toBe('combobox')
  expect(field().getAttribute('aria-controls')).toBe('list')
  expect(field().getAttribute('aria-activedescendant')).toBe('option-2')
  expect((await press('ArrowDown')).defaultPrevented).toBe(true)
  expect(field().value).toBe('git')
})

test('Escape clears it before it closes anything, and the next one is left to what holds it', async () => {
  expect((await press('Escape')).defaultPrevented).toBe(true)
  expect(field().value).toBe('')
  expect((await press('Escape')).defaultPrevented).toBe(false)
  expect(onKeyDown).toHaveBeenCalledTimes(2)
})

test('the clear button gives the caret back to the field', async () => {
  await act(async () => host.querySelector('button')!.click())
  expect(field().value).toBe('')
  expect(document.activeElement).toBe(field())
})
