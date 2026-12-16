import assert from 'node:assert/strict'

import type { IJsonModel } from 'flexlayout-react'
import type { Workspace, WorkspacePaneState, WorkspaceWindowState } from '../../../shared/workspace'
import { ownChatKey, ownChatView } from '../../../shared/chat-views.test-helper'
import { windowChatView } from './windowChatViews'
import type { WorkspaceSyncEvent, WorkspaceSyncSnapshot } from '../../../shared/workspace-sync'
import { test } from 'vitest'

test('workspaceStore.registrySnapshotHeal', async () => {
  // The registry-snapshot half of the retired-tab heal. Main owns
  // the registry and never carries a pane record, so a snapshot whose layout
  // still holds a retired module's tab loses that tab and keeps the pane record
  // the window already has. The stripped layout is written back to main once, so
  // the heal converges.

  const stored: Record<string, string> = {}
  stored['sprintengine.workspaceStorageLiveSync'] = '1'
  const localStorageMock = {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value
    },
    removeItem: (key: string) => {
      delete stored[key]
    },
  }

  const broadcastListeners: Array<(event: WorkspaceSyncEvent) => void> = []
  const dispatchCalls: Array<{ type: string; payload: Record<string, unknown> }> = []

  const retiredLayout = {
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        {
          type: 'tabset',
          weight: 18,
          enableTabStrip: false,
          children: [{ type: 'tab', name: 'Memory graph', component: 'memory-graph' }],
        },
        {
          type: 'tabset',
          weight: 82,
          children: [{ type: 'tab', name: 'Agent', component: 'agent', config: { agentId: 'a-1' } }],
        },
      ],
    },
  }

  function workspace(id: string): Workspace {
    return { id, name: id, folderPath: null, agents: {} } as unknown as Workspace
  }

  function windowState(id: string, workspaceIds: string[], activeWorkspaceId: string | null): WorkspaceWindowState {
    return {
      id,
      kind: 'primary',
      chats: workspaceIds.map(ownChatKey),
      activeChat: activeWorkspaceId === null ? null : ownChatKey(activeWorkspaceId),
      bounds: null,
      isMaximized: false,
      displayId: null,
      createdAt: 1,
      lastFocusedAt: 1,
    }
  }

  // What main answers when the client asks for its registry: empty at boot, then
  // the retired layout once the test swaps it in.
  let snapshot: WorkspaceSyncSnapshot = {
    sequence: 0,
    state: { workspaces: [], chatViews: [], activeChat: null, primaryWorkspaceWindowId: 'A', workspaceWindows: [] },
  }

  const workspaceSyncApiMock = {
    workspaceSyncDispatch: (command: { type: string; payload: Record<string, unknown> }) => {
      dispatchCalls.push(command)
      return Promise.resolve({ ok: false as const, reason: 'workspace_not_in_window', message: 'unseeded' })
    },
    workspaceSyncGetSnapshot: () => Promise.resolve(snapshot),
    workspaceSyncGetEventsAfter: () => Promise.resolve([]),
    onWorkspaceSyncEvent: (cb: (event: WorkspaceSyncEvent) => void) => {
      broadcastListeners.push(cb)
      return () => {
        const index = broadcastListeners.indexOf(cb)
        if (index >= 0) broadcastListeners.splice(index, 1)
      }
    },
  }

  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { href: 'http://localhost/?windowId=A' },
      localStorage: localStorageMock,
      api: workspaceSyncApiMock,
      addEventListener: () => {},
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true })

  const { useWorkspaceStore, __workspaceStoreBackupRecoveryPromise } = await import('./workspaceStore')
  await __workspaceStoreBackupRecoveryPromise

  // This window already renders the workspace with a pane of its own (closed, on
  // a Git tab) and a layout without the retired tab.
  useWorkspaceStore.setState({
    workspaces: [workspace('ws-heal')],
    chatViews: [
      windowChatView({
        ...ownChatView('ws-heal'),
        paneState: { open: false, activeTabId: 'g', tabs: [{ id: 'g', kind: 'git' }] } as WorkspacePaneState,
      }),
    ],
    activeChat: ownChatKey('ws-heal'),
    primaryWorkspaceWindowId: 'A',
    workspaceWindows: [windowState('A', ['ws-heal'], 'ws-heal')],
    workspaceRegistryEmptyState: null,
  })

  // Main's copy still holds the retired tab. A broadcast with an unbridgeable
  // sequence gap makes the client take main's whole registry as its baseline —
  // the production path a stale snapshot arrives through.
  snapshot = {
    sequence: 50,
    state: {
      workspaces: [workspace('ws-heal')],
      chatViews: [ownChatView('ws-heal', retiredLayout as unknown as IJsonModel)],
      activeChat: ownChatKey('ws-heal'),
      primaryWorkspaceWindowId: 'A',
      workspaceWindows: [windowState('A', ['ws-heal'], 'ws-heal')],
    },
  }
  assert.ok(broadcastListeners.length > 0, 'the sync client subscribed a broadcast listener at store init')
  for (const listener of broadcastListeners) {
    listener({
      id: 'workspace-sync-50',
      type: 'workspace_window.active_changed',
      sourceWindowId: 'A',
      sequence: 50,
      createdAt: 1_050,
      payload: { windowId: 'A', chat: ownChatKey('ws-heal') },
    })
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 20))

  const healed = useWorkspaceStore.getState().chatViews.find((view) => view.key === ownChatKey('ws-heal'))
  assert.ok(healed, 'the snapshot was adopted')
  assert.equal(healed.layoutEditedAt, 1, "the view is main's")
  assert.equal(
    JSON.stringify(healed.layoutModel).includes('"component":"memory-graph"'),
    false,
    'the retired tab is stripped from the adopted layout',
  )
  assert.deepEqual(
    healed.paneState?.tabs.map((tab) => tab.kind),
    ['git'],
    "the window's existing pane record is kept as it was",
  )
  assert.equal(healed.paneState?.open, false)

  const layoutWriteBacks = dispatchCalls.filter((command) => command.type === 'workspace.update_layout')
  assert.equal(layoutWriteBacks.length, 1, 'the stripped layout is written back to main once so the heal converges')
  assert.equal(
    JSON.stringify(layoutWriteBacks[0].payload).includes('"component":"memory-graph"'),
    false,
    'and what goes back carries no retired tab',
  )
  assert.equal(layoutWriteBacks[0].payload.chat, ownChatKey('ws-heal'), 'to the view, by its key')

  // A snapshot whose last chat shown is another window's: this window keeps
  // showing its own active chat, not the registry-wide one.
  snapshot = {
    sequence: 80,
    state: {
      workspaces: [workspace('ws-heal'), workspace('ws-other')],
      chatViews: [ownChatView('ws-heal'), ownChatView('ws-other')],
      activeChat: ownChatKey('ws-other'),
      primaryWorkspaceWindowId: 'A',
      workspaceWindows: [
        windowState('A', ['ws-heal'], 'ws-heal'),
        { ...windowState('B', ['ws-other'], 'ws-other'), kind: 'detached' },
      ],
    },
  }
  for (const listener of broadcastListeners) {
    listener({
      id: 'workspace-sync-80',
      type: 'workspace_window.active_changed',
      sourceWindowId: 'B',
      sequence: 80,
      createdAt: 1_080,
      payload: { windowId: 'B', chat: ownChatKey('ws-other') },
    })
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 20))
  assert.equal(useWorkspaceStore.getState().chatViews.length, 2, 'the second snapshot was adopted')
  assert.equal(useWorkspaceStore.getState().activeChat, ownChatKey('ws-heal'), "this window's own active chat")

  // A snapshot whose view needing the heal is held by another window (B):
  // this window heals its own copy, but writes back only views it holds. B
  // heals and writes its own; a write here would be refused and loop.
  const writesBefore = dispatchCalls.filter((command) => command.type === 'workspace.update_layout').length
  snapshot = {
    sequence: 120,
    state: {
      workspaces: [workspace('ws-heal'), workspace('ws-other')],
      chatViews: [ownChatView('ws-heal'), ownChatView('ws-other', retiredLayout as unknown as IJsonModel)],
      activeChat: ownChatKey('ws-heal'),
      primaryWorkspaceWindowId: 'A',
      workspaceWindows: [
        windowState('A', ['ws-heal'], 'ws-heal'),
        { ...windowState('B', ['ws-other'], 'ws-other'), kind: 'detached' },
      ],
    },
  }
  for (const listener of broadcastListeners) {
    listener({
      id: 'workspace-sync-120',
      type: 'workspace_window.active_changed',
      sourceWindowId: 'B',
      sequence: 120,
      createdAt: 1_120,
      payload: { windowId: 'B', chat: ownChatKey('ws-other') },
    })
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 20))
  const otherHealed = useWorkspaceStore.getState().chatViews.find((view) => view.key === ownChatKey('ws-other'))
  assert.equal(
    JSON.stringify(otherHealed?.layoutModel).includes('"component":"memory-graph"'),
    false,
    'healed here too',
  )
  assert.equal(
    dispatchCalls.filter((command) => command.type === 'workspace.update_layout').length,
    writesBefore,
    "no layout write for another window's view",
  )

  console.log('workspaceStore.registrySnapshotHeal.test.ts: ok')
})
