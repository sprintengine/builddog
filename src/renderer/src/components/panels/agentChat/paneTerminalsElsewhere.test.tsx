// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { EnvironmentEntry } from '../../../../../shared/environments'
import { watchEnvironments, resetEnvironmentsForTests } from '../../../hooks/useEnvironments'
import { withEnvironmentStudio } from '../../../studio/environmentStudio'
import { fakePairedStudios, PAIRED_STUDIO_CAPABILITIES } from '../../../studio/environmentStudio.double'
import { resetServerTerminalsForTests } from '../../../studio/serverTerminals'
import { useWorkspaceStore } from '../../../store/workspaceStore'

// Whether a chat on another machine is offered a terminal is that machine's
// server's to say. A WSL distribution's server never runs one, whichever
// computer asks it, so a chat that a paired desktop carries this window to is
// told which desktop opens it instead.

const DISTRO = 'env-ubuntu-0000000000001'
const ROUTE = `relay:pair-1.${DISTRO}`
const KEY = `${DISTRO}:far-chat`
const target = { route: ROUTE, name: 'Ubuntu' }

const entry = (extra: Partial<EnvironmentEntry> = {}): EnvironmentEntry => ({
  environmentId: DISTRO as never,
  displayName: 'Ubuntu',
  routes: [{ kind: 'relay', via: 'pair-1', environment: DISTRO as never }],
  machine: { kind: 'paired', name: 'mac-mini', carried: true },
  descriptor: null,
  connection: { state: 'up', detail: null, lastReachedAt: null },
  compatibility: 'compatible',
  carriedMachine: 'wsl',
  ...extra,
})

let root: Root
let stopWatching: () => void = () => undefined

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot(document.getElementById('root')!)
  useWorkspaceStore.setState({
    workspaces: [],
    chatViews: [
      {
        key: KEY,
        chatId: 'far-chat',
        route: ROUTE,
        environmentId: DISTRO,
        layoutModel: { global: {}, layout: { type: 'row', children: [] } },
        layoutEditedAt: 0,
      },
    ] as never,
    workspaceWindows: [{ id: 'primary', kind: 'primary', chats: [KEY], activeChat: KEY }] as never,
  })
})

afterEach(async () => {
  await act(async () => root.unmount())
  stopWatching()
  resetEnvironmentsForTests()
  resetServerTerminalsForTests()
  vi.unstubAllGlobals()
})

async function machine(capabilities: readonly string[], listed: EnvironmentEntry) {
  const api = {
    platform: 'darwin',
    environmentsList: async () => [listed],
    onEnvironmentsChanged: () => () => undefined,
  }
  Object.assign(window, { api })
  vi.stubGlobal(
    'matchMedia',
    () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) as never,
  )
  fakePairedStudios(api, {}, { capabilities })
  stopWatching = watchEnvironments(() => undefined)
  await act(async () => undefined)
}

/** The Terminal row of the chat's "+" menu, opened. */
async function openMenu(): Promise<HTMLButtonElement> {
  const { PaneStripAddMenu } = await import('../../workspace/pane/PaneLayoutTabs')
  await act(async () => root.render(<PaneStripAddMenu workspaceId={KEY} tabsetId="chats" />))
  await act(async () => document.querySelector<HTMLButtonElement>('#root button')!.click())
  return [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((row) =>
    row.textContent?.startsWith('Terminal'),
  )!
}

test('a chat whose server runs no terminals is not offered one, and says which desktop opens it', async () => {
  await machine(PAIRED_STUDIO_CAPABILITIES, entry())
  // Not heard from yet: nothing says that it cannot.
  const { paneReachNow } = await import('./paneChat')
  expect(paneReachNow(KEY).terminal).not.toBeNull()
  // The menu's own ask for that machine's panels is what hears from it here.
  expect((await openMenu()).disabled).toBe(true)

  // A Terminal tab that is open already says so in place of an error from the server.
  const { default: PlainTerminalPanel } = await import('../PlainTerminalPanel')
  await act(async () => root.render(<PlainTerminalPanel workspaceId={KEY} terminalId="t1" />))
  expect(document.getElementById('root')!.textContent).toBe(
    'Terminals for this chat open only on mac-mini. Open the chat there to use one.',
  )
})

test('a chat whose server runs terminals is offered one, whatever kind of machine it is', async () => {
  await machine([...PAIRED_STUDIO_CAPABILITIES, 'terminals'], entry())
  await act(async () => withEnvironmentStudio(target, async () => undefined))
  expect((await openMenu()).disabled).toBe(false)
})

test('a machine that is no WSL distribution is not said to open its terminals on the desktop that carries it', async () => {
  await machine(PAIRED_STUDIO_CAPABILITIES, entry({ carriedMachine: 'ssh', displayName: 'build-box' }))
  await act(async () => withEnvironmentStudio(target, async () => undefined))
  const { paneReachNow } = await import('./paneChat')
  expect(paneReachNow(KEY)).toMatchObject({
    terminal: null,
    noTerminal: 'BuildDog on build-box can’t run terminals. Open one on that machine itself.',
  })
})
