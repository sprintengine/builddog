// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { StudioLocalAppsStatus } from '../../../../shared/studio-local-apps'
import { ConfirmActionHost } from '../actions/confirmAction'

const { useLocalApps } = await import('./LocalAppsSettings')
const { AccessList } = await import('./AccessList')

/** The list as Remote access draws it, holding the apps alone. */
function LocalApps() {
  return <AccessList sources={[useLocalApps()]} />
}

const base: StudioLocalAppsStatus = {
  running: true,
  socketPath: '/Users/dev/Library/Application Support/BuildDog/run/studio.sock',
  lastError: null,
  apps: [
    {
      id: 'sla_1',
      name: 'release-bot',
      scopes: ['conversation:read', 'conversation:create'],
      ceiling: 'manual',
      createdAt: '2026-10-01T09:00:00.000Z',
      lastSeenAt: null,
      toolReach: 'own',
      connected: true,
      toolsets: [],
    },
  ],
  offers: [],
}

let root: Root
let host: HTMLDivElement
let status: StudioLocalAppsStatus
let push: ((next: StudioLocalAppsStatus) => void) | null
const calls: Array<[string, unknown]> = []

beforeEach(() => {
  status = structuredClone(base)
  push = null
  calls.length = 0
  Object.assign(window, {
    api: {
      studioLocalAppsStatus: vi.fn(async () => status),
      studioLocalAppsRevoke: vi.fn(async (id: string) => {
        calls.push(['revoke', id])
        return { ...status, apps: [] }
      }),
      studioLocalAppsOffer: vi.fn(async (input: unknown) => {
        calls.push(['offer', input])
        const offer = {
          id: 'slo_1',
          name: 'ci-runner',
          scopes: ['conversation:read', 'conversation:operate'],
          ceiling: 'auto',
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        }
        return { offer, code: 'sepair_abcdefghijklmnop', status: { ...status, offers: [offer] } }
      }),
      studioLocalAppsCancelOffer: vi.fn(async () => status),
      studioLocalAppsSetReach: vi.fn(async (id: string, reach: string) => {
        calls.push(['reach', [id, reach]])
        return status
      }),
      onStudioLocalAppsChanged: (cb: (next: StudioLocalAppsStatus) => void) => {
        push = cb
        return () => {
          push = null
        }
      },
      clipboardWriteText: vi.fn(async () => undefined),
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function render(): Promise<void> {
  await act(async () =>
    root.render(
      <>
        <LocalApps />
        <ConfirmActionHost />
      </>,
    ),
  )
}
const button = (name: string): HTMLButtonElement => {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === name,
  )
  if (!found) throw new Error(`No button "${name}"`)
  return found
}

const item = (name: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((candidate) =>
    candidate.textContent?.startsWith(name),
  )!
const add = async (name: string): Promise<void> => {
  await act(async () => button('Add').click())
  await act(async () => item(name).click())
}

test('each paired app shows what it may do, its ceiling and whether it is connected, in words', async () => {
  await render()
  expect(host.textContent).toContain('release-bot')
  expect(host.textContent).toContain('Connected·chats up to Manual')
  // In words: a permission's id means nothing to the person who gave it.
  expect(host.textContent).toContain('Can read chats and start chats')
  await act(async () => push?.({ ...status, apps: [{ ...status.apps[0], connected: false }] }))
  expect(host.textContent).toContain('not connected yet·chats up to Manual')
})

test('revoking asks first, then revokes', async () => {
  await render()
  await act(async () => button('Remove access').click())
  expect(document.body.textContent).toContain('Remove access for release-bot?')
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (candidate) => candidate.textContent?.trim() === 'Remove access',
  )!
  await act(async () => confirm.click())
  expect(calls).toEqual([['revoke', 'sla_1']])
  expect(host.textContent).toContain('Nobody but you')
})

test('pairing names the app, picks scopes and a ceiling, and shows the code once', async () => {
  await render()
  await add('Pair an app')
  const name = document.querySelector<HTMLInputElement>('input')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(name, 'ci-runner')
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => button('Make pairing code').click())
  expect(calls).toEqual([
    [
      'offer',
      { name: 'ci-runner', scopes: ['conversation:read', 'conversation:operate'], ceiling: 'auto', toolReach: 'own' },
    ],
  ])
  expect(document.body.textContent).toContain('Pairing code for ci-runner')
  expect(document.body.textContent).toContain('sepair_abcdefghijklmnop')
  expect(host.textContent).toContain('Waiting to pair')
  // Redeemed elsewhere: the code is not left on screen.
  await act(async () => push?.({ ...status, offers: [] }))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.body.textContent).not.toContain('sepair_abcdefghijklmnop')
})

test('a Studio that is not serving the socket shows its apps but offers no pair or revoke', async () => {
  status = {
    ...status,
    running: false,
    lastError: 'BuildDog can’t connect to local apps: Another BuildDog is already serving this data directory.',
  }
  await render()
  await act(async () => button('Add').click())
  expect(item('Pair an app').disabled).toBe(true)
  expect(button('Remove access').disabled).toBe(true)
  expect(host.textContent).toContain('If another copy of BuildDog is running, add and remove apps there.')
})

test('an app that may give agents tools shows what it offers and how far its tools reach', async () => {
  status.apps[0] = {
    ...status.apps[0],
    scopes: ['conversation:read', 'tools:offer'],
    toolsets: [{ name: 'game', title: 'Acme Game', tools: 2, state: 'reconnecting' }],
  }
  await render()
  expect(host.textContent).toContain('Acme Game (game) · 2 tools · reconnecting')
  expect(host.textContent).toContain('Its tools work in')
  expect(host.textContent).toContain('The chats it starts')
})

test('ticking “Give agents tools from this app” asks how far its tools reach', async () => {
  await render()
  await add('Pair an app')
  expect(document.body.textContent).not.toContain('Its tools work in')
  const tick = document.body.querySelector<HTMLInputElement>('#local-app-scope-tools\\:offer')
  expect(document.body.textContent).toContain('Give agents tools from this app')
  expect(tick).not.toBeNull()
  await act(async () => tick!.click())
  expect(document.body.textContent).toContain('Its tools work in')
})
