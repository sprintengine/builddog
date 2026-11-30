import assert from 'node:assert/strict'

import type { Workspace, WorkspaceWindowState } from '../../../shared/workspace'
import type { WorkspaceSyncEvent } from '../../../shared/workspace-sync'
import { test } from 'vitest'
import { ownChatKey, ownChatView } from '../../../shared/chat-views.test-helper'
import { windowChatView } from './windowChatViews'

// An open that takes a detached window's only chat to another window (Move to
// Main Window on another machine's chat) leaves that window with no chat. The
// registry drops it, and the window closes itself, as one whose last chat moved
// out does: it never goes on showing the primary window's chats.

test('a detached window an open empties closes itself, but not while its own Move to New Window runs', async () => {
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
  const key = `${DESK_B}:chat-9`
  const view = { ...ownChatView('chat-9'), key, route: 'tailnet:desk-b', environmentId: DESK_B }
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
    chatViews: [windowChatView(ownChatView('ws-1')), windowChatView(view)],
    activeChat: key,
    primaryWorkspaceWindowId: 'A',
    workspaceWindows: [windowState('A', [ownChatKey('ws-1')]), windowState('B', [key])],
    workspaceRegistryEmptyState: null,
  })
  await new Promise<void>((resolve) => setTimeout(resolve, 10))

  for (const listener of listeners)
    listener({
      id: 'workspace-sync-1',
      type: 'chat_view.opened',
      sourceWindowId: 'B',
      sequence: 1,
      createdAt: 1_000,
      payload: { view, windowId: 'A', activate: true },
    })
  await new Promise<void>((resolve) => setTimeout(resolve, 10))

  const after = useWorkspaceStore.getState()
  assert.deepEqual(
    after.workspaceWindows.map((each) => [each.id, each.chats]),
    [['A', [ownChatKey('ws-1'), key]]],
    'the chat is in the main window and the emptied window has no entry',
  )
  assert.equal(closes, 1, 'and the emptied window asks to close')
  // Its own Move to New Window: B holds off closing until the move has settled.
  const { holdWindowOpenWhile } = await import('./workspaceStore')
  const movedKey = `${DESK_B}:chat-7`
  const moved = { ...ownChatView('chat-7'), key: movedKey, route: 'tailnet:desk-b', environmentId: DESK_B }
  const emit = (sequence: number, windowId: string) => {
    for (const listener of listeners)
      listener({
        id: `workspace-sync-${sequence}`,
        type: 'chat_view.opened',
        sourceWindowId: 'B',
        sequence,
        createdAt: sequence * 1_000,
        payload: { view: moved, windowId, activate: true },
      })
  }
  const settleSoon = () => new Promise<void>((resolve) => setTimeout(resolve, 10))
  const run = async (comesBack: boolean, firstSequence: number) => {
    useWorkspaceStore.setState((state) => ({
      chatViews: [...state.chatViews.filter((each) => each.key !== movedKey), windowChatView(moved)],
      workspaceWindows: [windowState('A', [ownChatKey('ws-1')]), windowState('B', [movedKey])],
    }))
    const closesBefore = closes
    let finish: () => void = () => {}
    const held = holdWindowOpenWhile(() => new Promise<void>((resolve) => (finish = resolve)))
    // The open to the new window takes B's only chat.
    emit(firstSequence, 'W-new')
    await settleSoon()
    assert.equal(closes, closesBefore, 'not closed while its move runs')
    if (comesBack) emit(firstSequence + 1, 'B')
    await settleSoon()
    finish()
    await held
    await settleSoon()
    return closes - closesBefore
  }
  // The new window could not be made: the chat came back, the window stays.
  assert.equal(await run(true, 2), 0)
  // The move went through: the window is empty after it, and closes then.
  assert.equal(await run(false, 4), 1)
})
