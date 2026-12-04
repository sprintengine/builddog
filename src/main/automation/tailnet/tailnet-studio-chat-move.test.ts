import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { createStudioChatLifecycleDomain } from '../../../server/chat-lifecycle/chat-lifecycle-domain'
import type { WorkspaceRegistryActor } from '../../../shared/workspace-registry'
import type { ConversationMoveResult } from '../conversation-move'
import { deviceRig, refusalOf, type DeviceRig } from './tailnet-studio.test-helper'

// Move to project from a chat's row menu, on the real tailnet listener
// (`chat-move`): a pairing that may drive a chat moves it to another of the
// machine's projects, once per command id, written as a paired device's; a
// folder outside the machine's projects is refused before the move is asked;
// the move's own refusals (an agent at work, a chat in a worktree) arrive in
// the protocol's words; a pairing that may only follow is refused; a Studio
// that cannot move its chats does not say `chat-move`.

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

type Asked = { workspaceId: string; folder: string; actor: WorkspaceRegistryActor }

const PROJECTS = ['/Users/dev/site', '/Users/dev/app']

async function rig(options: { canMove?: boolean } = {}): Promise<DeviceRig & { asked: Asked[] }> {
  const asked: Asked[] = []
  const chatLifecycle = createStudioChatLifecycleDomain({
    lifecycle: {} as never,
    deletion: () => ({ plan: async () => [], delete: async () => [] }),
    hasChat: () => true,
    searchChats: async () => ({ chats: [], truncated: false }),
    ...(options.canMove === false
      ? {}
      : {
          move: {
            move: async (workspaceId, folder, actor): Promise<ConversationMoveResult> => {
              asked.push({ workspaceId, folder, actor })
              if (workspaceId === 'ws-busy')
                return { ok: false, code: 'working', message: 'An agent in this chat is working.' }
              if (workspaceId === 'ws-tree')
                return { ok: false, code: 'not_movable', message: 'This chat works in a worktree of its project.' }
              if (workspaceId === 'ws-gone') return { ok: false, code: 'unknown_workspace', message: 'No such chat.' }
              return { ok: true, workspaceId, folderPath: folder, project: folder }
            },
            deviceMayName: async (folder) =>
              PROJECTS.some((project) => folder === project || folder.startsWith(`${project}/`)),
          },
        }),
  })
  const r = await deviceRig({ chatLifecycle })
  cleanups.push(() => r.dispose())
  return Object.assign(r, { asked })
}

test('a pairing that may drive a chat moves it to another of the machine’s projects, as a paired device, once', async () => {
  const r = await rig()
  const phone = await r.client(r.pair(['conversation:operate']).token)
  assert.ok(phone.supports('chat-move'))
  const moved = await phone.rpc['conversation.move']({ workspaceId: 'ws-1', commandId: 'm1', folder: '/Users/dev/app' })
  assert.deepEqual(moved, { folderPath: '/Users/dev/app', project: '/Users/dev/app' })
  // Retried under its command id: the first answer, and no second move.
  assert.deepEqual(
    await phone.rpc['conversation.move']({ workspaceId: 'ws-1', commandId: 'm1', folder: '/Users/dev/app' }),
    moved,
  )
  assert.deepEqual(r.asked, [{ workspaceId: 'ws-1', folder: '/Users/dev/app', actor: 'mobile' }])
})

test('a folder outside the machine’s projects is refused before the move is asked', async () => {
  const r = await rig()
  const phone = await r.client(r.pair(['conversation:operate']).token)
  assert.equal(
    await refusalOf(phone.rpc['conversation.move']({ workspaceId: 'ws-1', commandId: 'm1', folder: '/Users/dev' })),
    'conflict',
  )
  assert.equal(
    await refusalOf(
      phone.rpc['conversation.move']({ workspaceId: 'ws-1', commandId: 'm2', folder: '/Users/dev/site-old' }),
    ),
    'conflict',
  )
  assert.deepEqual(r.asked, [])
})

test('the move’s own refusals arrive in the protocol’s words', async () => {
  const r = await rig()
  const phone = await r.client(r.pair(['conversation:operate']).token)
  const folder = '/Users/dev/site'
  assert.equal(
    await refusalOf(phone.rpc['conversation.move']({ workspaceId: 'ws-busy', commandId: 'm1', folder })),
    'conflict',
  )
  assert.equal(
    await refusalOf(phone.rpc['conversation.move']({ workspaceId: 'ws-tree', commandId: 'm2', folder })),
    'conflict',
  )
  assert.equal(
    await refusalOf(phone.rpc['conversation.move']({ workspaceId: 'ws-gone', commandId: 'm3', folder })),
    'not_found',
  )
})

test('a pairing that may only follow is refused; a Studio that cannot move its chats does not say it can', async () => {
  const r = await rig()
  const reader = await r.client(r.pair(['conversation:read']).token)
  assert.equal(
    await refusalOf(
      reader.rpc['conversation.move']({ workspaceId: 'ws-1', commandId: 'm1', folder: '/Users/dev/app' }),
    ),
    'scope_required',
  )
  assert.deepEqual(r.asked, [])

  const older = await rig({ canMove: false })
  const phone = await older.client(older.pair(['conversation:operate']).token)
  assert.ok(phone.supports('chat-lifecycle'))
  assert.equal(phone.supports('chat-move'), false)
})

test('the owner’s own window moves a chat to any folder, as the gateway', async () => {
  const asked: Asked[] = []
  const domain = createStudioChatLifecycleDomain({
    lifecycle: {} as never,
    deletion: () => ({ plan: async () => [], delete: async () => [] }),
    hasChat: () => true,
    searchChats: async () => ({ chats: [], truncated: false }),
    move: {
      move: async (workspaceId, folder, actor) => {
        asked.push({ workspaceId, folder, actor })
        return { ok: true, workspaceId, folderPath: folder, project: folder }
      },
      deviceMayName: async () => false,
    },
  })
  const moved = await domain.move!('ws-1', '/Users/dev/elsewhere', true)
  assert.ok(moved.ok)
  assert.deepEqual(asked, [{ workspaceId: 'ws-1', folder: '/Users/dev/elsewhere', actor: 'gateway' }])
})
