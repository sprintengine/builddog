import assert from 'node:assert/strict'

// The tabs that a chat's layout gives the tools, and the "+" that opens them.
// A tool's own tab (PaneTabSlot) is an empty slot that tells the pane where to
// draw the tool.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Actions, Model, type IJsonModel } from 'flexlayout-react'
import { afterEach, beforeAll, test } from 'vitest'

import type { Workspace, WorkspacePaneState } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'
import { registerModel, unregisterModel } from '../../../utils/modelRegistry'
import { paneTabJson } from './paneDock'
import { paneSlotElement } from './paneSlots'

const WS = 'ws-strip-add'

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
  // Every bridge call answers with nothing.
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

const apiTarget: Record<string, unknown> = { platform: 'darwin' }

afterEach(() => {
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

test('a tab says which tool it holds, so that the tabs above it stand on its ground', async () => {
  await seed({ open: true, tabs: [{ id: 't1', kind: 'work' }], activeTabId: 't1' } as unknown as WorkspacePaneState)
  const { PaneTabSlot } = await import('./PaneLayoutTabs')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => root?.render(React.createElement(PaneTabSlot, { workspaceId: WS, paneTabId: 't1' })))
  assert.equal(host.querySelector<HTMLElement>('[data-pane-slot="t1"]')?.dataset.paneGround, 'work')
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

// ⌘T: the window routes `pane.add` to the chat's own strip, which opens its "+"
// list as a click on "+" would. A strip of tools leaves it alone, and so does
// another workspace's layout.
test("the keyboard command opens the list of the chat's own strip, out from behind a maximised tool", async () => {
  const { dispatchPanelCommandEvent } = await import('../../../utils/panelCommands')
  const { PaneStripAddMenu } = await import('./PaneLayoutTabs')
  await seed({ open: false, activeTabId: null, tabs: [] })
  const model = Model.fromJson({
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        { type: 'tabset', id: 'chats', children: [{ type: 'tab', id: 'chat', component: 'agent' }] },
        { type: 'tabset', id: 'tools', children: [paneTabJson({ id: 'f' }, 'Files')] },
      ],
    },
  } as IJsonModel)
  registerModel(WS, model)
  model.doAction(Actions.setActiveTabset('tools'))
  model.doAction(Actions.maximizeToggle('tools'))
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(
      React.createElement(
        React.Fragment,
        null,
        ...['tools', 'chats'].map((tabsetId) =>
          React.createElement(
            'div',
            { key: tabsetId, id: `strip-${tabsetId}` },
            React.createElement(PaneStripAddMenu, { workspaceId: WS, tabsetId }),
          ),
        ),
      ),
    )
  })
  const expanded = (tabsetId: string) =>
    host!.querySelector(`#strip-${tabsetId} button`)?.getAttribute('aria-expanded') ?? 'false'
  try {
    await act(async () => dispatchPanelCommandEvent('pane.add', 'ws-another'))
    assert.equal(expanded('chats'), 'false', "another chat's command leaves this list shut")
    await act(async () => dispatchPanelCommandEvent('pane.add', WS))
    assert.equal(expanded('chats'), 'true')
    assert.equal(expanded('tools'), 'false')
    assert.equal(model.getMaximizedTabset(), undefined, 'the strip is on screen')
  } finally {
    unregisterModel(WS)
  }
})
