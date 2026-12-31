import assert from 'node:assert/strict'

import { test } from 'vitest'

import { createWorkspaceRegistryService } from '../../../main/workspace-registry-service'
import { createInMemoryWorkspaceRegistryStore } from '../../../main/workspace-registry-store'
import { createWorkspaceSyncService } from '../../../main/workspace-sync-service'
import { emptyWorkspaceRegistryFile } from '../../../shared/workspace-registry'
import { parseChatView, chatViewBody, type ChatView } from '../../../shared/chat-views'
import { ownChatKey, ownChatView, testChatViewAddressing } from '../../../shared/chat-views.test-helper'
import type { WorkspaceSyncCommand, WorkspaceSyncEvent } from '../../../shared/workspace-sync'
import { partializeWorkspacePaneState } from './slices/workspacePaneSlice'
import { windowChatView } from './windowChatViews'

const ICON = 'data:image/png;base64,AAAA'

// The tools open in a chat are saved with its layout, through the registry
// main runs, for this computer's chat and a paired machine's alike.

const far: ChatView = {
  ...ownChatView('far'),
  key: 'env-desk-b-00000000000001:far',
  route: 'tailnet:desk-b',
  environmentId: 'env-desk-b-00000000000001',
}

test('the open tools are stored with the layout, and never wiped by a layout that names none', async () => {
  const own = ownChatView('own')
  const other = ownChatView('other')
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store: createInMemoryWorkspaceRegistryStore({
      ...emptyWorkspaceRegistryFile(1),
      revision: 1,
      chatViews: [own, far, other],
      workspaceWindows: [
        { ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!, id: 'primary', chats: [own.key, far.key] },
        { ...emptyWorkspaceRegistryFile(1).workspaceWindows[0]!, id: 'w2', kind: 'detached', chats: [other.key] },
      ],
    }),
    now: () => 1,
  })
  const service = createWorkspaceSyncService({ registry, now: () => 1 })
  const listeners: Array<(event: WorkspaceSyncEvent) => void> = []
  const sent: WorkspaceSyncCommand[] = []
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { href: 'http://localhost/?windowId=primary' },
      localStorage: storage,
      addEventListener: () => {},
      api: {
        workspaceSyncDispatch: async (command: WorkspaceSyncCommand) => {
          sent.push(command)
          return service.dispatch({ sourceWindowId: 'primary', command: JSON.parse(JSON.stringify(command)) })
        },
        workspaceSyncGetSnapshot: async () => JSON.parse(JSON.stringify(service.getSnapshot())),
        workspaceSyncGetEventsAfter: async () => [],
        onWorkspaceSyncEvent: (listener: (event: WorkspaceSyncEvent) => void) => {
          listeners.push(listener)
          return () => {}
        },
      },
    },
  })
  const { useWorkspaceStore, workspaceRegistryReady } = await import('./workspaceStore')
  await workspaceRegistryReady
  const store = () => useWorkspaceStore.getState()
  const viewOf = (key: string) => store().chatViews.find((view) => view.key === key)!
  const stored = (key: string) => registry.getState().chatViews.find((view) => view.key === key)!
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  for (const key of [own.key, far.key]) {
    store().openPaneTab(key, { kind: 'files' })
    store().openPaneTab(key, { kind: 'terminal', terminalId: 'one' })
    const page = store().openPaneTab(key, { kind: 'browser', url: 'https://example.com/a' })!
    store().updatePaneTab(key, page, { faviconUrl: ICON })
    store().updateLayout(key, viewOf(key).layoutModel)
    await wait(20)
    const tools = stored(key).paneState!.tabs
    assert.deepEqual(
      tools.map((tab) => tab.kind),
      ['files', 'terminal', 'browser'],
    )
    assert.equal(tools[2]!.faviconUrl, undefined, 'what belongs to this session is left out')
    assert.equal(tools[1]!.attachOnly, true)
    assert.equal(viewOf(key).paneState!.tabs[2]!.faviconUrl, ICON, 'the answer leaves the live tools alone')
    assert.equal(viewOf(key).paneState!.tabs[1]!.attachOnly, undefined)

    // A change that moves no tab is saved too, once, when the tools are still.
    const before = sent.length
    store().updatePaneTab(key, page, { url: 'https://example.com/b' })
    store().updatePaneTab(key, page, { title: 'Example' })
    await wait(650)
    assert.equal(stored(key).paneState!.tabs[2]!.url, 'https://example.com/b')
    assert.equal(sent.length, before + 1)

    // A layout with no tools beside it, and tools in the wrong shape, leave the stored ones.
    for (const paneState of [undefined, 'none', {}]) {
      const answer = service.dispatch({
        sourceWindowId: 'primary',
        command: {
          type: 'workspace.update_layout',
          payload: { chat: key, layoutModel: own.layoutModel, editedAt: Date.now() + 1, paneState },
        } as never,
      })
      assert.equal(answer.ok, true)
      assert.equal(stored(key).paneState!.tabs.length, 3)
    }

    // What the row holds is what a start reads.
    const body = JSON.parse(chatViewBody(stored(key)))
    assert.equal(parseChatView(body, key)?.paneState?.tabs.length, 3)
  }

  // Events this window missed are made up for with the whole registry: another
  // window's chat takes its stored tools, and this window's keeps its live ones.
  const git = { open: false, activeTabId: 'g', tabs: [{ id: 'g', kind: 'git' as const }] }
  const files = { open: false, activeTabId: 'f', tabs: [{ id: 'f', kind: 'files' as const }] }
  let missed: WorkspaceSyncEvent | null = null
  for (const [index, paneState] of [git, files, git].entries()) {
    const answer = service.dispatch({
      sourceWindowId: 'w2',
      command: {
        type: 'workspace.update_layout',
        payload: { chat: other.key, layoutModel: other.layoutModel, paneState, editedAt: 10 + index },
      },
    })
    assert.ok(answer.ok)
    missed = answer.event
    if (index === 1) {
      for (const listener of listeners) listener(answer.event)
      await wait(20)
      assert.equal(viewOf(other.key).paneState?.tabs[0]?.kind, 'files')
    }
  }
  service.dispatch({
    sourceWindowId: 'w2',
    command: { type: 'workspace_window.set_active', payload: { windowId: 'w2', chat: other.key } },
  })
  for (const listener of listeners) listener({ ...missed!, sequence: service.getSnapshot().sequence + 1 })
  await wait(20)
  assert.equal(viewOf(other.key).paneState?.tabs[0]?.kind, 'git')
  assert.equal(viewOf(far.key).paneState!.tabs[2]!.faviconUrl, ICON)

  // Closing the last tool is a real change, and is stored as one.
  for (const tab of [...viewOf(own.key).paneState!.tabs]) store().closePaneTab(own.key, tab.id)
  store().updateLayout(own.key, viewOf(own.key).layoutModel)
  await wait(20)
  assert.deepEqual(stored(own.key).paneState!.tabs, [])

  // Another window's chat takes the tools that window saved.
  for (const listener of listeners)
    listener({
      id: 'far-window',
      type: 'workspace.layout_updated',
      sourceWindowId: 'w2',
      sequence: service.getSnapshot().sequence + 1,
      createdAt: 2,
      payload: {
        chat: other.key,
        layoutModel: other.layoutModel,
        editedAt: 9,
        paneState: { open: false, activeTabId: 'l', tabs: [{ id: 'l', kind: 'library' }] },
      },
    } as WorkspaceSyncEvent)
  await wait(20)
  assert.equal(viewOf(other.key).paneState?.tabs[0]?.kind, 'library')

  // A chat that was never laid out is left for its first drawing to lay out.
  useWorkspaceStore.setState((state) => ({
    chatViews: [...state.chatViews, windowChatView({ ...ownChatView('new'), layoutEditedAt: 0 })],
    workspaceWindows: state.workspaceWindows.map((each) =>
      each.id === 'primary' ? { ...each, chats: [...each.chats, ownChatKey('new')] } : each,
    ),
  }))
  const before = sent.length
  store().openPaneTab(ownChatKey('new'), { kind: 'files' })
  await wait(650)
  assert.equal(sent.length, before)
  assert.equal(viewOf(ownChatKey('new')).layoutEditedAt, 0)
})

test('what belongs to one session is not saved with the tools', () => {
  const step = { kind: 'span' as const }
  const saved = partializeWorkspacePaneState({
    open: true,
    activeTabId: 'b',
    tabs: [
      {
        id: 'b',
        kind: 'browser',
        url: 'https://example.com/a',
        faviconUrl: 'data:image/png;base64,AAAA',
      },
      { id: 'f', kind: 'files', poppedOut: 'pop-1' },
      {
        id: 'd',
        kind: 'diff',
        diff: {
          repoRoot: '/repos/app',
          focusPath: '/repos/app/a.ts',
          focusKind: 'staged',
          reveal: { key: 'r1' },
          kept: { step, afterReveal: null },
          tour: { id: 'tour-1', playing: true },
          tourOffer: 'tour-2',
        },
      },
    ],
  })
  assert.deepEqual(saved?.tabs, [
    { id: 'b', kind: 'browser', url: 'https://example.com/a' },
    { id: 'f', kind: 'files' },
    { id: 'd', kind: 'diff', diff: { repoRoot: '/repos/app', focusPath: '/repos/app/a.ts', focusKind: 'staged' } },
  ])
})
