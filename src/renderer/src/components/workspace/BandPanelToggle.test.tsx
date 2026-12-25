import assert from 'node:assert/strict'

// The band's button for the agent's card. Where the chat has room, it keeps the
// floating card open and puts it away. Where the chat has none, it opens the
// card as a popover, which a press elsewhere or Escape closes.
import { JSDOM } from 'jsdom'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test, vi } from 'vitest'

import type { WorkspacePaneState } from '../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../store/windowChatViews'
import { windowViewsOf } from '../../utils/windowViews.test-helper'

// The card's reading of the checkout watches git over the bridge.
vi.mock('./pane/panel/useWorkspaceCheckoutFacts', () => ({
  useWorkspaceCheckoutFacts: () => ({ branch: null, changes: null }),
}))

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

afterEach(async () => {
  if (root) act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
  const { resetChatCards } = await cardStore()
  resetChatCards()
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

async function cardStore() {
  return import('./pane/panel/chatCardStore')
}

async function paneOf() {
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  return chatViewOfWorkspace(useWorkspaceStore.getState(), WS)?.paneState
}

const popover = () => dom.window.document.querySelector('[role="dialog"] [data-chat-panel]')

test('with room in the chat, the button keeps the card open, and then puts it away', async () => {
  const { placeChat } = await cardStore()
  const container = await renderSwitches({ ...FILES_TAB, open: false })
  act(() => placeChat(WS, 'agent-1', true))
  const toggle = paneSwitch(container)
  assert.ok(toggle)
  assert.equal(toggle.getAttribute('aria-label'), 'Show agent details')
  act(() => toggle.click())
  assert.equal((await paneOf())?.open, true, 'the click opened the card')
  assert.equal(toggle.getAttribute('aria-label'), 'Hide agent details')
  assert.equal(toggle.getAttribute('aria-pressed'), 'true')
  assert.equal(popover(), null, 'the card floats over the chat, not from the button')
  act(() => toggle.click())
  assert.equal((await paneOf())?.open, false)
  assert.equal((await paneOf())?.activeTabId, 't1', 'the tool that was active stays the active one')
})

test('with no room in the chat, the button opens a popover, and Escape closes it', async () => {
  const { placeChat } = await cardStore()
  const container = await renderSwitches({ ...FILES_TAB, open: false })
  act(() => placeChat(WS, 'agent-1', false))
  const toggle = paneSwitch(container)!
  await act(async () => toggle.click())
  assert.ok(popover(), 'the card is open')
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  assert.equal((await paneOf())?.open, false, 'a popover is not remembered')
  await act(async () => {
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.equal(popover(), null)
  await act(async () => toggle.click())
  assert.ok(popover())
  await act(async () => toggle.click())
  assert.equal(popover(), null, 'a second press on the button closes it')
})

test('a popover whose chat gains room becomes the floating card', async () => {
  const { placeChat, readChatCard } = await cardStore()
  const container = await renderSwitches({ ...FILES_TAB, open: false })
  act(() => placeChat(WS, 'agent-1', false))
  await act(async () => paneSwitch(container)!.click())
  assert.ok(popover())
  await act(async () => placeChat(WS, 'agent-1', true))
  assert.equal(popover(), null)
  assert.deepEqual(readChatCard(WS), { agentId: 'agent-1', fits: true, shown: true })
  assert.equal((await paneOf())?.open, true)
})

test('"Create PR" ends the popover, which would cover the dialog that it opens', async () => {
  const { placeChat } = await cardStore()
  const container = await renderSwitches({ ...FILES_TAB, open: false })
  act(() => placeChat(WS, 'agent-1', false))
  await act(async () => paneSwitch(container)!.click())
  const card = popover()!
  assert.ok(card)
  const create = dom.window.document.createElement('button')
  create.setAttribute('data-create-pull-request', '')
  card.append(create)
  await act(async () => create.click())
  assert.equal(popover(), null)
})
