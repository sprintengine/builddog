import assert from 'node:assert/strict'

import type { Workspace, WorkspaceWindowState } from '../../../shared/workspace'
import type { WorkspaceSyncEvent } from '../../../shared/workspace-sync'
import { test } from 'vitest'
import { ownChatKey, ownChatView } from '../../../shared/chat-views.test-helper'
import { windowChatView } from './windowChatViews'

// R2-7: a place can leave a detached window with no chat (its one tab was a
// second view of an address another window keeps). The registry drops that
// window, and the window closes itself, as a window whose last chat moved
// out does: it never goes on showing the primary window's chats.

test('a detached window a place leaves with no chat closes itself; the primary window never does', async () => {
  const stored: Record<string, string> = { 'sprintengine.workspaceStorageLiveSync': '1' }
  const localStorageMock = {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value
    },
    removeItem: (key: string) => {
      delete stored[key]
    },
  }
  const listeners: Array<(event: WorkspaceSyncEvent) => void> = []
  let closes = 0
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { href: 'http://localhost/?windowId=B' },
      localStorage: localStorageMock,
      api: {
        windowClose: () => {
          closes += 1
          return Promise.resolve()
        },
        workspaceSyncDispatch: () => Promise.resolve({ ok: false as const, reason: 'unused', message: 'unused' }),
        workspaceSyncGetSnapshot: () =>
          Promise.resolve({
            sequence: 0,
            state: {
              workspaces: [],
              chatViews: [],
              activeChat: null,
              primaryWorkspaceWindowId: 'A',
              workspaceWindows: [],
            },
          }),
        workspaceSyncGetEventsAfter: () => Promise.resolve([]),
        onWorkspaceSyncEvent: (cb: (event: WorkspaceSyncEvent) => void) => {
          listeners.push(cb)
          return () => undefined
        },
      },
      addEventListener: () => {},
    },
    configurable: true,
  })
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageMock, configurable: true })

  const { useWorkspaceStore, __workspaceStoreBackupRecoveryPromise } = await import('./workspaceStore')
  await __workspaceStoreBackupRecoveryPromise

  const DESK_B = 'env-desk-b-00000000000001'
  const placedKey = `${DESK_B}:chat-9`
  const waitingKey = 'waiting:tailnet:desk-b|chat-9'
  const placed = { ...ownChatView('chat-9'), key: placedKey, route: 'tailnet:desk-b', environmentId: DESK_B }
  const waiting = { ...placed, key: waitingKey, environmentId: null }
  const windowState = (id: string, chats: string[]): WorkspaceWindowState => ({
    id,
    kind: id === 'A' ? 'primary' : 'detached',
    chats,
    activeChat: chats[0] ?? null,
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: 1,
    lastFocusedAt: 1,
  })
  useWorkspaceStore.setState({
    workspaces: [{ id: 'ws-1', name: 'ws-1', folderPath: null, agents: {} } as unknown as Workspace],
    chatViews: [windowChatView(ownChatView('ws-1')), windowChatView(placed), windowChatView(waiting)],
    activeChat: waitingKey,
    primaryWorkspaceWindowId: 'A',
    workspaceWindows: [windowState('A', [ownChatKey('ws-1'), placedKey]), windowState('B', [waitingKey])],
    workspaceRegistryEmptyState: null,
  })
  await new Promise<void>((resolve) => setTimeout(resolve, 10))

  // The registry keeps the view window A holds; this window's (B) tab goes.
  for (const listener of listeners)
    listener({
      id: 'workspace-sync-1',
      type: 'chat_view.placed',
      sourceWindowId: 'A',
      sequence: 1,
      createdAt: 1_000,
      payload: {
        route: 'tailnet:desk-b',
        environmentId: DESK_B,
        becomes: {
          [placedKey]: { address: placedKey, kept: true },
          [waitingKey]: { address: placedKey, kept: false },
        },
        views: [placed],
      },
    })
  await new Promise<void>((resolve) => setTimeout(resolve, 10))

  const after = useWorkspaceStore.getState()
  assert.deepEqual(
    after.workspaceWindows.map((each) => each.id),
    ['A'],
    'the emptied detached window has no registry entry',
  )
  assert.equal(closes, 1, 'and it asks to close')

  // R2-7b: a window Move to New Window just made can start before the
  // registry's open that makes its entry lands. A place in that gap did not
  // empty it, so it stays open.
  const otherWaiting = { ...waiting, key: 'waiting:tailnet:desk-b|chat-8', chatId: 'chat-8' }
  const otherPlacedKey = `${DESK_B}:chat-8`
  useWorkspaceStore.setState({
    chatViews: [windowChatView(ownChatView('ws-1')), windowChatView(otherWaiting)],
    activeChat: null,
    workspaceWindows: [windowState('A', [ownChatKey('ws-1'), otherWaiting.key])],
  })
  for (const listener of listeners)
    listener({
      id: 'workspace-sync-2',
      type: 'chat_view.placed',
      sourceWindowId: 'A',
      sequence: 2,
      createdAt: 2_000,
      payload: {
        route: 'tailnet:desk-b',
        environmentId: DESK_B,
        becomes: { [otherWaiting.key]: { address: otherPlacedKey, kept: true } },
        views: [{ ...otherWaiting, key: otherPlacedKey, environmentId: DESK_B }],
      },
    })
  await new Promise<void>((resolve) => setTimeout(resolve, 10))
  assert.ok(
    useWorkspaceStore.getState().chatViews.some((view) => view.key === otherPlacedKey),
    'the place was applied',
  )
  assert.equal(closes, 1, 'a window with no entry yet is not closed')

  // The primary window, left with no chat, stays.
  const { windowLeftEmpty } = await import('./windowChatViews')
  assert.equal(windowLeftEmpty({ workspaceWindows: [], primaryWorkspaceWindowId: 'A' }, 'A'), false)
  assert.equal(windowLeftEmpty({ workspaceWindows: [windowState('B', [])], primaryWorkspaceWindowId: 'A' }, 'B'), true)
  assert.equal(
    windowLeftEmpty({ workspaceWindows: [windowState('B', ['x'])], primaryWorkspaceWindowId: 'A' }, 'B'),
    false,
  )
})
