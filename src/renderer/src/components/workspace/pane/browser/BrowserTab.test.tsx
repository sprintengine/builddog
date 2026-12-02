import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, test } from 'vitest'

import type { WorkspacePaneTab } from '../../../../../../shared/workspace'
import { farViewOf, windowViewsOf } from '../../../../utils/windowViews.test-helper'

// A browser tab beside a chat asks main for its partition by the route of
// that chat's address, so a tab beside an SSH machine's chat goes through
// that machine's forward and partition (main's `forRoute`).

let dom: JSDOM
const asked: unknown[] = []

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  ;(dom.window as unknown as Record<string, unknown>).api = new Proxy(
    {
      platform: 'darwin',
      getWindowZoomFactor: () => 1,
      browserConfig: async (input?: unknown) => {
        asked.push(input)
        return { partition: 'persist:env-box', preloadUrl: 'file:///guest.js' }
      },
    } as Record<string, unknown>,
    {
      // A subscription answers with its unsubscribe, as the preload's do.
      get: (target, key: string) =>
        key in target ? target[key] : key.startsWith('on') ? () => () => {} : () => Promise.resolve(undefined),
    },
  )
})

test("a browser tab beside an SSH machine's chat, held by its address, asks for that machine's partition", async () => {
  const { useWorkspaceStore } = await import('../../../../store/workspaceStore')
  const { BrowserTab } = await import('./BrowserTab')
  // The chat on the box, held here by its address: no record stands for it.
  const view = farViewOf('ssh:box', 'c-1')
  const seeded = windowViewsOf([])
  useWorkspaceStore.setState({
    ...seeded,
    chatViews: [view],
    activeChat: view.key,
    workspaceWindows: seeded.workspaceWindows.map((each) => ({ ...each, chats: [view.key], activeChat: view.key })),
  })
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  const tab = { id: 'tab-1', kind: 'browser', url: 'about:blank' } as WorkspacePaneTab
  await act(async () => {
    root.render(React.createElement(BrowserTab, { workspaceId: view.key, tab, active: true }))
  })
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  assert.deepEqual(asked, [{ route: 'ssh:box' }])
  act(() => root.unmount())
  host.remove()
})
