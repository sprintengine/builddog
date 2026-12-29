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

test('Back to chats leaves the page and shows the chats', async () => {
  await openPage('agents')
  const chats = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Back to chats')
  expect(chats, 'the row back to the chats heads the sections').toBeTruthy()
  await act(async () => chats!.click())
  await settle()
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBeNull()
  expect(useWorkspaceStore.getState().settingsOverlay.initialTab, 'the next plain open starts on General').toBeNull()
})

function typeInSearch(text: string): void {
  const field = host.querySelector<HTMLInputElement>('input[type="search"]')
  if (!field) throw new Error('no search field')
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  setValue?.call(field, text)
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
}

function dimmedSections(): string[] {
  return [...host.querySelectorAll('[role="tab"]')]
    .filter((tab) => tab.className.includes('opacity-35'))
    .map((tab) => tab.id.replace('settings-tab-', ''))
}

test('searching moves to the section of the best match, dims the others and lights the setting', async () => {
  await openPage('general')
  await act(async () => typeInSearch('window mat'))
  await settle()
  expect(selectedSection()).toBe('appearance')
  // Every section is still there; only Appearance holds something found.
  expect(host.querySelectorAll('[role="tab"]').length).toBeGreaterThan(10)
  expect(dimmedSections()).not.toContain('appearance')
  expect(dimmedSections()).toContain('general')
  expect(host.querySelectorAll('.settings-spotlight-dim')).toHaveLength(1)

  // Emptying the field puts everything back.
  await act(async () => typeInSearch(''))
  await settle()
  expect(dimmedSections()).toEqual([])
  expect(host.querySelector('.settings-spotlight-dim')).toBeNull()
  expect(selectedSection()).toBe('appearance')
})

test('a section found by its name is shown whole', async () => {
  await openPage('appearance')
  await act(async () => typeInSearch('general'))
  await settle()
  expect(selectedSection()).toBe('general')
  expect(dimmedSections()).not.toContain('general')
  expect(host.querySelector('.settings-spotlight-dim')).toBeNull()
})

test('the arrow keys step through the sections that hold something found', async () => {
  await openPage('general')
  await act(async () => typeInSearch('chat'))
  await settle()
  // The Chats page is found by its own name, so it is the best match.
  expect(selectedSection()).toBe('chats')
  expect(dimmedSections()).not.toContain('sidebar')
  expect(dimmedSections()).toContain('general')

  const field = host.querySelector<HTMLInputElement>('input[type="search"]')
  await act(async () => {
    field?.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
  })
  await settle()
  expect(selectedSection()).toBe('sidebar')
  expect(host.querySelectorAll('.settings-spotlight-dim')).toHaveLength(1)
})

test('Enter goes on to the found setting’s control, and each section says how many it holds', async () => {
  // jsdom lays nothing out: a box that holds a control is as wide as the page, and a label's column is not.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return { left: 0, top: 0, width: this.querySelector('button, input') ? 720 : 500, height: 40 } as DOMRect
  })
  await openPage('general')
  await act(async () => typeInSearch('chat width'))
  await settle()
  expect(sectionTab('appearance').getAttribute('aria-label')).toBe('Appearance, 1 found')
  const field = host.querySelector<HTMLInputElement>('input[type="search"]')!
  await act(async () => {
    field.focus()
    field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  const group = document.activeElement?.closest('[role="radiogroup"], [role="group"], [role="tablist"]')
  expect(group?.getAttribute('aria-label')).toBe('Chat width')
  vi.restoreAllMocks()
})

test('"/" and Cmd+F go to the search, and a field keeps its slash', async () => {
  await openPage('advanced')
  const press = (target: Element, key: string, metaKey = false) =>
    act(async () => {
      target.dispatchEvent(new window.KeyboardEvent('keydown', { key, metaKey, bubbles: true, cancelable: true }))
    })
  const field = host.querySelector<HTMLInputElement>('input[type="search"]')!
  await press(sectionTab('advanced'), '/')
  expect(document.activeElement).toBe(field)

  const minutes = host.querySelector<HTMLInputElement>('#terminal-idle-suspend-minutes')!
  await act(async () => minutes.focus())
  await press(minutes, '/')
  expect(document.activeElement).toBe(minutes)
  await press(minutes, 'f', true)
  expect(document.activeElement).toBe(field)
})

test('"/" pressed before the page has drawn keeps its place in the search', async () => {
  const frames: FrameRequestCallback[] = []
  const later = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame))
  await openPage('advanced')
  await act(async () => {
    sectionTab('advanced').dispatchEvent(
      new window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true }),
    )
  })
  await act(async () => frames.splice(0).forEach((frame) => frame(0)))
  later.mockRestore()
  expect(document.activeElement).toBe(host.querySelector('input[type="search"]'))
})

test('a search with no match says so in place of the page, until it is cleared or a section is chosen', async () => {
  await openPage('general')
  const page = () => host.querySelector<HTMLElement>('#settings-panel-general')!.parentElement!
  const none = () => host.querySelector('[role="status"]')
  await act(async () => typeInSearch('zzzz'))
  await settle()
  expect(none()?.textContent).toContain('No settings match “zzzz”')
  expect(dimmedSections()).toContain('general')
  // Kept, so that what was typed in it is still there.
  expect(page().hidden).toBe(true)

  const clear = Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Clear search')!
  await act(async () => clear.click())
  await settle()
  expect(page().hidden).toBe(false)
  expect(none()?.textContent ?? '').not.toContain('zzzz')
  expect((document.activeElement as HTMLInputElement).type).toBe('search')

  await act(async () => typeInSearch('zzzz'))
  await act(async () => host.querySelector<HTMLElement>('#settings-tab-general')!.click())
  await settle()
  expect(page().hidden).toBe(false)
  expect(host.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('')
})

test('an old section’s id opens the page that it folded into', async () => {
  const scrolled: string[] = []
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolled.push(this.id)
  }
  for (const [old, page] of [
    ['settled-chats', 'chats'],
    ['github', 'git'],
    ['trackers', 'git'],
    ['log', 'advanced'],
  ] as const) {
    await openPage(old)
    await settle()
    expect(selectedSection()).toBe(page)
  }
  // The Log is the last part of Advanced, so its old link shows it.
  expect(host.querySelector('#settings-part-log')).not.toBeNull()
  expect(scrolled).toContain('settings-part-log')
})

test('the terminal row that the keep-running count folded into reads and writes both stored values', async () => {
  useWorkspaceStore.getState().setTerminalIdleSuspendMinutes(45)
  useWorkspaceStore.getState().setTerminalKeepRecentAlive(7)
  await openPage('advanced')
  const minutes = host.querySelector<HTMLInputElement>('#terminal-idle-suspend-minutes')!
  const kept = host.querySelector<HTMLInputElement>(
    'input[aria-label="Number of recent terminals that are never paused"]',
  )!
  expect(minutes.value).toBe('45')
  expect(kept.value).toBe('7')
  // Both fields sit in the one row.
  expect(minutes.parentElement?.contains(kept)).toBe(true)

  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(kept, '2')
    kept.dispatchEvent(new Event('input', { bubbles: true }))
    kept.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
  expect(useWorkspaceStore.getState().appSettings.terminalKeepRecentAlive).toBe(2)
  expect(useWorkspaceStore.getState().appSettings.terminalIdleSuspendMinutes).toBe(45)
})

test('a toast that opens one log entry leaves the scrolling to that entry', async () => {
  const { requestLogEntry } = await import('../../utils/logEntries')
  const scrolled: string[] = []
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolled.push(this.id)
  }
  requestLogEntry('no-such-entry')
  await openPage('log')
  await settle()
  expect(selectedSection()).toBe('advanced')
  expect(scrolled).not.toContain('settings-part-log')
})
