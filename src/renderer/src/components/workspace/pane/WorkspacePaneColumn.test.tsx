import assert from 'node:assert/strict'

// The host of the panes while the New chat door is up.
//
// The door belongs to no workspace yet, because the chat it starts lands in a
// workspace of its own. So the tools of whichever workspace was showing when it
// opened must not stay drawn over it. Their pane is parked like any hidden one,
// and stays mounted so that cancelling the door shows it as it was. The pane
// itself is stubbed: what is under test is the host.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { Workspace } from '../../../../../shared/workspace'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'

vi.mock('./WorkspacePane', () => ({
  default: ({ workspaceId, active }: { workspaceId: string; active: boolean }) =>
    React.createElement('div', { 'data-pane-stub': workspaceId, 'data-active': String(active) }),
}))

const WS = 'ws-pane-column'

let dom: JSDOM
let root: Root | null = null
let host: HTMLElement | null = null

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
  // Every bridge call answers with nothing; a subscription (`on…`) hands back
  // a no-op unsubscribe.
  domWindow.api = new Proxy({ platform: 'darwin' } as Record<string, unknown>, {
    get: (target, key: string) => {
      if (key in target) return target[key]
      return key.startsWith('on') ? () => () => undefined : () => Promise.resolve(undefined)
    },
  })
})

afterEach(() => {
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function renderColumn(suppressed: boolean, options: { floating?: boolean } = {}): Promise<HTMLElement> {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.setState({
    ...windowViewsOf([
      {
        id: WS,
        name: 'Previous chat',
        folderPath: '/Users/dev/app',
        agents: {},
        paneState: {
          open: true,
          activeTabId: 't1',
          tabs: [
            { id: 't1', kind: 'library' },
            ...(options.floating ? [{ id: 't2', kind: 'browser', url: 'http://localhost:3000/', floating: true }] : []),
          ],
        },
      } as unknown as Workspace,
    ] as SeedRecord[]),
  })
  const { WorkspacePaneColumn } = await import('./WorkspacePaneColumn')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(
      React.createElement(WorkspacePaneColumn, {
        activeWorkspaceId: WS,
        renderedWorkspaceIds: [WS],
        windowWorkspaceIds: new Set([WS]),
        suppressed,
      }),
    )
  })
  return host
}

function paneLayer(container: HTMLElement): HTMLElement {
  const stub = container.querySelector<HTMLElement>(`[data-pane-stub="${WS}"]`)
  assert.ok(stub, 'the pane is mounted')
  return stub
}

test("with the door closed, the active workspace's pane is the layer on screen", async () => {
  const stub = paneLayer(await renderColumn(false))
  assert.equal(stub.getAttribute('data-active'), 'true')
  assert.equal(stub.parentElement?.getAttribute('aria-hidden'), 'false')
  assert.equal(stub.parentElement?.hasAttribute('inert'), false)
})

test('the New chat door parks the pane of the workspace behind it, and keeps it mounted', async () => {
  const stub = paneLayer(await renderColumn(true))
  assert.equal(stub.getAttribute('data-active'), 'false', 'its tools are told they are out of sight')
  assert.equal(stub.parentElement?.getAttribute('aria-hidden'), 'true')
  assert.equal(stub.parentElement?.hasAttribute('inert'), true, 'and leave the tab order')
})

test('behind the door the pane is parked like any hidden one, floating player and all', async () => {
  const container = await renderColumn(true, { floating: true })
  // A floating player left as the active layer would stay over the door.
  // Parked offscreen with its pane, it does not.
  const stub = paneLayer(container)
  assert.equal(stub.getAttribute('data-active'), 'false', 'its panels are told they are out of sight')
  assert.match(stub.parentElement?.style.transform ?? '', /translateX/, 'and parked offscreen')
  assert.equal(stub.parentElement?.hasAttribute('inert'), true, 'out of the tab order')
})

test('with the door closed, the pane with a floating player is the active layer', async () => {
  const container = await renderColumn(false, { floating: true })
  const stub = container.querySelector<HTMLElement>(`[data-pane-stub="${WS}"]`)
  assert.equal(stub?.getAttribute('data-active'), 'true')
  assert.equal(stub?.parentElement?.style.transform, '')
  assert.equal(stub?.parentElement?.hasAttribute('inert'), false)
})
