import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test } from 'vitest'
import { windowViewsOf, type SeedRecord } from '../../utils/windowViews.test-helper'
import { swapLayout } from '../../utils/modelRegistry'
import { selectChatViewOfWorkspace } from '../../store/windowChatViews'
import { savedLayoutWithAgentTab } from './pane/agentTabLayout.test-helper'
import { readChatSide } from './pane/chatSide'

test('WorkspaceLayout.layoutSwap: a new arrangement swapped in keeps the body of each tab that it still has', async () => {
  // A template applied to an open chat swaps the whole layout. A tab that the
  // new layout still has keeps its body: a terminal keeps its screen and its
  // shell, and an open file keeps its editor.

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
  anyGlobal.Element = dom.window.Element
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.localStorage = dom.window.localStorage
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  anyGlobal.requestAnimationFrame = (callback: FrameRequestCallback) =>
    dom.window.setTimeout(() => callback(Date.now()), 0)
  anyGlobal.cancelAnimationFrame = (id: number) => dom.window.clearTimeout(id)
  dom.window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof dom.window.matchMedia
  class NoopResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  anyGlobal.ResizeObserver = NoopResizeObserver
  // The layout draws a tab's body only where it has room, which jsdom does not measure.
  dom.window.HTMLElement.prototype.getBoundingClientRect = () =>
    ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) }) as DOMRect
  dom.window.ResizeObserver = NoopResizeObserver as unknown as typeof dom.window.ResizeObserver

  // Nothing the tab strip asks of main matters here: subscriptions hand back
  // an unsubscribe, every read stays pending.
  domWindow.api = new Proxy(
    { platform: 'darwin' },
    {
      get: (target, name) =>
        name in target
          ? (target as Record<string | symbol, unknown>)[name]
          : typeof name === 'string' && name.startsWith('on')
            ? () => () => {}
            : () => new Promise(() => {}),
    },
  )

  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceLayout } = await import('./WorkspaceLayout')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')

  const tab = (id: string, name: string) => ({ type: 'tab', id, name, component: 'not-a-panel' })
  useWorkspaceStore.setState((state) => ({
    ...state,
    ...windowViewsOf([
      {
        id: 'w1',
        name: 'Alpha',
        mode: 'standard',
        folderPath: '/Users/dev/alpha',
        layoutModel: {
          global: {},
          borders: [],
          layout: {
            type: 'row',
            children: [{ type: 'tabset', id: 'ts1', selected: 0, children: [tab('a', 'Notes'), tab('b', 'Draft')] }],
          },
        },
      },
    ] as SeedRecord[]),
  }))

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
    }
  }
  // The element that holds a tab's body, which the layout keeps by the tab's id and moves with it.
  const bodyOf = (id: string): Element | null =>
    container.querySelector(`#flexlayout-tab-${id} .flexlayout__tab_moveable`)

  try {
    act(() => {
      root.render(React.createElement(WorkspaceLayout, { workspaceId: 'w1' }))
    })
    await settle()
    const before = bodyOf('a')
    assert.ok(before, `the layout draws the tab's body: ${container.innerHTML.slice(0, 400)}`)
    const drawn = before.firstElementChild
    assert.ok(drawn, 'with what the tab shows in it')

    const swapped = {
      global: {},
      borders: [],
      layout: {
        type: 'row',
        children: [
          { type: 'tabset', id: 'ts2', children: [tab('b', 'Draft')] },
          { type: 'tabset', id: 'ts1', children: [tab('a', 'Notes'), tab('c', 'Scratch')] },
        ],
      },
    }
    act(() => {
      assert.equal(swapLayout('w1', swapped), true)
    })
    await settle()
    assert.equal(bodyOf('a'), before, 'the same body, not one drawn again')
    assert.equal(bodyOf('a')?.firstElementChild, drawn, 'and what it shows is not drawn again')
    const names = [...container.querySelectorAll('.flexlayout__tab_button')].map((button) => button.textContent)
    assert.ok(
      names.some((name) => name?.includes('Scratch')),
      'the new tab is drawn',
    )
    const stored = selectChatViewOfWorkspace(useWorkspaceStore.getState(), 'w1')?.layoutModel
    assert.equal((stored?.layout.children as unknown[]).length, 2, 'and the store holds the new layout')

    // A chat whose layout was saved while the agent's summary was a tab opens
    // without that tab, and with every other one.
    act(() => {
      useWorkspaceStore.setState((state) => ({
        ...state,
        ...windowViewsOf([
          {
            id: 'w2',
            name: 'Beta',
            mode: 'standard',
            folderPath: '/Users/dev/beta',
            agents: {},
            layoutModel: savedLayoutWithAgentTab(),
            paneState: {
              open: true,
              activeTabId: 'files',
              tabs: [
                { id: 'files', kind: 'files' },
                { id: 'shell', kind: 'terminal', terminalId: 'shell-1' },
              ],
            },
          },
        ] as SeedRecord[]),
      }))
      root.render(React.createElement(WorkspaceLayout, { key: 'w2', workspaceId: 'w2' }))
    })
    await settle()
    const saved = JSON.stringify(selectChatViewOfWorkspace(useWorkspaceStore.getState(), 'w2')?.layoutModel)
    assert.ok(!saved.includes('agent-card'), 'the store holds the layout without it')
    assert.ok(!saved.includes('"id":"right"'), 'and without its strip')
    for (const id of ['chat', 'file', 'pane-files', 'pane-shell'])
      assert.ok(saved.includes(`"id":"${id}"`), `${id} is still open`)
    assert.equal(
      container.querySelectorAll('.flexlayout__tabset').length,
      4,
      'a strip for the Work tab is drawn beside them, and none is empty',
    )

    // A press on the chat's pill shows the right side, and a second hides it.
    const pill = container.querySelector('[data-tab-pill="chat"]')
    assert.ok(pill, 'the chat has the pill')
    const press = () =>
      act(() => {
        pill.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }))
      })
    assert.equal(readChatSide('w2')?.shown, false)
    press()
    assert.equal(readChatSide('w2')?.shown, true)
    press()
    assert.equal(readChatSide('w2')?.shown, false)
  } finally {
    act(() => root.unmount())
  }
})
