import assert from 'node:assert/strict'

// The tabs that a chat's layout gives the tools. The agent's summary
// (AgentCardTab) lists the tools open beside the chat and opens new ones, and
// each open tool's row has a menu for its window. A tool's own tab (PaneTabSlot)
// is an empty slot that tells the pane where to draw the tool.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { Workspace, WorkspacePaneState } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'
import { takePaneReveal } from './paneReveal'
import { paneSlotElement } from './paneSlots'

// The panel's reading of the checkout watches git over the bridge; what it says
// is the sidebar's own reading, tested with the sidebar.
vi.mock('./panel/useWorkspaceCheckoutFacts', () => ({
  useWorkspaceCheckoutFacts: () => ({ branch: null, changes: null }),
}))

const WS = 'ws-agent-card'

let dom: JSDOM
let root: Root | null = null
let host: HTMLElement | null = null

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  const domWindow = dom.window as unknown as Record<string, unknown>
  anyGlobal.window = domWindow
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.HTMLButtonElement = dom.window.HTMLButtonElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.CustomEvent = dom.window.CustomEvent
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
  // Every bridge call answers with nothing, but for opening a pop-out window,
  // which answers that it opened.
  domWindow.api = new Proxy(apiTarget, {
    get: (target, key: string) =>
      key in target
        ? target[key]
        : // A subscription answers with its unsubscribe, as the preload's do.
          /^on[A-Z]/u.test(key)
          ? () => () => {}
          : () => Promise.resolve(undefined),
  })
})

const popOutRequests: unknown[] = []
const apiTarget: Record<string, unknown> = {
  platform: 'darwin',
  // A subscription answers with its unsubscribe, as the preload's do: the
  // agent pill reads the chats' file trail, which subscribes on mount.
  onConversationEvent: () => () => {},
  panePopOutOpen: (input: unknown) => {
    popOutRequests.push(input)
    return Promise.resolve({ ok: true })
  },
}

afterEach(() => {
  popOutRequests.length = 0
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function paneOf() {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  return chatViewOfWorkspace(useWorkspaceStore.getState(), WS)?.paneState
}

async function seed(paneState: WorkspacePaneState): Promise<void> {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.setState({
    ...windowViewsOf([
      { id: WS, name: 'Card', folderPath: '/Users/dev/card', agents: {}, paneState } as unknown as Workspace,
    ] as SeedRecord[]),
  })
}

async function renderCard(paneState: WorkspacePaneState): Promise<HTMLElement> {
  await seed(paneState)
  const { AgentCardTab } = await import('./PaneLayoutTabs')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(React.createElement(AgentCardTab, { workspaceId: WS }))
  })
  return host
}

function button(container: HTMLElement, name: string): HTMLButtonElement | null {
  return (
    [...container.querySelectorAll('button')].find(
      (candidate) => candidate.getAttribute('aria-label') === name || candidate.textContent?.trim().startsWith(name),
    ) ?? null
  )
}

function menuItem(name: string): HTMLButtonElement | null {
  return (
    [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (item) => item.textContent?.trim() === name,
    ) ?? null
  )
}

async function openRowMenu(container: HTMLElement, tabId: string): Promise<void> {
  const row = container.querySelector<HTMLElement>(`[data-open-now-tab="${tabId}"]`)
  assert.ok(row, `the summary lists tab ${tabId}`)
  await act(async () => {
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }))
  })
}

test('a row of the agent summary opens a tool, which comes forward in the layout', async () => {
  const container = await renderCard({ open: true, activeTabId: null, tabs: [] })
  const libraryRow = [...container.querySelectorAll<HTMLButtonElement>('[data-panel-row="action"]')].find((row) =>
    row.textContent?.startsWith('Library'),
  )
  assert.ok(libraryRow, 'the summary offers the Library')
  takePaneReveal(WS)
  act(() => libraryRow.click())
  const library = (await paneOf())?.tabs.find((tab) => tab.kind === 'library')
  assert.ok(library, 'the click made a Library tab')
  assert.equal(takePaneReveal(WS), library.id)
})

test("an open tool's row menu closes it, or pops out just that tool", async () => {
  const container = await renderCard({
    open: true,
    activeTabId: 't1',
    tabs: [
      { id: 't1', kind: 'files' },
      { id: 't2', kind: 'git' },
    ],
  })
  await openRowMenu(container, 't2')
  assert.ok(menuItem('Close'))
  const popOut = menuItem('Pop out')
  assert.ok(popOut)
  await act(async () => {
    popOut.click()
  })
  assert.equal(popOutRequests.length, 1, 'one window is asked for')
  const pane = await paneOf()
  assert.equal(
    pane?.tabs.find((tab) => tab.id === 't2')?.poppedOut,
    (popOutRequests[0] as { popOutId: string }).popOutId,
  )
  assert.equal(pane?.tabs.find((tab) => tab.id === 't1')?.poppedOut, undefined)
  assert.equal(pane?.activeTabId, 't1')
})

test("a popped-out tool's row menu offers its window and the way back", async () => {
  const container = await renderCard({
    open: true,
    activeTabId: 't1',
    tabs: [
      { id: 't1', kind: 'files' },
      { id: 't2', kind: 'git', poppedOut: 'pop-elsewhere' },
    ],
  })
  await openRowMenu(container, 't2')
  assert.equal(menuItem('Pop out'), null)
  assert.ok(menuItem('Show window'))
  const bringBack = menuItem('Bring back')
  assert.ok(bringBack)
  await act(async () => {
    bringBack.click()
  })
  const pane = await paneOf()
  assert.equal(pane?.tabs.find((candidate) => candidate.id === 't2')?.poppedOut, undefined)
  assert.equal(pane?.activeTabId, 't2', 'back, it is the active tool')
  assert.equal(popOutRequests.length, 0, 'bringing a tool back opens no window')
})

// ⌘T: the window routes `pane.add` to the agent summary on screen, which opens
// its "+" list as a click on "+" would. Another workspace's command is not this one's.
test('the "+" list opens from the keyboard command for this workspace only', async () => {
  const { dispatchPanelCommandEvent } = await import('../../../utils/panelCommands')
  const container = await renderCard({ open: true, activeTabId: 't1', tabs: [{ id: 't1', kind: 'files' }] })
  const browserRow = () =>
    [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) =>
      item.textContent?.startsWith('Browser'),
    ) ?? null
  act(() => dispatchPanelCommandEvent('pane.add', 'ws-another'))
  assert.equal(browserRow(), null, 'a command for another workspace leaves this list shut')
  act(() => dispatchPanelCommandEvent('pane.add', WS))
  assert.ok(browserRow(), 'the list shows what can be opened')
  assert.equal(button(container, 'Open in the pane')?.getAttribute('aria-expanded'), 'true')
  act(() => browserRow()!.click())
  assert.equal(browserRow(), null, 'picking a row closes the list')
  assert.ok(
    (await paneOf())?.tabs.some((tab) => tab.kind === 'browser'),
    'and opens what was picked',
  )
})

test("a tool's tab registers its slot while it is drawn, and takes it away after", async () => {
  const { PaneTabSlot } = await import('./PaneLayoutTabs')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(React.createElement(PaneTabSlot, { workspaceId: WS, paneTabId: 't1' }))
  })
  assert.equal(paneSlotElement(WS, 't1'), host.querySelector('[data-pane-slot="t1"]'))
  act(() => root?.unmount())
  root = null
  assert.equal(paneSlotElement(WS, 't1'), null)
})

test('the "+" of a strip of chats offers a new agent first, then the tools', async () => {
  await seed({ open: false, activeTabId: null, tabs: [] })
  const { PaneStripAddMenu } = await import('./PaneLayoutTabs')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  let started = 0
  act(() => {
    root?.render(
      React.createElement(PaneStripAddMenu, { workspaceId: WS, tabsetId: 'chats', onNewAgent: () => (started += 1) }),
    )
  })
  const trigger = button(host, 'Open a tab here')
  assert.ok(trigger)
  await act(async () => trigger.click())
  const rows = [...dom.window.document.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent?.trim())
  assert.equal(rows[0], 'New agent')
  assert.ok(rows.some((row) => row?.startsWith('Files')))
  await act(async () => menuItem('New agent')?.click())
  assert.equal(started, 1)
  assert.equal(menuItem('New agent'), null, 'the menu closes behind the pick')

  await act(async () => trigger.click())
  const browser = [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((row) =>
    row.textContent?.trim().startsWith('Browser'),
  )
  await act(async () => browser?.click())
  assert.equal((await paneOf())?.tabs[0]?.kind, 'browser')
  assert.equal(started, 1)
})
