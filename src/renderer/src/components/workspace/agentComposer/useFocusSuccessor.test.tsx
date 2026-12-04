// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { useFocusSuccessor, type FocusSuccession } from './useFocusSuccessor'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const RULES: readonly FocusSuccession[] = [{ lost: '[data-old]', next: ['[data-new]', '[data-plus]'] }]

function Strip({ old, replacement }: { old: boolean; replacement: boolean }) {
  const rootRef = React.useRef<HTMLDivElement>(null)
  useFocusSuccessor(rootRef, RULES)
  return (
    <div ref={rootRef}>
      <button data-plus="true">+</button>
      {old ? <button data-old="true">old</button> : null}
      {replacement ? <button data-new="true">new</button> : null}
      <input data-prompt="true" />
    </div>
  )
}

let root: Root | null = null
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
})

async function mount(): Promise<{ host: HTMLElement; draw: (old: boolean, replacement: boolean) => Promise<void> }> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  const draw = async (old: boolean, replacement: boolean) => {
    await act(async () => root!.render(<Strip old={old} replacement={replacement} />))
  }
  await draw(true, false)
  return { host, draw }
}

const el = (host: HTMLElement, selector: string) => host.querySelector<HTMLElement>(selector)!

test('a focused chip that goes away hands focus to the one that takes its place', async () => {
  const { host, draw } = await mount()
  act(() => el(host, '[data-old]').focus())
  await draw(false, true)
  expect(document.activeElement).toBe(el(host, '[data-new]'))
})

test('with nothing in its place, focus goes to the next one listed', async () => {
  const { host, draw } = await mount()
  act(() => el(host, '[data-old]').focus())
  await draw(false, false)
  expect(document.activeElement).toBe(el(host, '[data-plus]'))
})

test('focus that has moved to something else stays there', async () => {
  const { host, draw } = await mount()
  act(() => el(host, '[data-old]').focus())
  act(() => el(host, '[data-prompt]').focus())
  await draw(false, true)
  expect(document.activeElement).toBe(el(host, '[data-prompt]'))
})

test('a chip blurred by a click away, then taken away later, takes no focus with it', async () => {
  const { host, draw } = await mount()
  act(() => el(host, '[data-old]').focus())
  // A click on the page's background: focus goes to nothing, the chip stays.
  await act(async () => {
    el(host, '[data-old]').blur()
    await Promise.resolve()
  })
  await draw(false, true)
  expect(document.activeElement).toBe(document.body)
})
