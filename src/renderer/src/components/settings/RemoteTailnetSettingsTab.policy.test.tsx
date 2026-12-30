// @vitest-environment jsdom
//
// Settings, Remote access under a managed policy that forbids remote control:
// the page says who switched it off before anything is pressed.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { RemoteTailnetSettingsTab } from './RemoteTailnetSettingsTab'

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))

const REFUSED = 'Acme has turned off remote control on this machine.'
const STATUS = {
  enabled: false,
  running: false,
  endpoint: null,
  port: 8471,
  tailnetAddress: '100.64.0.66',
  lastError: null,
  devices: [],
  pairing: null,
  pairRequests: [],
}
const setEnabled = vi.fn(async () => STATUS)

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  managed.policy = { limits: { remoteControl: { enabled: false } } }
  const named: Record<string, unknown> = {
    platform: 'darwin',
    tailnetGetStatus: async () => STATUS,
    tailnetGetLiveState: async () => ({ revision: 0, devices: [] }),
    tailnetSetEnabled: setEnabled,
    tailnetListPeers: async () => ({
      tailscaleAvailable: false,
      unavailableReason: REFUSED,
      probedPort: 8471,
      peers: [],
    }),
    meshListConnections: async () => [],
    meshGetLiveState: async () => ({ revision: 0, attachments: [], requests: [], reachability: [] }),
    studioLocalAppsStatus: async () => ({ running: true, socketPath: '', lastError: null, apps: [], offers: [] }),
    mcpHttpStatus: async () => ({ running: false, url: null, clients: [], lastError: null }),
    automationGetStatus: async () => ({ running: true, socketPath: null, bridgeScriptPath: null, lastError: null }),
    onTailnetEvent: () => () => {},
    onMeshEvent: () => () => {},
    onStudioLocalAppsChanged: () => () => {},
  }
  ;(window as unknown as { api: unknown }).api = named
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

test('the switch is locked and names the organisation, and nothing can be paired', async () => {
  await act(async () => root.render(<RemoteTailnetSettingsTab />))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

  const remote = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  expect(remote.disabled).toBe(true)
  expect(document.getElementById(remote.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Acme manages this setting.',
  )
  await act(async () => remote.click())
  expect(setEnabled).not.toHaveBeenCalled()

  const add = [...host.querySelectorAll('button')].find((each) => each.textContent === 'Add')!
  await act(async () => add.click())
  const items = [...document.querySelectorAll<HTMLButtonElement>('[data-menu-item="true"]')]
  const pair = items.find((item) => item.textContent?.includes('Pair a device'))!
  expect(pair.disabled).toBe(true)
  expect(pair.textContent).toContain('Acme manages this setting.')
  expect([...host.querySelectorAll('button')].some((each) => each.textContent === 'Try again')).toBe(false)
})
