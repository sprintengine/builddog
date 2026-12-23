// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { WebLink } from './WebLink'

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
})

async function restOn(link: React.ReactNode): Promise<string | null> {
  await act(async () => root.render(link))
  await act(async () => {
    host.querySelector('a')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(500)
  })
  return document.querySelector('[role="tooltip"]')?.textContent ?? null
}

test('words that name another place say where the link goes before the click', async () => {
  const address = 'https://example.com/login'
  expect(
    await restOn(
      <WebLink href={address}>
        <strong>github.com</strong>
      </WebLink>,
    ),
  ).toBe(address)
})

test('words that are the address say nothing twice', async () => {
  expect(await restOn(<WebLink href="https://example.com/">example.com</WebLink>)).toBeNull()
})
