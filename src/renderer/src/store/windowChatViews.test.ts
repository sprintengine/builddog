import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import type { ChatView } from '../../../shared/chat-views'
import type { Workspace, WorkspaceWindowState } from '../../../shared/workspace'

// One machine both paired (tailnet:desk-b) and saved over SSH (ssh:box1),
// as the environment list names it: both routes answer as one id.
const DESK_B = 'env-desk-b-00000000000001'
const BOTH_ROUTES = [
  {
    environmentId: DESK_B,
    routes: [
      { kind: 'tailnet', connection: 'desk-b' },
      { kind: 'ssh', machine: 'box1' },
    ],
  },
]
const listed = vi.hoisted(() => ({ environments: [] as unknown[] }))
vi.mock('../hooks/useEnvironments', () => ({ currentEnvironments: () => listed.environments }))
listed.environments = BOTH_ROUTES

const { chatViewOfWorkspace, selectActiveWorkspaceId, selectChatViewOfWorkspace, workspaceOfChatView } =
  await import('./windowChatViews')

function record(id: string, extra: Partial<Workspace> = {}): Workspace {
  return { id, name: id, mode: 'standard', folderPath: null, templateId: 'solo', agents: {}, ...extra } as Workspace
}

const attached = record('attached-1', {
  remoteOrigin: { connectionId: 'desk-b', machineName: 'build-box', workspaceId: 'c-1' } as never,
})
const copy = record('c-1', { environment: { kind: 'ssh', id: 'box1', label: 'build-box' } as never })
const view: ChatView = {
  key: `${DESK_B}:c-1`,
  chatId: 'c-1',
  route: 'tailnet:desk-b',
  environmentId: DESK_B,
  layoutModel: { global: {}, layout: { type: 'row', children: [] } },
  layoutEditedAt: 1,
  fromRecord: 'attached-1',
}
const primary: WorkspaceWindowState = {
  id: 'primary',
  kind: 'primary',
  chats: [view.key],
  activeChat: view.key,
  bounds: null,
  isMaximized: false,
  displayId: null,
  createdAt: 1,
  lastFocusedAt: 1,
}

test('two records of one address by two routes each find its view; the view acts through the record it was made from', () => {
  const state = {
    workspaces: [copy, attached],
    chatViews: [view],
    workspaceWindows: [primary],
    ownEnvironmentId: 'env-own-0000000000000001',
  }
  assert.equal(chatViewOfWorkspace(state, 'c-1')?.key, view.key, 'the SSH copy, by address')
  assert.equal(chatViewOfWorkspace(state, 'attached-1')?.key, view.key, 'the attached record, by route')
  assert.equal(selectChatViewOfWorkspace(state, 'c-1')?.key, view.key)
  assert.equal(selectChatViewOfWorkspace(state, 'attached-1')?.key, view.key)
  // Both stand for it; the one it was made from acts for it, though the copy has the chat's id.
  assert.equal(workspaceOfChatView(state, view)?.id, 'attached-1')
  assert.equal(workspaceOfChatView(state, { ...view, fromRecord: undefined })?.id, 'c-1')
})

test('R2-10: the active record is read again when the environment list changes', () => {
  // Only the SSH copy stands for the view; which record that is depends on the list.
  const state = { workspaces: [copy], chatViews: [{ ...view, fromRecord: undefined }], activeChat: view.key }
  listed.environments = []
  // Until its route has answered, no record here stands for it: it is a layer by its key.
  assert.equal(selectActiveWorkspaceId(state), view.key, 'its route has not answered')
  listed.environments = [...BOTH_ROUTES]
  assert.equal(selectActiveWorkspaceId(state), 'c-1', 'now it has, as the same store state')
  listed.environments = BOTH_ROUTES
})

test('R2-4: a route repointed to another machine no longer finds the old machine’s view', () => {
  const state = { workspaces: [attached], chatViews: [view], workspaceWindows: [primary], ownEnvironmentId: null }
  listed.environments = [
    { environmentId: 'env-other-000000000000001', routes: [{ kind: 'tailnet', connection: 'desk-b' }] },
  ]
  assert.equal(chatViewOfWorkspace(state, 'attached-1'), undefined)
  assert.equal(selectChatViewOfWorkspace({ ...state, workspaces: [attached] }, 'attached-1'), undefined)
  listed.environments = BOTH_ROUTES
})
