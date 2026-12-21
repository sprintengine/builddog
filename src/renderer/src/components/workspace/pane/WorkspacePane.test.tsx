import assert from 'node:assert/strict'

// One workspace's pane: the layers of its tools, drawn over their tabs in the
// chat's layout. The tabs themselves, and the agent's summary, are tested in
// PaneLayoutTabs.test.tsx.
//
// The tab bodies are stubbed. What is under test is what the pane tells main.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { Workspace, WorkspacePaneState } from '../../../../../shared/workspace'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'

vi.mock('./WorkspacePaneBody', () => ({
  WorkspacePaneBody: () => null,
}))

const WS = 'ws-pane-strip'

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
  // Every bridge call the pane makes answers with nothing.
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

const activeNotes: Array<string | null> = []
const apiTarget: Record<string, unknown> = {
  platform: 'darwin',
  // A subscription answers with its unsubscribe, as the preload's do: the
  // agent pill reads the chats' file trail, which subscribes on mount.
  onConversationEvent: () => () => {},
  browserNoteActive: (_workspaceId: string, tabId: string | null) => {
    activeNotes.push(tabId)
    return Promise.resolve()
  },
}

afterEach(() => {
  activeNotes.length = 0
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function renderPane(paneState: WorkspacePaneState): Promise<HTMLElement> {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.setState({
    ...windowViewsOf([
      { id: WS, name: 'Strip', folderPath: '/Users/dev/strip', agents: {}, paneState } as unknown as Workspace,
    ] as SeedRecord[]),
  })
  const { default: WorkspacePane } = await import('./WorkspacePane')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(React.createElement(WorkspacePane, { workspaceId: WS, active: true }))
  })
  return host
}

test('a pane never names a browser tab that is out in a window of its own', async () => {
  await renderPane({
    open: true,
    activeTabId: 'web',
    tabs: [
      { id: 'files', kind: 'files' },
      { id: 'web', kind: 'browser', url: 'http://localhost:3000/', poppedOut: 'pop-1' },
    ],
  })
  // Main keeps this "none" from clearing the pop-out's word (browser-ipc).
  assert.deepEqual(activeNotes, [null], 'the window holding the page names it, not the pane')
})
