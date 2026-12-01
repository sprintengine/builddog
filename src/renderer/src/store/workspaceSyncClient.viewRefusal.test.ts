import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { WorkspaceSyncSnapshot } from '../../../shared/workspace-sync'
import { createWorkspaceSyncClient, type WorkspaceSyncClientApi } from './workspaceSyncClient'

// A command naming a view this window no longer holds as one view (it lost a
// merge, or the key is ambiguous) is refused; the window is behind on its
// views and reads them again rather than keep its stale arrangement.

test('a refused view key makes the window read the registry again', async () => {
  let snapshots = 0
  const snapshot: WorkspaceSyncSnapshot = {
    sequence: 0,
    state: {
      workspaces: [],
      chatViews: [],
      activeChat: null,
      primaryWorkspaceWindowId: 'primary',
      workspaceWindows: [],
    },
  }
  const api: WorkspaceSyncClientApi = {
    workspaceSyncDispatch: async () => ({
      ok: false,
      reason: 'unknown_chat_view',
      message: 'not one view this window holds',
    }),
    workspaceSyncGetSnapshot: async () => {
      snapshots += 1
      return snapshot
    },
    workspaceSyncGetEventsAfter: async () => [],
    onWorkspaceSyncEvent: () => () => undefined,
  }
  const ignore = () => undefined
  const sync = createWorkspaceSyncClient({
    getApi: () => api,
    getWindowId: () => 'w2',
    applyActiveChanged: ignore,
    applyWorkspaceMoved: ignore,
    applyWorkspaceClosed: ignore,
    applyWorkspacePlacement: ignore,
    applyWorkspaceCreated: ignore,
    applyAgentTerminalSession: ignore,
    applyAgentTerminalLaunchState: ignore,
    applyWorkspaceRenamed: ignore,
    applyWorkspaceLayoutUpdated: ignore,
    applyWorkspaceFieldsUpdated: ignore,
    applyWorkspaceAgentUpdated: ignore,
    applyWorkspaceRemoved: ignore,
    applyChatViewsPlaced: ignore,
    applyChatViewsForgotten: ignore,
    applyChatViewOpened: ignore,
    applyChatViewClosed: ignore,
    applyRegistrySnapshot: ignore,
    logDiagnostic: ignore,
  })
  const before = snapshots
  await sync.dispatchUpdateChatLayout('waiting:ssh:box1|c-1', { global: {}, layout: { type: 'row', children: [] } })
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(snapshots, before + 1, 'read again once')
})
