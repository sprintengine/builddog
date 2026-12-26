import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { test } from 'vitest'

import type { TailnetDevice, TailnetPairRequest, TailnetRemoteStatus, TailnetScope } from '../../../../shared/tailnet'
import { PairRequestCard } from '../remote/PairRequestCard'
import { McpClientRow, ResetRegistrationsRow, TailnetMcpRows } from './RemoteMcpSection'
import { mcpHttpsHelp, mcpUrlHelp, signInEnds } from './tailnetPanelModel'

// Settings › Remote's MCP section and the sign-in card, mounted: the URL a
// person gives an outside client, the HTTPS switch, the clients let in, and
// the card that answers a client signing in.

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
const anyGlobal = globalThis as unknown as Record<string, unknown>
anyGlobal.window = dom.window
anyGlobal.document = dom.window.document
anyGlobal.navigator = dom.window.navigator
anyGlobal.HTMLElement = dom.window.HTMLElement
anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
anyGlobal.HTMLButtonElement = dom.window.HTMLButtonElement
anyGlobal.Node = dom.window.Node
anyGlobal.MouseEvent = dom.window.MouseEvent
anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
anyGlobal.getComputedStyle = dom.window.getComputedStyle
anyGlobal.IS_REACT_ACT_ENVIRONMENT = true

const approvals: Array<{ id: string; scopes: TailnetScope[]; code: string }> = []
;(dom.window as unknown as { api: unknown }).api = {
  clipboardWriteText: () => Promise.resolve(),
  tailnetApprovePairRequest: (id: string, scopes: TailnetScope[], code: string) => {
    approvals.push({ id, scopes, code })
    return Promise.resolve({ ok: true, device: CLIENT, status: STATUS })
  },
  tailnetDenyPairRequest: () => Promise.resolve(STATUS),
}

const NOW = Date.parse('2026-11-03T12:00:00.000Z')

const CLIENT: TailnetDevice = {
  id: 'tnd_oauth',
  name: 'Claude Code (studio)',
  scopes: ['workspace:read', 'conversation:read'],
  createdAt: '2026-11-01T12:00:00.000Z',
  lastSeenAt: '2026-11-03T11:58:00.000Z',
  lastPeerNode: 'dev-macbook-air.example.ts.net',
  origin: { kind: 'oauth', by: 'Claude Code (studio)' },
  signInEndsAt: '2026-12-01T12:00:00.000Z',
}

const PHONE: TailnetDevice = {
  id: 'tnd_phone',
  name: 'android-phone',
  scopes: ['conversation:read'],
  createdAt: '2026-10-01T12:00:00.000Z',
  lastSeenAt: null,
  lastPeerNode: null,
  origin: { kind: 'code', by: null },
}

const STATUS: TailnetRemoteStatus = {
  enabled: true,
  running: true,
  endpoint: '100.64.0.66:8471',
  port: 8471,
  tailnetAddress: '100.64.0.66',
  lastError: null,
  notifications: true,
  devices: [CLIENT, PHONE],
  pairing: null,
  pairRequests: [],
  mcp: {
    url: 'https://mac-mini.example.ts.net/tailnet/v1/mcp',
    httpUrl: 'http://mac-mini.example.ts.net:8471/tailnet/v1/mcp',
    https: { enabled: true, state: 'on', origin: 'https://mac-mini.example.ts.net', message: null },
  },
}

async function mount(element: React.ReactElement): Promise<{
  host: HTMLElement
  rerender: (next: React.ReactElement) => Promise<void>
  unmount: () => void
}> {
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  let root: Root | null = null
  await act(async () => {
    root = createRoot(host)
    root.render(element)
  })
  return {
    host,
    rerender: (next) => act(async () => root?.render(next)),
    unmount: () => {
      act(() => root?.unmount())
      host.remove()
    },
  }
}

function buttonNamed(host: HTMLElement, name: RegExp): HTMLButtonElement | null {
  return (
    [...host.querySelectorAll('button')].find((button) =>
      name.test((button.getAttribute('aria-label') ?? button.textContent ?? '').trim()),
    ) ?? null
  )
}

test('the address to give a client is there to copy, with its secure address and a way to forget earlier clients', async () => {
  const calls = { reset: 0, https: [] as boolean[] }
  const { host, unmount } = await mount(
    <>
      <TailnetMcpRows status={STATUS} busy={false} onSetHttps={(next) => calls.https.push(next)} />
      <ResetRegistrationsRow onReset={() => (calls.reset += 1)} />
    </>,
  )
  try {
    assert.match(host.textContent ?? '', /https:\/\/mac-mini\.example\.ts\.net\/tailnet\/v1\/mcp/u)
    assert.ok(buttonNamed(host, /Copy the address/u), 'the URL has a copy button')
    const httpsSwitch = host.querySelector('[role="switch"]') as HTMLButtonElement
    assert.equal(httpsSwitch.getAttribute('aria-checked'), 'true')
    await act(async () => httpsSwitch.click())
    assert.deepEqual(calls.https, [false])
    await act(async () => buttonNamed(host, /^Forget$/u)!.click())
    assert.equal(calls.reset, 1)
  } finally {
    unmount()
  }
})

test('a client that signed in says what it may do, where it is, when it ends, and is removed on its row', async () => {
  let removed = 0
  const { host, unmount } = await mount(
    <McpClientRow device={CLIENT} now={NOW} busy={false} onRevoke={() => (removed += 1)} onUpdateScopes={() => {}} />,
  )
  try {
    const text = host.querySelector('[data-mcp-client="tnd_oauth"]')?.textContent ?? ''
    assert.match(text, /Can see your chats’ pull requests, and see your projects and agents/u)
    assert.match(text, /on dev-macbook-air\.example\.ts\.net/u)
    assert.match(text, /2 permissions/u)
    assert.match(text, /Ends in 28 days/u)
    assert.match(text, /last seen 2m ago/u)
    await act(async () => buttonNamed(host, /^Remove access for Claude Code \(studio\)$/u)!.click())
    assert.equal(removed, 1)
  } finally {
    unmount()
  }
})

test('the help lines say what each state means', () => {
  assert.equal(mcpUrlHelp(STATUS.mcp!), null)
  assert.match(
    mcpUrlHelp({ ...STATUS.mcp!, https: { enabled: false, state: 'off', origin: null, message: null } }) ?? '',
    /Most MCP clients need the secure address to sign in, so turn it on below\./u,
  )
  assert.match(mcpUrlHelp(null) ?? '', /Turn on remote control/u)
  assert.match(
    mcpHttpsHelp({ enabled: true, state: 'error', origin: null, message: 'Port 443 is taken.' }) ?? '',
    /443/u,
  )
  assert.equal(mcpHttpsHelp({ enabled: false, state: 'off', origin: null, message: null }), undefined)
  assert.equal(signInEnds(null, NOW), null)
  assert.equal(signInEnds('2026-11-04T11:00:00.000Z', NOW), 'Ends tomorrow')
  assert.equal(signInEnds('2026-11-01T00:00:00.000Z', NOW), 'Sign-in ended')
})

test('a sign-in card names the client and where its access goes, and opens on read only', async () => {
  const request: TailnetPairRequest = {
    id: 'tpr_signin',
    deviceName: 'Codex',
    peerNode: 'dev-macbook-air.example.ts.net',
    peerAddress: '100.64.0.70',
    createdAt: new Date(NOW).toISOString(),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    requestedScopes: ['workspace:read', 'workspace:operate', 'conversation:read', 'conversation:operate'],
    oauth: { clientName: 'Codex', redirectHost: '127.0.0.1', redirectKind: 'loopback' },
  }
  const { host, unmount } = await mount(<PairRequestCard request={request} now={Date.now()} />)
  try {
    const text = host.textContent ?? ''
    assert.match(text, /Codex wants access to this copy of BuildDog/u)
    assert.match(text, /Access goes to/u)
    assert.match(text, /An MCP client on dev-macbook-air\.example\.ts\.net \(127\.0\.0\.1\)/u)
    assert.match(text, /Only allow a sign-in you just started/u)
    assert.match(text, /Enter the code shown on the sign-in page/u)
    const ticked = [...host.querySelectorAll('input[type="checkbox"]')]
      .filter((input) => (input as HTMLInputElement).checked)
      .map((input) => (input as HTMLInputElement).id)
    assert.equal(ticked.length, 2, `read only is ticked: ${ticked.join(', ')}`)
    assert.ok(
      ticked.every((id) => /read/u.test(id)),
      ticked.join(', '),
    )
  } finally {
    unmount()
  }
})

test('a sign-in to a web service says whoever runs it gets the access', async () => {
  const request: TailnetPairRequest = {
    id: 'tpr_web',
    deviceName: 'Hosted agent',
    peerNode: null,
    peerAddress: '100.64.0.71',
    createdAt: new Date(NOW).toISOString(),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    requestedScopes: ['workspace:read'],
    oauth: { clientName: 'Hosted agent', redirectHost: 'agent.example.com', redirectKind: 'https' },
  }
  const { host, unmount } = await mount(<PairRequestCard request={request} now={Date.now()} />)
  try {
    const text = host.textContent ?? ''
    assert.match(text, /agent\.example\.com — whoever runs it gets the access/u)
    assert.match(text, /100\.64\.0\.71 \(unverified\)/u)
  } finally {
    unmount()
  }
})

test('a permission taken off a pair request stays off when the request is read again', async () => {
  const request: TailnetPairRequest = {
    id: 'tpr_pair',
    deviceName: 'mac-mini',
    peerNode: 'mac-mini.example.ts.net',
    peerAddress: '100.64.0.72',
    createdAt: new Date(NOW).toISOString(),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    requestedScopes: ['workspace:read', 'machine:operate'],
  }
  const { host, rerender, unmount } = await mount(<PairRequestCard request={request} now={Date.now()} />)
  try {
    const box = () => host.querySelector<HTMLInputElement>('input[id$="machine-operate"]')!
    assert.equal(box().checked, true)
    await act(async () => box().click())
    assert.equal(box().checked, false)
    // Another machine asking, or connecting, pushes the whole list again.
    await rerender(<PairRequestCard request={structuredClone(request)} now={Date.now()} />)
    assert.equal(box().checked, false)
  } finally {
    unmount()
  }
})
