import assert from 'node:assert/strict'

// Each layer is drawn over its tab's slot in the layout. A layer whose slot is
// not on screen (another tab is in front of it, or it was never drawn) needs
// its own mark for the idle-animation pause in assets/index.css.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { Workspace, WorkspacePaneTab } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'

vi.mock('./browser/BrowserTab', () => ({ BrowserTab: () => React.createElement('div', { 'data-page': '' }) }))
const managed = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../../studio/managedPolicy', async (original) => ({
  ...(await original<object>()),
  useManagedPolicy: () => managed.policy,
}))
// A tab body that mounts is visible by its marker; a popped-out tab's must not
// mount at all, retained kind or not.
vi.mock('../../panels/PlainTerminalPanel', () => ({
  default: ({ terminalId }: { terminalId: string }) => React.createElement('div', { 'data-terminal-body': terminalId }),
}))

let dom: JSDOM
let root: Root | null = null
let host: HTMLElement | null = null

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  ;(dom.window as unknown as Record<string, unknown>).api = new Proxy(
    // A subscription answers with its unsubscribe, as the preload's do: the
    // agent pill reads the chats' file trail, which subscribes on mount.
    { platform: 'darwin', onConversationEvent: () => () => {} } as Record<string, unknown>,
    {
      get: (target, key: string) => (key in target ? target[key] : () => Promise.resolve(undefined)),
    },
  )
})

afterEach(() => {
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

const tabs: WorkspacePaneTab[] = [
  // A terminal tab with no terminal renders its unavailable note: a real
  // layer, with nothing lazy under it.
  { id: 'docked', kind: 'terminal' } as WorkspacePaneTab,
  { id: 'page', kind: 'browser' } as WorkspacePaneTab,
]

// The layout measures its slots with a ResizeObserver, which JSDOM lacks.
class NoResizeObserver {
  observe(): void {}
  disconnect(): void {}
}

async function layers(): Promise<Map<string, Element>> {
  ;(globalThis as unknown as Record<string, unknown>).ResizeObserver = NoResizeObserver
  const { WorkspacePaneBody } = await import('./WorkspacePaneBody')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(React.createElement(WorkspacePaneBody, { workspaceId: 'ws', tabs, visible: true }))
  })
  return new Map([...host.querySelectorAll('[role="tabpanel"]')].map((layer) => [layer.id, layer] as const))
}

test('a layer whose slot is not on screen marks itself still', async () => {
  const drawn = await layers()
  assert.equal(drawn.get('pane-ws-panel-docked')?.hasAttribute('data-pane-collapsed'), true)
  assert.equal(drawn.get('pane-ws-panel-page')?.hasAttribute('data-pane-collapsed'), true)
})

test('a page that was never on screen is drawn all the same, out of view and as wide as a desktop page', async () => {
  const page = (await layers()).get('pane-ws-panel-page') as HTMLElement
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  assert.ok(page.querySelector('[data-page]'), 'it loads, for the agent that opened it')
  assert.equal(page.style.transform, 'translateX(-100000px)')
  assert.equal(page.style.visibility, 'visible')
  assert.equal(page.style.width, '1280px')
  assert.equal(page.hasAttribute('inert'), true)
})

test('a layer whose slot is on screen is drawn over the slot and marks nothing', async () => {
  const { registerPaneSlot } = await import('./paneSlots')
  const slot = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(slot)
  slot.getBoundingClientRect = () => ({ left: 40, top: 30, width: 300, height: 200 }) as DOMRect
  registerPaneSlot('ws', 'docked', slot)
  try {
    const docked = (await layers()).get('pane-ws-panel-docked') as HTMLElement | undefined
    assert.equal(docked?.hasAttribute('data-pane-collapsed'), false)
    assert.equal(docked?.style.left, '40px')
    assert.equal(docked?.style.width, '300px')
  } finally {
    registerPaneSlot('ws', 'docked', null)
    slot.remove()
  }
})

// A tab popped out into a window of its own: its body lives in that window, so
// the pane mounts none — not even the retained layer a terminal keeps when it
// is merely behind another tab, which would take the pty back from the window.
// Selected, the pane shows where the tab went and the way to bring it back.
// These draw the layers as the pop-out window does (`fill`), with one tab in
// front, so that no layout is needed.

async function renderBody(paneTabs: WorkspacePaneTab[], selectedTabId: string): Promise<HTMLElement> {
  const { WorkspacePaneBody } = await import('./WorkspacePaneBody')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  await act(async () => {
    root?.render(
      React.createElement(WorkspacePaneBody, {
        workspaceId: 'ws-popped',
        tabs: paneTabs,
        visible: true,
        fill: { selectedTabId, activeTabId: selectedTabId },
      }),
    )
  })
  return host
}

const POPPED: WorkspacePaneTab[] = [
  { id: 'docked', kind: 'terminal', terminalId: 'term-docked' },
  { id: 'away', kind: 'terminal', terminalId: 'term-away', poppedOut: 'pop-1' },
]

test('a popped-out tab, selected, shows the placeholder instead of its body', async () => {
  const container = await renderBody(POPPED, 'away')
  const panel = container.querySelector('#pane-ws-popped-panel-away')
  assert.ok(panel, 'the selected tab still has its panel')
  assert.equal(panel.querySelector('[data-terminal-body]'), null, 'its body is not mounted here')
  assert.match(panel.textContent ?? '', /Terminal.*open in a window of its own/)
  const labels = [...panel.querySelectorAll('button')].map((button) => button.textContent?.trim())
  assert.deepEqual(labels, ['Bring window to front', 'Show it here'])
  // The docked terminal behind it keeps its retained layer, as ever.
  assert.ok(container.querySelector('[data-terminal-body="term-docked"]'))
})

test('a popped-out tab behind another keeps no layer at all', async () => {
  const container = await renderBody(POPPED, 'docked')
  assert.equal(container.querySelector('#pane-ws-popped-panel-away'), null)
  assert.equal(container.querySelector('[data-terminal-body="term-away"]'), null)
})

test('a diff in its own window says which file it shows, and can be closed from here', async () => {
  const container = await renderBody(
    [
      {
        id: 'diff-1',
        kind: 'diff',
        poppedOut: 'pop-1',
        diff: { focusPath: '/Users/dev/app/src/tokens.ts', focusKind: null },
      } as WorkspacePaneTab,
    ],
    'diff-1',
  )
  const panel = container.querySelector('#pane-ws-popped-panel-diff-1')
  assert.match(panel?.textContent ?? '', /Changes to tokens\.ts/)
  assert.deepEqual(
    [...(panel?.querySelectorAll('button') ?? [])].map((button) => button.textContent?.trim()),
    ['Bring window to front', 'Close it'],
  )
})

test('"Show it here" docks the tab into the pane, on screen', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.setState({
    ...windowViewsOf([
      {
        id: 'ws-popped',
        name: 'Popped',
        agents: {},
        paneState: { open: true, activeTabId: 'away', tabs: POPPED },
      } as unknown as Workspace,
    ] as SeedRecord[]),
  })
  const container = await renderBody(POPPED, 'away')
  const bringBack = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Show it here')
  assert.ok(bringBack)
  await act(async () => {
    bringBack.click()
  })
  const pane = chatViewOfWorkspace(useWorkspaceStore.getState(), 'ws-popped')?.paneState
  assert.equal(pane?.tabs.find((tab) => tab.id === 'away')?.poppedOut, undefined)
  assert.equal(pane?.activeTabId, 'away')
})

// A browser tab out of view is parked outside the window, where it paints
// nothing. One being recorded must keep painting, so it waits under the app
// instead, still out of reach of the pointer, the keyboard and a screen reader.

test('a hidden browser layer is parked outside the window, or under the app while it records', async () => {
  const { hiddenBrowserLayerStyle } = await import('./WorkspacePaneBody')
  assert.equal(hiddenBrowserLayerStyle(false).transform, 'translateX(-100000px)')
  const recording = hiddenBrowserLayerStyle(true)
  assert.equal(recording.transform, undefined, 'inside the window, where Chromium composites it')
  assert.equal(recording.zIndex, 'var(--z-parked)')
  assert.equal(recording.pointerEvents, 'none')
  assert.equal(recording.visibility, 'visible', 'visibility:hidden blanks a macOS guest for good')
})

test('a browser tab recording behind another stays in place, out of reach', async () => {
  const { useRecordingTabsStore } = await import('./browser/recordingTabs')
  const paneTabs = [
    { id: 'front', kind: 'browser' },
    { id: 'recorded', kind: 'browser' },
    { id: 'idle', kind: 'browser' },
  ] as WorkspacePaneTab[]
  act(() => useRecordingTabsStore.getState().begin('rec-1', 'recorded', 'ws-popped'))
  try {
    const body = await renderBody(paneTabs, 'front')
    const recorded = body.querySelector<HTMLElement>('#pane-ws-popped-panel-recorded')!
    const idle = body.querySelector<HTMLElement>('#pane-ws-popped-panel-idle')!
    assert.equal(recorded.style.transform, '')
    assert.equal(recorded.style.pointerEvents, 'none')
    assert.equal(recorded.hasAttribute('inert'), true)
    assert.equal(recorded.getAttribute('aria-hidden'), 'true')
    assert.equal(idle.style.transform, 'translateX(-100000px)')

    act(() => useRecordingTabsStore.getState().end('rec-1'))
    assert.equal(recorded.style.transform, 'translateX(-100000px)', 'parked again once the recording ends')
  } finally {
    act(() => useRecordingTabsStore.getState().end('rec-1'))
  }
})

// Dragging a tab reorders the strip. A browser layer moved in the tree
// detaches its <webview>, which reloads the page, so the layers never move.

test('reordering the tabs leaves every layer where it is in the tree', async () => {
  const browser = { id: 'tab-a', kind: 'browser' } as WorkspacePaneTab
  const terminal = { id: 'tab-b', kind: 'terminal', terminalId: 'term-b' } as WorkspacePaneTab
  const body = await renderBody([browser, terminal], 'tab-b')
  const browserLayer = body.querySelector('#pane-ws-popped-panel-tab-a')!
  const removed: Node[] = []
  const observer = new dom.window.MutationObserver((records) => {
    for (const record of records) removed.push(...record.removedNodes)
  })
  observer.observe(body, { childList: true })
  try {
    const { WorkspacePaneBody } = await import('./WorkspacePaneBody')
    for (const order of [
      [terminal, browser],
      [browser, terminal],
    ]) {
      await act(async () => {
        root?.render(
          React.createElement(WorkspacePaneBody, {
            workspaceId: 'ws-popped',
            tabs: order,
            visible: true,
            fill: { selectedTabId: 'tab-b', activeTabId: 'tab-b' },
          }),
        )
      })
      observer.takeRecords().forEach((record) => removed.push(...record.removedNodes))
    }
    assert.deepEqual(
      removed.map((node) => (node as Element).id),
      [],
      'no layer was taken out of the tree and put back',
    )
    assert.equal(body.querySelector('#pane-ws-popped-panel-tab-a'), browserLayer)
  } finally {
    observer.disconnect()
  }
})

test('a browser tab from before a policy turned the browser off loads no page and says so', async () => {
  const pageOf = async () => {
    const layer = (await layers()).get('pane-ws-panel-page')!
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    return { page: Boolean(layer.querySelector('[data-page]')), note: Boolean(layer.querySelector('[role="note"]')) }
  }
  assert.deepEqual(await pageOf(), { page: true, note: false })
  act(() => root?.unmount())
  host?.remove()
  managed.policy = { policy: { limits: { browser: { enabled: false } } }, organization: 'Example', supportUrl: null }
  try {
    assert.deepEqual(await pageOf(), { page: false, note: true })
  } finally {
    managed.policy = null
  }
})

test('a terminal tab read back from storage starts no shell by being drawn', async () => {
  const { WorkspacePaneBody } = await import('./WorkspacePaneBody')
  const shellOf = async (tab: WorkspacePaneTab) => {
    host = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(host)
    root = createRoot(host as unknown as Element)
    await act(async () => {
      root!.render(React.createElement(WorkspacePaneBody, { workspaceId: 'ws', tabs: [tab], visible: true }))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    const drawn = Boolean(host.querySelector('[data-terminal-body]'))
    act(() => root?.unmount())
    host.remove()
    return drawn
  }
  const tab: WorkspacePaneTab = { id: 't', kind: 'terminal', terminalId: 'one' }
  assert.equal(await shellOf(tab), true)
  assert.equal(await shellOf({ ...tab, attachOnly: true }), false)
})
