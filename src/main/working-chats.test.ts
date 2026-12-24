import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import type { IpcMain } from 'electron'
import { test } from 'vitest'

import type { WorkingAgent } from './agent-keep-awake'
import { registerWorkingChatsIpc } from './ipc/working-chats-ipc'
import { createWorkingChats } from './working-chats'

function harness(agents: WorkingAgent[], titles: Record<string, string> = {}) {
  let changes = 0
  const chats = createWorkingChats({
    environmentId: 'env-here',
    agents: () => agents,
    chatTitle: (id) => titles[id] ?? null,
  })
  chats.onChanged(() => {
    changes += 1
  })
  return { chats, changes: () => changes }
}
const elsewhere = (environmentId: string, title: string | null) => ({ environmentId, title })

test('a chat is one, however many of its agents work and however many sources name it', () => {
  const { chats } = harness(
    [
      { workspaceId: 'chat-1', agentId: 'a' },
      { workspaceId: 'chat-1', agentId: 'b' },
      { workspaceId: 'chat-1', agentId: 'a', machineChat: elsewhere('env-build-box', 'Tidy the tests') },
    ],
    { 'chat-1': 'Fix the login' },
  )
  const listed = { name: 'Tidy the tests', environmentId: 'env-build-box', chatId: 'chat-1' }
  const paired = { name: 'Rex', environmentId: 'env-mac-mini', chatId: 'chat-9' }
  chats.setFromWindow(1, [listed, paired])
  chats.setFromWindow(2, [paired])
  assert.deepEqual(chats.list(), [
    { name: 'Fix the login', environmentId: 'env-here', chatId: 'chat-1' },
    listed,
    paired,
  ])
})

test('a chat that no sidebar lists is left out, and one without a title is still named', () => {
  const { chats } = harness(
    [
      { workspaceId: 'hidden-host', agentId: 'a' },
      { workspaceId: null, agentId: 'a' },
      { workspaceId: 'x', agentId: 'a', machineChat: elsewhere('env-build-box', null) },
      { workspaceId: 'new', agentId: 'a' },
    ],
    { new: '' },
  )
  assert.deepEqual(
    chats.list().map((chat) => [chat.chatId, chat.name]),
    [['new', 'Chat']],
  )
})

test('what a window said goes with it, and a value that is no chat is not taken', () => {
  const { chats, changes } = harness([])
  let handler: ((event: unknown, chats: unknown) => void) | undefined
  registerWorkingChatsIpc(
    { handle: (_channel: string, run: typeof handler) => (handler = run) } as unknown as IpcMain,
    chats,
  )
  const sender = Object.assign(new EventEmitter(), { id: 7 })
  const chat = { name: 'Rex', environmentId: 'env-mac-mini', chatId: 'chat-9' }
  handler!({ sender }, [chat, null, { name: 'no address' }])
  assert.deepEqual(chats.list(), [chat])
  assert.equal(changes(), 1)
  sender.emit('render-process-gone')
  assert.deepEqual(chats.list(), [])
  // The page that is loaded after a crash speaks for the window again.
  handler!({ sender }, [chat])
  assert.equal(chats.list().length, 1)
  sender.emit('destroyed')
  assert.deepEqual(chats.list(), [])
  assert.equal(changes(), 4)
})
