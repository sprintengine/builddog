import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import type { ChatView } from '../../../shared/chat-views'
import type { Workspace, WorkspaceWindowState } from '../../../shared/workspace'

// Another machine (paired as tailnet:desk-b), as the environment list names it.
const OWN = 'env-own-0000000000000001'
const DESK_B = 'env-desk-b-00000000000001'
const listed = vi.hoisted(() => ({ environments: [] as unknown[] }))
vi.mock('../hooks/useEnvironments', () => ({ currentEnvironments: () => listed.environments }))
listed.environments = [{ environmentId: DESK_B, routes: [{ kind: 'tailnet', connection: 'desk-b' }] }]

const { chatViewOfWorkspace, selectChatViewOfWorkspace, workspaceOfChatView } = await import('./windowChatViews')

function record(id: string): Workspace {
  return { id, name: id, mode: 'standard', folderPath: null, templateId: 'solo', agents: {} } as unknown as Workspace
}

const viewAt = (environmentId: string, route: string | null, chatId: string): ChatView => ({
  key: `${environmentId}:${chatId}`,
  chatId,
  route,
  environmentId,
  layoutModel: { global: {}, layout: { type: 'row', children: [] } },
  layoutEditedAt: 1,
})

const primary = (chats: string[]): WorkspaceWindowState => ({
  id: 'primary',
  kind: 'primary',
  chats,
  activeChat: chats[0] ?? null,
  bounds: null,
  isMaximized: false,
  displayId: null,
  createdAt: 1,
  lastFocusedAt: 1,
})

test("a record finds its own chat's view, never another machine's chat that has the same id", () => {
  const own = viewAt(OWN, null, 'c-1')
  const far = viewAt(DESK_B, 'tailnet:desk-b', 'c-1')
  const state = {
    workspaces: [record('c-1')],
    chatViews: [far, own],
    workspaceWindows: [primary([far.key, own.key])],
    ownEnvironmentId: OWN,
  }
  assert.equal(chatViewOfWorkspace(state, 'c-1')?.key, own.key)
  assert.equal(selectChatViewOfWorkspace(state, 'c-1')?.key, own.key)
  assert.equal(workspaceOfChatView(state, own)?.id, 'c-1')
  assert.equal(workspaceOfChatView(state, far), undefined, 'no record stands for another machine’s chat')
})
