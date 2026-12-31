// @vitest-environment jsdom
import { act, useLayoutEffect, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Model, TabNode, TabSetNode, type Actions, type IJsonModel } from 'flexlayout-react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Workspace } from '../../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { registerModel, unregisterModel } from '../../../../utils/modelRegistry'
import { windowViewsOf, type SeedRecord } from '../../../../utils/windowViews.test-helper'
import { isSideStrip, readChatSide, resetChatSides, toggleChatSide } from '../chatSide'
import { paneTabIdOfNode, paneTabNodes, tabsets } from '../paneDock'
import { useChatSideLayout } from '../useChatSideLayout'
import { usePaneTabDocking } from '../usePaneTabDocking'
import { showAgentPage } from './agentPage'

// Which tab is in front once an agent has opened a page or gone on in one, in
// a real layout: with the side open, closed, and in the place of the chat.

const revealed = vi.hoisted(() => ({ poppedOut: new Set<string>(), calls: [] as string[] }))
vi.mock('../popout/panePopOutHost', async (original) => ({
  ...(await original<object>()),
  revealPoppedOutTab: (_: string, tabId: string) => {
    if (!revealed.poppedOut.has(tabId)) return false
    revealed.calls.push(tabId)
    return true
  },
}))

const WS = 'ws-agent-page'
const LAYOUT: IJsonModel = {
  global: {},
  borders: [],
  layout: {
    type: 'row',
    children: [
      {
        type: 'tabset',
        id: 'chats',
        children: [{ type: 'tab', id: 'main', component: 'agent', config: { agentId: 'main' } }],
      },
    ],
  },
}

let width = 1400
let root: Root
let host: HTMLElement
let model: Model

function Layout() {
  const ref = useRef<HTMLDivElement>(null)
  useChatSideLayout(WS, model, ref)
  const changed = usePaneTabDocking(WS, model)
  useLayoutEffect(() => {
    const heard = (action: Actions) => changed(model, action as never)
    model.addChangeListener(heard as never)
    return () => model.removeChangeListener(heard as never)
  }, [changed])
  return <div ref={ref} />
}

const store = () => useWorkspaceStore.getState()
const pane = () => chatViewOfWorkspace(store(), WS)!.paneState!
const pages = () => pane().tabs.filter((tab) => tab.kind === 'browser')
/** What is in front in the side: the kind of a tool. */
const front = () => {
  const strip = tabsets(model).find((each) => isSideStrip(model, each))
  const node = strip?.getSelectedNode()
  return node instanceof TabNode ? pane().tabs.find((tab) => tab.id === paneTabIdOfNode(node))?.kind : undefined
}
const open = (url = 'http://localhost:5173/') => act(() => showAgentPage(WS, { url, tabId: null }))
const drive = (tabId: string) => act(() => showAgentPage(WS, { url: null, tabId }))
const pick = (kind: string) => act(() => store().setActivePaneTab(WS, pane().tabs.find((tab) => tab.kind === kind)!.id))
const toggle = () => act(() => toggleChatSide(WS))

function draw(at = 1400) {
  width = at
  useWorkspaceStore.setState({
    ...windowViewsOf([
      { id: WS, name: 'release notes', folderPath: null, agents: {} } as unknown as Workspace,
    ] as SeedRecord[]),
  })
  model = Model.fromJson(LAYOUT)
  registerModel(WS, model)
  root = createRoot(host)
  act(() => root.render(<Layout />))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(window, { api: { ...window.api, platform: 'darwin' } })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, 800))
  revealed.poppedOut.clear()
  revealed.calls.length = 0
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  unregisterModel(WS)
  resetChatSides()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('with the side open, a page comes forward as the agent opens it, and not again as the agent goes on in it', () => {
  draw()
  toggle()
  expect(front()).toBe('work')
  open()
  expect(front()).toBe('browser')
  const page = pages()[0]!.id
  pick('work')
  drive(page)
  drive(page)
  expect(front()).toBe('work')
  // Another page is another thing to see.
  open('http://localhost:5173/settings')
  expect(front()).toBe('browser')
  expect(pages()).toHaveLength(2)
})

test('with the side closed, the page waits in the side behind what was in front, and nothing opens', () => {
  draw()
  expect(readChatSide(WS)?.shown).toBe(false)
  open()
  const page = pages()[0]!
  expect(page.url).toBe('http://localhost:5173/')
  expect(readChatSide(WS)?.shown).toBe(false)
  expect(
    isSideStrip(model, [...paneTabNodes(model)].find(([id]) => id === page.id)![1].getParent() as TabSetNode),
  ).toBe(true)
  drive(page.id)
  expect(readChatSide(WS)?.shown).toBe(false)
  toggle()
  expect(front()).toBe('work')
  // It had its once: going on in it takes nobody off the tab that they are on.
  drive(page.id)
  expect(front()).toBe('work')
})

test('in a narrow window a page never covers the chat, and comes forward in a side that is already there', () => {
  draw(700)
  open()
  drive(pages()[0]!.id)
  expect(readChatSide(WS)).toEqual({ narrow: true, shown: false })
  toggle()
  open('http://localhost:5173/two')
  expect(readChatSide(WS)).toEqual({ narrow: true, shown: true })
  expect(front()).toBe('browser')
})

test('a page that the person opened comes forward the first time that an agent takes it over', () => {
  draw()
  let mine = ''
  act(() => void (mine = store().openPaneTab(WS, { kind: 'browser', url: 'https://example.com/' })!))
  expect(readChatSide(WS)?.shown, 'opening it shows the side').toBe(true)
  pick('work')
  drive(mine)
  expect(front()).toBe('browser')
  pick('work')
  drive(mine)
  expect(front()).toBe('work')
})

test('a page out in a window of its own is shown there', () => {
  draw()
  open()
  const page = pages()[0]!.id
  revealed.poppedOut.add(page)
  drive(page)
  expect(revealed.calls).toEqual([page])
})
