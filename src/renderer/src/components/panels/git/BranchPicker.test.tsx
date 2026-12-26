// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { BranchPicker, branchRows } from './BranchPicker'

let root: Root
let host: HTMLElement
const onSwitch = vi.fn()
const onCreate = vi.fn()

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  onSwitch.mockClear()
  onCreate.mockClear()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () =>
    root.render(
      <BranchPicker
        branches={['main', 'spans']}
        current="main"
        disabled={false}
        onSwitch={onSwitch}
        onCreate={onCreate}
      />,
    ),
  )
  await act(async () => host.querySelector('button')!.click())
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const field = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!

async function typeAndEnter(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text)
    field().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
}

test('Enter on a typed name switches to the branch it finds', async () => {
  await typeAndEnter('SPA')
  expect(onSwitch).toHaveBeenCalledWith('spans')
  expect(onCreate).not.toHaveBeenCalled()
})

test('Enter on a name that no branch has makes one', async () => {
  await typeAndEnter('token offsets')
  expect(onCreate).toHaveBeenCalledWith('token-offsets')
})

test('a name that a branch already has offers no new one', () => {
  expect(branchRows(['token-offsets'], 'token offsets')).toEqual([{ kind: 'branch', name: 'token-offsets' }])
  expect(branchRows(['main', 'maintenance'], 'main').map((row) => row.kind)).toEqual(['branch', 'branch'])
})

test('the branch of exactly the typed name comes first, then those that start with it, newest first in each', () => {
  const names = (typed: string) =>
    branchRows(['fix-main-menu', 'main-2', 'Main', 'main', 'main-1'], typed).map((row) => row.name)
  expect(names('main')).toEqual(['main', 'Main', 'main-2', 'main-1', 'fix-main-menu'])
  expect(names('')).toEqual(['fix-main-menu', 'main-2', 'Main', 'main', 'main-1'])
})
