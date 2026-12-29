// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Actions, Model, type IJsonModel } from 'flexlayout-react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { registerModel, unregisterModel } from '../../../../utils/modelRegistry'
import { windowViewsOf, type SeedRecord } from '../../../../utils/windowViews.test-helper'
import { WINDOW_STUDIO_ROUTE } from '../../../../studio/environmentStudio'
import { usePublishWindowProjects, type WindowProject } from '../../../projects/projectsModel'
import { ChatCardHost, chatFitsCard } from './ChatCardHost'
import { placeChat, readChatCard, resetChatCards, showChatCard, toggleChatCard } from './chatCardStore'

// The agent's card over a chat: which chat it is about, when it floats, and
// what happens to it as the chat grows and shrinks.

vi.mock('./useWorkspaceCheckoutFacts', () => ({
  useWorkspaceCheckoutFacts: () => ({ branch: null, changes: null }),
}))

const WS = 'ws-card'
let root: Root | null = null
let host: HTMLElement | null = null
let chatWidth = 1200
let resized: Array<() => void> = []

const conversation = (id: string) => ({
  id,
  name: id,
  runtimeKind: 'conversation',
  conversation: { providerId: 'x', modelId: 'y' },
})

function seed(
  open: boolean | null,
  agents: Record<string, object> = { one: conversation('one'), two: conversation('two') },
) {
  useWorkspaceStore.setState({
    ...windowViewsOf([
      {
        id: WS,
        name: 'demo-app',
        folderPath: null,
        agents,
        ...(open === null ? {} : { paneState: { open, activeTabId: null, tabs: [] } }),
      },
    ] as unknown as SeedRecord[]),
    focusedAgentByWorkspaceId: {},
  })
}

const kept = () => chatViewOfWorkspace(useWorkspaceStore.getState(), WS)?.paneState?.open

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(window, { api: { ...window.api, platform: 'darwin' } })
  chatWidth = 1200
  resized = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ x: 0, y: 0, left: 0, top: 0, right: chatWidth, bottom: 800, width: chatWidth, height: 800 }) as DOMRect,
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host?.remove()
  host = null
  resetChatCards()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('a chat has room for the card from 820 pixels, which leaves its text 480', () => {
  expect(chatFitsCard(819)).toBe(false)
  expect(chatFitsCard(820)).toBe(true)
})

test('with room, the card is kept open with the workspace', () => {
  seed(false)
  placeChat(WS, 'one', true)
  toggleChatCard(WS)
  expect(readChatCard(WS)).toEqual({ agentId: 'one', fits: true, shown: true })
  expect(kept()).toBe(true)
  toggleChatCard(WS)
  expect(readChatCard(WS).shown).toBe(false)
  expect(kept()).toBe(false)
})

test('a chat that loses its room puts the floating card away, and has it back with the room', () => {
  seed(true)
  placeChat(WS, 'one', true)
  expect(readChatCard(WS).shown).toBe(true)
  placeChat(WS, 'one', false)
  expect(readChatCard(WS)).toEqual({ agentId: 'one', fits: false, shown: false })
  expect(kept()).toBe(true)
  placeChat(WS, 'one', true)
  expect(readChatCard(WS).shown).toBe(true)
})

test('of two chats side by side, the card is about the one that the person is on', () => {
  seed(true)
  placeChat(WS, 'one', true)
  placeChat(WS, 'two', true)
  expect(readChatCard(WS).agentId).toBe('one')
  useWorkspaceStore.setState({ focusedAgentByWorkspaceId: { [WS]: 'two' } })
  expect(readChatCard(WS).agentId).toBe('two')
  placeChat(WS, 'two', null)
  expect(readChatCard(WS).agentId).toBe('one')
})

test('with a file in front of the chat, showing the card brings the chat forward', () => {
  seed(false)
  const model = Model.fromJson({
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        {
          type: 'tabset',
          id: 'chats',
          children: [
            { type: 'tab', id: 'one', component: 'agent', config: { agentId: 'one' } },
            { type: 'tab', id: 'file', component: 'file-editor' },
          ],
        },
      ],
    },
  } as IJsonModel)
  model.doAction(Actions.selectTab('file'))
  registerModel(WS, model)
  try {
    showChatCard(WS)
    expect(model.getActiveTabset()?.getSelectedNode()?.getId()).toBe('one')
    placeChat(WS, 'one', true)
    expect(readChatCard(WS).shown).toBe(true)
  } finally {
    unregisterModel(WS)
  }
})

function render(agentId = 'one') {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      <ChatCardHost workspaceId={WS} agentId={agentId}>
        <p>The chat</p>
      </ChatCardHost>,
    ),
  )
}

const card = () => host!.querySelector('[data-chat-card]')
const roomOf = () =>
  host!.querySelector<HTMLElement>('[data-chat-card-host]')!.style.getPropertyValue('--chat-card-room')

test('the card floats over a wide chat, which is told the room that it takes, and goes as the chat narrows', () => {
  seed(true)
  render()
  expect(card()).not.toBeNull()
  expect(roomOf()).toBe('324px')
  chatWidth = 700
  act(() => resized.forEach((measure) => measure()))
  expect(card()).toBeNull()
  expect(roomOf()).toBe('')
  chatWidth = 1200
  act(() => resized.forEach((measure) => measure()))
  expect(card()).not.toBeNull()
})

test('a terminal has no column of text to shift, so the card never floats over it', () => {
  seed(true, { one: { id: 'one', name: 'one', runtimeKind: 'terminal', cli: 'codex' } })
  render()
  expect(card()).toBeNull()
  expect(readChatCard(WS)).toEqual({ agentId: 'one', fits: false, shown: false })
})

test('a project’s chat opens with its card, until the person puts it away', () => {
  const known = createRoot(document.createElement('div'))
  const listed = [{ chatId: WS, route: WINDOW_STUDIO_ROUTE, id: 'project-shop', name: 'Shop' } as WindowProject]
  function Projects() {
    usePublishWindowProjects(listed)
    return null
  }
  act(() => known.render(<Projects />))
  seed(null)
  render('one')
  expect(kept()).toBe(true)
  expect(card()).not.toBeNull()
  act(() => toggleChatCard(WS))
  act(() => root!.unmount())
  host!.remove()
  render('one')
  expect(card()).toBeNull()
  act(() => known.unmount())
})

test('any other chat opens without it', () => {
  seed(null)
  render('one')
  expect(kept()).toBeUndefined()
  expect(card()).toBeNull()
})
