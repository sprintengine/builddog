import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import type { ChatView } from '../../../shared/chat-views'
import type { Workspace, WorkspaceWindowState } from '../../../shared/workspace'

// One machine both paired (tailnet:desk-b) and saved over SSH (ssh:box1),
// as the environment list names it: both routes answer as one id.
const DESK_B = 'env-desk-b-00000000000001'
vi.mock('../hooks/useEnvironments', () => ({
  currentEnvironments: () => [
    {
      environmentId: DESK_B,
      routes: [
        { kind: 'tailnet', connection: 'desk-b' },
        { kind: 'ssh', machine: 'box1' },
      ],
    },
  ],
}))

const { chatViewOfWorkspace, selectChatViewOfWorkspace, workspaceOfChatView } = await import('./windowChatViews')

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
