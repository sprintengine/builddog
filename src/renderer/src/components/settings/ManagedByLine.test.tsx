// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ManagedByLine } from './ManagedByLine'

let root: Root
let host: HTMLDivElement
const openExternal = vi.fn(async () => undefined)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: unknown }).api = { openExternal }
  openExternal.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

test('the line opens the page where people can ask, when the policy names one', async () => {
  const managed = { policy: {}, organization: 'Acme', supportUrl: 'https://help.example.com/builddog' } as never
  await act(async () => root.render(<ManagedByLine managed={managed} />))
  expect(host.textContent).toBe('Acme manages this setting.')
  await act(async () => host.querySelector('button')!.click())
  expect(openExternal).toHaveBeenCalledWith('https://help.example.com/builddog')
})

test('it is plain words when the policy names no page', async () => {
  const managed = { policy: {}, organization: 'Acme', supportUrl: null } as never
  await act(async () => root.render(<ManagedByLine managed={managed}>Acme turned this off.</ManagedByLine>))
  expect(host.textContent).toBe('Acme turned this off.')
  expect(host.querySelector('button')).toBe(null)
})
