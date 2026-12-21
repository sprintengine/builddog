import assert from 'node:assert/strict'

// The header's panel switch shows the agent's summary as a tab of the chat's
// layout, and takes it away again. It stays in the band either way.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test } from 'vitest'

import type { WorkspacePaneState } from '../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../store/windowChatViews'
import { windowViewsOf } from '../../utils/windowViews.test-helper'

const WS = 'ws-pane-switch'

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
  dom.window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof dom.window.matchMedia
  domWindow.api = new Proxy({ platform: 'darwin' } as Record<string, unknown>, {
    get: (target, key: string) => (key in target ? target[key] : () => Promise.resolve(undefined)),
  })
})

afterEach(() => {
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function renderSwitches(paneState: WorkspacePaneState): Promise<HTMLElement> {
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  useWorkspaceStore.setState({
    ...windowViewsOf([{ id: WS, name: 'Switch', folderPath: '/Users/dev/switch', agents: {}, paneState }]),
  })
  const { BandPanelToggle } = await import('./BandPanelToggle')
  host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  root = createRoot(host as unknown as Element)
  act(() => {
    root?.render(React.createElement(BandPanelToggle, { activeWorkspaceId: WS }))
  })
  return host
}

function paneSwitch(container: HTMLElement): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>('button[data-pane-switch]')
}

const FILES_TAB: WorkspacePaneState = { open: true, activeTabId: 't1', tabs: [{ id: 't1', kind: 'files' }] }

test('the switch shows the agent summary, and then takes it away', async () => {
  const container = await renderSwitches({ ...FILES_TAB, open: false })
  const toggle = paneSwitch(container)
  assert.ok(toggle)
  assert.equal(toggle.getAttribute('aria-label'), 'Open panel')
  act(() => toggle.click())

  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const paneOf = () => chatViewOfWorkspace(useWorkspaceStore.getState(), WS)?.paneState
  assert.equal(paneOf()?.open, true, 'the click showed the summary')
  const shown = paneSwitch(container)
  assert.ok(shown, 'the switch stays in the band while the summary is shown')
  assert.equal(shown.getAttribute('aria-label'), 'Close panel')
  assert.equal(shown.getAttribute('aria-pressed'), 'true')
  act(() => shown.click())
  assert.equal(paneOf()?.open, false)
  assert.equal(paneOf()?.activeTabId, 't1', 'the tool that was active stays the active one')
})
