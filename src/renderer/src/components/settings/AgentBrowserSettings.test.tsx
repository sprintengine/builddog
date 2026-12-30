// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { AgentBrowserSettings } from './AgentBrowserSettings'

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))

let root: Root
let host: HTMLDivElement
const setAgentBrowserTools = vi.fn(async (enabled: boolean) => enabled)

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  setAgentBrowserTools.mockClear()
  managed.policy = null
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function show(api: object) {
  ;(window as unknown as { api: unknown }).api = api
  await act(async () => root.render(<AgentBrowserSettings />))
}

const switches = () => [...host.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
const DESKTOP = { getAgentBrowserTools: async () => true, setAgentBrowserTools }

test('with no policy the person can let agents use the browser or not', async () => {
  await show(DESKTOP)
  expect(switches()[0].getAttribute('aria-checked')).toBe('true')
  await act(async () => switches()[0].click())
  expect(setAgentBrowserTools).toHaveBeenCalledWith(false)
})

// A browser tab has no main process to ask, so it has no `getAgentBrowserTools`.
test.each([
  ['the desktop app', DESKTOP],
  ['a browser tab', {}],
])('a policy that switches the browser off shows it off and locked in %s', async (_where, api) => {
  managed.policy = { limits: { browser: { enabled: false } } }
  await show(api)
  expect(host.textContent).toContain('Acme manages this setting.')
  expect(switches().map((each) => [each.getAttribute('aria-checked'), each.disabled])).toEqual([['false', true]])
  await act(async () => switches()[0].click())
  expect(setAgentBrowserTools).not.toHaveBeenCalled()
})
