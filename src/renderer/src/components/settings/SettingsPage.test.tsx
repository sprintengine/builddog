// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { adoptExtensionsDouble } from '../../studio/extensions.double'

vi.mock('../../studio/extensions', () => import('../../studio/extensions.double'))
adoptExtensionsDouble(() => (window as unknown as { api?: object }).api)

// The Settings page as the window mounts it (owner, 2026-12-03: pages, not
// pop-ups): it opens on the section its opener names, writes the section the
// person picks back to the store (which is what the window's history reads),
// follows the store when Back changes it, and leaves by its Chats row. Every
// IPC the panel reaches for on mount answers "nothing".

function stubApi(): void {
  const named: Record<string, unknown> = {
    hostsList: async () => ({ hosts: [], wsl: { available: false } }),
    pluginsList: async () => ({ ok: true, plugins: [] }),
    getGitHubTokenStatus: async () => ({ configured: false }),
    environmentsList: async () => [],
  }
  ;(window as unknown as { api: unknown }).api = new Proxy(named, {
    get(target, key) {
      if (key === 'platform') return 'darwin'
      if (typeof key !== 'string') return undefined
      if (key in target) return target[key]
      return key.startsWith('on') ? () => () => {} : async () => undefined
    },
  })
}

// Loaded ahead, so the page's lazy panel resolves as soon as it is asked for.
await import('./SettingsPanel')
const { default: SettingsPage } = await import('./SettingsPage')
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const { ConfirmDialogProvider } = await import('../ui/ConfirmDialog')
const { useWorkspaceStore } = await import('../../store/workspaceStore')
const { SETTINGS_SURFACE_ID } = await import('../../store/slices/settingsSlice')

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  stubApi()
  useWorkspaceStore.setState({ pluginCatalogEntries: [], activeGlobalSurface: null })
  window.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  useWorkspaceStore.getState().closeSettingsOverlay()
})

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}

// The page loads its panel lazily, as the window does.
async function settleUntil(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !ready(); i += 1) await settle()
}

function selectedSection(): string | null {
  return host.querySelector('[role="tab"][aria-selected="true"]')?.id.replace('settings-tab-', '') ?? null
}

function sectionTab(id: string): HTMLElement {
  const tab = host.querySelector<HTMLElement>(`#settings-tab-${id}`)
  if (!tab) throw new Error(`no ${id} section`)
  return tab
}

async function openPage(initialTab?: string): Promise<void> {
  act(() => useWorkspaceStore.getState().openSettingsOverlay(initialTab ? { initialTab } : undefined))
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <React.Suspense fallback={null}>
          <SettingsPage />
        </React.Suspense>
      </ConfirmDialogProvider>,
    ),
  )
  await settleUntil(() => selectedSection() !== null)
}

test('Settings opens as a page on the section a deep link names', async () => {
  await openPage('appearance')
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBe(SETTINGS_SURFACE_ID)
  expect(useWorkspaceStore.getState().activeModalSurface).toBeNull()
  expect(selectedSection()).toBe('appearance')
})

test('a plain open shows General', async () => {
  await openPage()
  expect(selectedSection()).toBe('general')
})

test('the section the person picks is written back, and a step back in history moves the page', async () => {
  await openPage('general')
  await act(async () => sectionTab('appearance').click())
  await settle()
  expect(selectedSection()).toBe('appearance')
  expect(useWorkspaceStore.getState().settingsOverlay.initialTab).toBe('appearance')

  // Back writes the section the history entry names, as `showNavLocation` does.
  act(() => useWorkspaceStore.getState().openSettingsOverlay({ initialTab: 'general' }))
  await settle()
  expect(selectedSection()).toBe('general')
})

test('a section reached with the arrow keys moves the history entry, and a click adds one', async () => {
  // The integration review's F5: arrowing down the list made a Back stop of
  // every section passed. The store now says when the move was by arrow, and
  // the window's history moves its entry rather than adding one.
  await openPage('general')
  await act(async () => {
    sectionTab('general').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
  })
  await settle()
  const afterArrow = useWorkspaceStore.getState().settingsOverlay
  expect(afterArrow.initialTab).not.toBe('general')
  expect(afterArrow.sectionMovedInPlace).toBe(true)

  await act(async () => sectionTab('appearance').click())
  await settle()
  expect(useWorkspaceStore.getState().settingsOverlay.initialTab).toBe('appearance')
  expect(useWorkspaceStore.getState().settingsOverlay.sectionMovedInPlace).toBeUndefined()
})

test('the Chats row leaves the page and shows the chats', async () => {
  await openPage('agents')
  const chats = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Chats')
  expect(chats, 'the row back to the chats heads the sections').toBeTruthy()
  await act(async () => chats!.click())
  await settle()
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBeNull()
  expect(useWorkspaceStore.getState().settingsOverlay.initialTab, 'the next plain open starts on General').toBeNull()
})
