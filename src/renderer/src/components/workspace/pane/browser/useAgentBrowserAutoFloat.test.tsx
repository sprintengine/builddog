import assert from 'node:assert/strict'

// The floating player coming up by itself, as the pane column wires it: an
// agent taking a page that is not on screen in the layout, and an agent's
// browser.open. The pane itself is stubbed; what is under test is what the
// column does to the store.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { BrowserTabState } from '../../../../../../shared/browser'
import type { Workspace, WorkspacePaneState } from '../../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { windowViewsOf, type SeedRecord } from '../../../../utils/windowViews.test-helper'
import { registerPaneSlot } from '../paneSlots'
import { takePaneReveal } from '../paneReveal'

vi.mock('../WorkspacePane', () => ({ default: () => null }))

const WS = 'ws-auto-float'

let dom: JSDOM
let root: Root | null = null
let host: HTMLElement | null = null
const listeners = new Map<string, (payload: unknown) => void>()
let tabCounter = 0
const shownSlots: string[] = []

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  const domWindow = dom.window as unknown as Record<string, unknown>
  anyGlobal.window = domWindow
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Node = dom.window.Node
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
  // Subscriptions are kept so a test can play main's side; everything else
  // answers with nothing.
  domWindow.api = new Proxy({ platform: 'darwin' } as Record<string, unknown>, {
    get: (target, key: string) => {
      if (key in target) return target[key]
      if (key.startsWith('on'))
        return (callback: (payload: unknown) => void) => {
          listeners.set(key, callback)
          return () => listeners.delete(key)
        }
      return () => Promise.resolve(undefined)
    },
  })
})

afterEach(() => {
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  listeners.clear()
  for (const tabId of shownSlots.splice(0)) registerPaneSlot(WS, tabId, null)
})

/** Puts a tab's slot on screen in the layout, as a drawn layout would. */
function showOnScreen(tabId: string): void {
  const slot = {
    isConnected: true,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
  } as unknown as HTMLElement
  registerPaneSlot(WS, tabId, slot)
  shownSlots.push(tabId)
}

async function store() {
  return (await import('../../../../store/workspaceStore')).useWorkspaceStore
}

/** A fresh browser tab id per test: the tracker is the window's, and outlives a test. */
function freshTabId(): string {
  tabCounter += 1
  return `page-${tabCounter}`
}

async function renderColumn(paneState: WorkspacePaneState, options: { autoFloat?: boolean } = {}) {
  const useWorkspaceStore = await store()
  useWorkspaceStore.setState((state) => ({
    ...windowViewsOf([
      { id: WS, name: 'Chat', folderPath: '/Users/dev/app', agents: {}, paneState } as unknown as Workspace,
    ] as SeedRecord[]),
    appSettings: { ...state.appSettings, browserAutoFloatAgentPreview: options.autoFloat ?? true },
  }))
  const { WorkspacePaneColumn } = await import('../WorkspacePaneColumn')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(
      React.createElement(WorkspacePaneColumn, {
        activeWorkspaceId: WS,
        renderedWorkspaceIds: [WS],
        windowWorkspaceIds: new Set([WS]),
      }),
    )
  })
}

function report(tabId: string, controller: BrowserTabState['controller']): void {
  const listener = listeners.get('onBrowserState')
  assert.ok(listener, 'the column listens to main’s browser reports')
  act(() => listener({ tabId, controller, url: 'http://localhost:5173/', title: 'Preview' } as BrowserTabState))
}

async function pane(): Promise<WorkspacePaneState> {
  const state = chatViewOfWorkspace((await store()).getState(), WS)?.paneState
  assert.ok(state)
  return state
}

function paneWith(tabId: string): WorkspacePaneState {
  return {
    open: false,
    activeTabId: tabId,
    tabs: [
      { id: 'term', kind: 'terminal', terminalId: 'term-1' },
      { id: tabId, kind: 'browser', url: 'http://localhost:5173/' },
    ],
  }
}

test('an agent taking a page that is not on screen floats it', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId))
  report(tabId, 'agent')
  const after = await pane()
  assert.equal(after.tabs.find((tab) => tab.id === tabId)?.floating, true)
})

test('a page on screen in the layout is left alone when an agent takes it', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId))
  showOnScreen(tabId)
  report(tabId, 'agent')
  const after = await pane()
  assert.equal(after.tabs.find((tab) => tab.id === tabId)?.floating, undefined)
})

test('with the setting off, nothing floats', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId), { autoFloat: false })
  report(tabId, 'agent')
  assert.equal((await pane()).tabs.find((tab) => tab.id === tabId)?.floating, undefined)
})

test('a player the person closed stays down for the agent’s next step', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId))
  report(tabId, 'agent')
  const { agentBrowserTracker } = await import('./agentBrowserFloat')
  // What the player's Close does.
  agentBrowserTracker.dismiss(tabId, Date.now())
  const useWorkspaceStore = await store()
  act(() => useWorkspaceStore.getState().dismissPaneTabFloat(WS, tabId))
  report(tabId, 'none')
  report(tabId, 'agent')
  assert.equal((await pane()).tabs.find((tab) => tab.id === tabId)?.floating, undefined)
})

test('an agent opening a URL with no browser on screen floats the new page', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId))
  const listener = listeners.get('onBrowserOpenRequest')
  assert.ok(listener)
  act(() => listener({ workspaceId: WS, url: 'http://localhost:4000/', tabId: null }))
  const after = await pane()
  const opened = after.tabs.find((tab) => tab.url === 'http://localhost:4000/')
  assert.ok(opened, 'the page opens in a tab of its own')
  assert.equal(opened.floating, true)
})

test('an agent opening a URL with a browser on screen opens it in a tab that comes forward', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId))
  showOnScreen(tabId)
  takePaneReveal(WS)
  const listener = listeners.get('onBrowserOpenRequest')
  assert.ok(listener)
  act(() => listener({ workspaceId: WS, url: 'http://localhost:4000/', tabId: null }))
  const after = await pane()
  const opened = after.tabs.find((tab) => tab.url === 'http://localhost:4000/')
  assert.equal(opened?.floating, undefined)
  assert.equal(after.activeTabId, opened?.id)
  assert.equal(takePaneReveal(WS), opened?.id)
})

test('with the setting off, an agent opening a URL opens it in a tab that comes forward', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId), { autoFloat: false })
  const listener = listeners.get('onBrowserOpenRequest')
  assert.ok(listener)
  act(() => listener({ workspaceId: WS, url: 'http://localhost:4000/', tabId: null }))
  const after = await pane()
  assert.equal(after.activeTabId, after.tabs.find((tab) => tab.url === 'http://localhost:4000/')?.id)
  assert.equal(
    after.tabs.some((tab) => tab.floating),
    false,
  )
})

test('a page the person floated stays up when the agent opens another: the new one waits behind it', async () => {
  const mine = freshTabId()
  const theirs = freshTabId()
  await renderColumn({
    open: false,
    activeTabId: mine,
    tabs: [
      { id: mine, kind: 'browser', url: 'http://localhost:5173/', floating: true },
      { id: theirs, kind: 'browser', url: 'http://localhost:4000/' },
    ],
  })
  const listener = listeners.get('onBrowserOpenRequest')
  assert.ok(listener)
  act(() => listener({ workspaceId: WS, url: 'http://localhost:6006/', tabId: null }))
  act(() => listener({ workspaceId: WS, url: null, tabId: theirs }))
  const after = await pane()
  assert.equal(after.tabs.find((tab) => tab.id === mine)?.floating, true, 'the person’s player is untouched')
  assert.equal(after.tabs.filter((tab) => tab.floating).length, 1)
  assert.ok(
    after.tabs.some((tab) => tab.url === 'http://localhost:6006/'),
    'the agent’s page is opened behind it',
  )
  assert.equal(after.open, false)
})

test('a player the person closed stays closed when the agent opens without naming a tab', async () => {
  const tabId = freshTabId()
  await renderColumn(paneWith(tabId))
  report(tabId, 'agent')
  const { agentBrowserTracker } = await import('./agentBrowserFloat')
  const useWorkspaceStore = await store()
  agentBrowserTracker.dismiss(tabId, Date.now())
  act(() => useWorkspaceStore.getState().dismissPaneTabFloat(WS, tabId))
  const listener = listeners.get('onBrowserOpenRequest')
  assert.ok(listener)
  act(() => listener({ workspaceId: WS, url: null, tabId: null }))
  act(() => listener({ workspaceId: WS, url: null, tabId }))
  const after = await pane()
  assert.equal(
    after.tabs.some((tab) => tab.floating),
    false,
  )
  assert.equal(after.open, false, 'nor does the pane open in its place')
})
