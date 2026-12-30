// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { BrowserStartPage } from './BrowserStartPage'

// The start page's dev servers, and what it offers for sharing them.

const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../studio/managedPolicy')>()),
  useManagedPolicy: () => (managed.policy ? { policy: managed.policy, organization: 'Acme', supportUrl: null } : null),
}))

const SHARED = { localPort: 5173, servePort: 8443, url: 'https://mac-mini.tail1234.ts.net:8443/' }
const STATUS = { available: true, dnsName: 'mac-mini.tail1234.ts.net', shares: [SHARED], ladderFull: false }
const unshare = vi.fn(async (_servePort: number) => ({ ok: true, share: null, status: { ...STATUS, shares: [] } }))

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  managed.policy = null
  unshare.mockClear()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  ;(window as unknown as { api: unknown }).api = {
    browserLocalServers: async () => [
      { url: 'http://localhost:5173/', port: 5173, command: 'vite' },
      { url: 'http://localhost:6006/', port: 6006, command: 'storybook' },
    ],
    tailnetShareStatus: async () => STATUS,
    tailnetUnsharePort: unshare,
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

async function show() {
  await act(async () => root.render(<BrowserStartPage workspaceId="ws-1" active recentUrls={[]} onOpen={() => {}} />))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}

const named = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)

test('a server that is not shared can be, with no policy', async () => {
  await show()
  expect(named('Share localhost:6006 on your Tailscale network')).not.toBe(null)
  expect(host.textContent).not.toContain('Acme')
})

test('a policy that forbids remote control leaves sharing out and says who decided, and a share can be stopped', async () => {
  managed.policy = { limits: { remoteControl: { enabled: false } } }
  await show()
  expect(named('Share localhost:6006 on your Tailscale network')).toBe(null)
  expect(host.textContent).toContain('Acme has turned off remote control on this machine')
  await act(async () => named('Stop sharing localhost:5173 on your Tailscale network')!.click())
  expect(unshare).toHaveBeenCalledWith(8443)
})
