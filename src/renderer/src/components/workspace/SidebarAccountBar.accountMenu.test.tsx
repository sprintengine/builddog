import assert from 'node:assert/strict'

// The account menu is identity, Usage, Remote, Sessions, Processes and the way
// in or out, on the sliding menu that every menu with pages is made of. The app
// is open source and signing in unlocks nothing (owner ruling 2026-09-27), so no
// plan, tier or upgrade may appear on it. It opens signed out too, because Remote
// and Sessions are not an account's, and the web client is always signed out.
// This renders the real surface, because an upgrade row or a plan label is a
// regression in what the element shows.
import { JSDOM } from 'jsdom'

import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import SidebarAccountBar from './SidebarAccountBar'
import type { SprintEngineAuthState } from '../../../../shared/electron-api'
import { test } from 'vitest'

test('SidebarAccountBar.accountMenu', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  const domWindow = dom.window as unknown as Record<string, unknown>
  anyGlobal.window = domWindow
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.localStorage = dom.window.localStorage
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  class FakeResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  anyGlobal.ResizeObserver = FakeResizeObserver
  domWindow.ResizeObserver = FakeResizeObserver
  dom.window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof dom.window.matchMedia
  domWindow.api = {}

  function state(message: string | null = null): SprintEngineAuthState {
    return {
      authenticated: true,
      user: { id: 'u1', email: 'dev@example.com', displayName: 'Dev Person', photoUrl: null },
      selectedOrganization: { id: 'o1', name: 'Acme', slug: 'acme', type: 'team' },
      status: 'signed_in',
      message,
    }
  }
  let retries = 0

  function render(authState: SprintEngineAuthState, extra: Record<string, unknown> = {}): HTMLElement {
    const host = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(host)
    const root = createRoot(host as unknown as Element)
    act(() => {
      root.render(
        React.createElement(SidebarAccountBar, {
          collapsed: false,
          authState,
          authMessage: authState.message,
          accountOpen: true,
          setAccountOpen: () => {},
          startLogin: () => {},
          refreshAuthState: () => {
            retries += 1
          },
          logout: () => {},
          openSettings: () => {},
          settingsOpen: false,
          ...extra,
        }),
      )
    })
    return dom.window.document.body as unknown as HTMLElement
  }

  function texts(): string[] {
    const buttons = [...dom.window.document.querySelectorAll('button')] as HTMLElement[]
    return buttons.map((button) => (button.textContent ?? '').trim())
  }

  // Signed in: who, which organisation, and the way out. No plan, no upgrade.
  render(state())
  const body = (): string => dom.window.document.body.textContent ?? ''
  assert.ok(body().includes('Dev Person'), 'the name is shown')
  assert.ok(body().includes('dev@example.com'), 'the address is shown')
  assert.ok(body().includes('Acme'), 'the organisation is shown')
  assert.deepEqual(
    texts().filter((text) => text === 'Sign out'),
    ['Sign out'],
    'sign-out is offered',
  )
  for (const word of ['Upgrade', 'Pro', 'Free', 'plan', 'Plan']) {
    assert.ok(!new RegExp(`\\b${word}\\b`).test(body()), `no "${word}" on the account menu`)
  }
  assert.ok(!texts().includes('Try again'), 'nothing to retry while the account read is fine')
  dom.window.document.body.innerHTML = ''

  // A failed account read says so and offers a retry, which refreshes the account.
  render(state('The SprintEngine account service could not be reached.'))
  assert.ok(body().includes('could not be reached'), 'the message is shown')
  const retry = [...dom.window.document.querySelectorAll('button')].find(
    (button) => (button.textContent ?? '').trim() === 'Try again',
  ) as HTMLButtonElement | undefined
  assert.ok(retry, 'a retry is offered')
  act(() => retry.click())
  assert.equal(retries, 1, 'the retry refreshes the account')
  dom.window.document.body.innerHTML = ''

  // The cluster is the account control and the gear, nothing else (app
  // shell, 2026-09-05): the modal-surface trigger glyphs that used to render
  // before the gear are rows of the sidebar's Extensions section now — see
  // ExtensionsRail.test.tsx for that contract.
  render(state())
  assert.ok(dom.window.document.querySelector('button[aria-label="Settings"]'), 'the gear keeps its slot')
  assert.deepEqual(
    [...dom.window.document.querySelectorAll('button[aria-label]')]
      .map((button) => button.getAttribute('aria-label') ?? '')
      .filter((label) => label !== 'Settings' && !label.startsWith('Account')),
    [],
    'the cluster is exactly the account control and the gear — no trigger glyphs',
  )

  dom.window.document.body.innerHTML = ''

  // Signed out it still opens, with the rows that are not an account's and the
  // way in. It is the sliding menu (shell-menu-account): Usage is one click to
  // its page, and Remote, Sessions and Processes slide to their lists, which
  // the back arrow, ArrowLeft and Escape slide back from.
  let closed = 0
  let signIns = 0
  let usageOpened = 0
  const signedOut: SprintEngineAuthState = {
    authenticated: false,
    user: null,
    selectedOrganization: null,
    status: 'signed_out',
    message: null,
  }
  const page = (name: string) => React.createElement('div', { 'data-test-page': name }, `${name} list`)
  render(signedOut, {
    remoteRow: { meta: '2 machines', content: page('remote'), width: 360 },
    sessionsRow: { meta: '3 running', content: page('sessions'), width: 420 },
    processesRow: { meta: '1 left behind', content: page('processes'), width: 440 },
    accountBadge: { count: 3, tone: 'good', label: '3 sessions running' },
    openUsage: () => {
      usageOpened += 1
    },
    setAccountOpen: () => {
      closed += 1
    },
    startLogin: () => {
      signIns += 1
    },
  })
  assert.ok(body().includes('Not signed in'), 'it says so')
  const doc = dom.window.document
  const row = (name: string) =>
    [...doc.querySelectorAll('[data-account-item="true"]')].find((item) =>
      (item.textContent ?? '').trim().startsWith(name),
    ) as HTMLButtonElement | undefined
  const menu = () => doc.querySelector('[data-sliding-menu="true"]') as HTMLElement
  const inView = () => doc.querySelector('[data-sliding-menu-page][data-active="true"]') as HTMLElement
  // The page's width, held inside the window: `min(<px>, <window less a margin>)`.
  const widthOf = () => /^min\((\d+)px,/.exec(menu().style.width)?.[1]
  assert.ok(menu(), 'the account menu is the sliding menu')
  assert.equal(widthOf(), '256', 'its first page is as wide as the menu was')
  assert.deepEqual(
    [...doc.querySelectorAll('[data-account-item="true"]')].map((item) =>
      (item.textContent ?? '').trim().replace(/\s+/g, ' '),
    ),
    ['Usage', 'Remote2 machines', 'Sessions3 running', 'Processes1 left behind', 'Sign in'],
    'Usage first, the three that slide, then the way in',
  )
  assert.equal(row('Usage')?.getAttribute('aria-haspopup'), null, 'Usage opens its page in one click')
  for (const name of ['Remote', 'Sessions', 'Processes']) {
    assert.equal(row(name)?.getAttribute('aria-haspopup'), 'menu', `${name} slides to a page`)
  }

  // Sessions slides to its list, at its own width, with its name at the head.
  act(() => row('Sessions')?.click())
  assert.equal(menu().getAttribute('data-depth'), '2', 'one page deeper')
  assert.equal(inView().getAttribute('aria-label'), 'Sessions', 'the page is named by its title')
  assert.ok(inView().querySelector('[data-test-page="sessions"]'), 'and holds the sessions list')
  assert.equal(widthOf(), '420', 'the menu takes the page’s width')
  assert.equal(closed, 0, 'sliding is not closing')
  assert.equal(row('Sessions')?.getAttribute('aria-expanded'), 'true', 'the row that opened it says so')
  assert.ok(row('Sessions')?.closest('[inert]'), 'and the first page is out of reach while the list is in view')

  // The back arrow slides back.
  const back = inView().querySelector('[data-sliding-menu-back="true"]') as HTMLButtonElement
  act(() => back.click())
  assert.equal(menu().getAttribute('data-depth'), '1', 'back on the first page')
  assert.equal(widthOf(), '256', 'at the first page’s width again')

  // Escape on a page slides back, and does not close the menu.
  act(() => row('Remote')?.click())
  assert.equal(inView().getAttribute('aria-label'), 'Remote')
  act(() => {
    inView().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(menu().getAttribute('data-depth'), '1', 'Escape went back a page')
  assert.equal(closed, 0, 'and left the menu open')

  // ArrowRight on a row that slides opens its page, as in every sliding menu.
  act(() => {
    row('Processes')?.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  assert.equal(inView().getAttribute('aria-label'), 'Processes')
  assert.equal(widthOf(), '440')
  act(() => {
    inView().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  })
  assert.equal(menu().getAttribute('data-depth'), '1', 'ArrowLeft went back a page')

  // Usage opens the usage page and closes the menu behind it.
  act(() => row('Usage')?.click())
  assert.equal(usageOpened, 1, 'Usage opens its page')
  assert.equal(closed, 1, 'and the menu closes behind it')
  act(() => row('Sign in')?.click())
  assert.equal(signIns, 1, 'signing in is the menu’s last row')
  const trigger = doc.querySelector('[data-account-trigger]')
  assert.equal(
    trigger?.getAttribute('aria-label'),
    'Account · Your account, 3 sessions running',
    'the avatar says what it wears',
  )
  assert.equal(trigger?.textContent?.trim(), '3', 'it wears the count those rows would otherwise hide')
  doc.body.innerHTML = ''

  // Asked from outside for a page (an OS notification about a pair request),
  // the menu opens at that page, with its back arrow to the first.
  render(signedOut, {
    remoteRow: { meta: '1 waiting', content: page('remote'), width: 360 },
    openAt: { page: 'remote', request: 1 },
  })
  assert.equal(menu().getAttribute('data-depth'), '2', 'it opens one page deep')
  assert.equal(inView().getAttribute('aria-label'), 'Remote', 'at Remote')
  assert.ok(inView().querySelector('[data-test-page="remote"]'))
  act(() => (inView().querySelector('[data-sliding-menu-back="true"]') as HTMLButtonElement).click())
  assert.ok(row('Remote'), 'and goes back to the first page')
  doc.body.innerHTML = ''

  // A second ask while the menu is open (another notification) starts the menu
  // over at that page, and focus goes into the page rather than to the body,
  // so the keys still reach the menu.
  {
    const host = doc.createElement('div')
    doc.body.appendChild(host)
    const root = createRoot(host as unknown as Element)
    const props = (openAt: { page: 'remote'; request: number }) =>
      React.createElement(SidebarAccountBar, {
        collapsed: true,
        authState: signedOut,
        authMessage: null,
        accountOpen: true,
        setAccountOpen: () => {},
        startLogin: () => {},
        refreshAuthState: () => {},
        logout: () => {},
        openSettings: () => {},
        settingsOpen: false,
        remoteRow: { meta: null, content: page('remote'), width: 360 },
        sessionsRow: { meta: null, content: page('sessions') },
        openAt,
      })
    act(() => root.render(props({ page: 'remote', request: 1 })))
    act(() => (inView().querySelector('[data-sliding-menu-back="true"]') as HTMLButtonElement).click())
    act(() => row('Sessions')?.click())
    assert.equal(inView().getAttribute('aria-label'), 'Sessions')
    act(() => root.render(props({ page: 'remote', request: 2 })))
    assert.equal(inView().getAttribute('aria-label'), 'Remote', 'the new ask starts over at Remote')
    assert.ok(inView().contains(doc.activeElement), 'and focus is on the page in view')
    act(() => root.unmount())
    doc.body.innerHTML = ''
  }

  console.log('SidebarAccountBar.accountMenu.test.tsx: ok')
})
