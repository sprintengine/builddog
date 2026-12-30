import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import type { ChatView } from '../../../shared/chat-views'
import type { Workspace, WorkspaceWindowState } from '../../../shared/workspace'

// `tabs.focus` in one window: it reaches only the chats that this window
// holds, on any machine, and it moves the window only once the agent or the
// file's tab is known to be there.

const OWN = 'env-own-0000000000000001'
// A paired desktop, as the environment list names it.
const DESK_B = 'env-desk-b-00000000000001'
const DESK_B_ROUTE = 'tailnet:desk-b'
const listed = vi.hoisted(() => ({ environments: [] as unknown[] }))
vi.mock('../hooks/useEnvironments', () => ({ currentEnvironments: () => listed.environments }))
listed.environments = [{ environmentId: DESK_B, routes: [{ kind: 'tailnet', connection: 'desk-b' }] }]

const { createWindowOpener, createWindowTabFocuser, heldChatOfWindow, workspaceFilePath } =
  await import('./workspace-tabs')

function record(id: string, agents: Record<string, Partial<Workspace['agents'][string]>> = {}): Workspace {
  return {
    id,
    name: id,
    mode: 'standard',
    folderPath: `/repo/${id}`,
    templateId: 'solo',
    agents,
  } as unknown as Workspace
}

const viewAt = (environmentId: string, route: string | null, chatId: string): ChatView => ({
  key: `${environmentId}:${chatId}`,
  chatId,
  route,
  environmentId,
  layoutModel: { global: {}, layout: { type: 'row', children: [] } },
  layoutEditedAt: 1,
})

const windowHolding = (id: string, chats: string[]): WorkspaceWindowState => ({
  id,
  kind: id === 'primary' ? 'primary' : 'detached',
  chats,
  activeChat: chats[0] ?? null,
  bounds: null,
  isMaximized: false,
  displayId: null,
  createdAt: 1,
  lastFocusedAt: 1,
})

// This window ('primary') holds its own chat c-1 and a paired desktop's chat
// c-far. Another window holds this machine's chat c-2. Chat c-3 has a record
// and no view, so no window holds it. The paired desktop also has a chat whose
// id is c-1, which is another chat.
const own = viewAt(OWN, null, 'c-1')
const ownElsewhere = viewAt(OWN, null, 'c-2')
const far = viewAt(DESK_B, DESK_B_ROUTE, 'c-far')
const farSameId = viewAt(DESK_B, DESK_B_ROUTE, 'c-1')
const state = {
  workspaces: [
    record('c-1', {
      'agent-poet': { name: 'Poet', runtimeKind: 'conversation' },
      'agent-shell': { name: 'Shell', runtimeKind: 'terminal' },
      'agent-helper': {
        name: 'Helper',
        runtimeKind: 'conversation',
        subagentOf: { agentId: 'agent-poet', startedAt: 1 },
      },
      'agent-deep': {
        name: 'Deep',
        runtimeKind: 'conversation',
        subagentOf: { agentId: 'agent-helper', startedAt: 2 },
      },
      'agent-orphan': {
        name: 'Orphan',
        runtimeKind: 'conversation',
        subagentOf: { agentId: 'agent-gone', startedAt: 3 },
      },
    }),
    record('c-2', { 'agent-other': { name: 'Other', runtimeKind: 'conversation' } }),
    record('c-3', { 'agent-nowhere': { name: 'Nowhere', runtimeKind: 'conversation' } }),
  ],
  chatViews: [own, ownElsewhere, far, farSameId],
  workspaceWindows: [
    windowHolding('primary', [own.key, far.key, farSameId.key]),
    windowHolding('side', [ownElsewhere.key]),
  ],
  ownEnvironmentId: OWN,
}

// What the paired desktop lists in its chats, read over this window's link to it.
const sources = {
  listedAgents: (route: string, chatId: string) =>
    route === DESK_B_ROUTE && chatId === 'c-far'
      ? [{ agentId: 'far-agent', name: 'Far reviewer' }]
      : route === DESK_B_ROUTE && chatId === 'c-1'
        ? [{ agentId: 'far-twin', name: 'Twin' }]
        : [],
  workingRoot: (workspace: Workspace) => workspace.folderPath,
}

function harness(options: { fileTabs?: string[] } = {}) {
  const moves: string[] = []
  const focus = createWindowTabFocuser({
    windowId: 'primary',
    state: () => state,
    sources,
    bringForward: (layerId) => void moves.push(`forward ${layerId}`),
    revealAgentTab: (layerId, agentId, name, viewKey) =>
      void moves.push(`reveal ${layerId} ${agentId} ${name} ${viewKey}`),
    openSubagent: (layerId, under, agentId) => void moves.push(`open ${layerId} ${[...under, agentId].join(' ')}`),
    selectFileTab: (layerId, absolutePath) => {
      const there = (options.fileTabs ?? []).includes(absolutePath)
      if (there) moves.push(`select ${layerId} ${absolutePath}`)
      return there
    },
    landFileAt: (layerId, absolutePath, at) =>
      void moves.push(`land ${layerId} ${absolutePath} ${at.line}:${at.column ?? '-'}`),
  })
  return { focus, moves }
}

test('a chat of this machine that this window holds is found by its record, or by its address', () => {
  const { focus, moves } = harness()
  assert.equal(focus({ workspaceId: 'c-1', kind: 'chat', id: 'agent-poet' }), true)
  assert.equal(focus({ workspaceId: own.key, kind: 'chat', id: 'agent-poet' }), true)
  assert.deepEqual(moves, [
    'forward c-1',
    `reveal c-1 agent-poet Poet ${own.key}`,
    'forward c-1',
    `reveal c-1 agent-poet Poet ${own.key}`,
  ])
})

test('a chat that another window holds, or that no window holds, answers false and moves nothing', () => {
  const { focus, moves } = harness()
  assert.equal(heldChatOfWindow(state, 'primary', 'c-2', sources), null)
  assert.equal(focus({ workspaceId: 'c-2', kind: 'chat', id: 'agent-other' }), false)
  assert.equal(focus({ workspaceId: ownElsewhere.key, kind: 'chat', id: 'agent-other' }), false)
  assert.equal(focus({ workspaceId: 'c-2', kind: 'file', id: 'notes.md' }), false)
  assert.equal(focus({ workspaceId: 'c-3', kind: 'chat', id: 'agent-nowhere' }), false)
  assert.equal(focus({ workspaceId: 'c-nobody', kind: 'chat', id: 'agent-poet' }), false)
  assert.deepEqual(moves, [])
  // The window that holds c-2 reaches it.
  assert.equal(heldChatOfWindow(state, 'side', 'c-2', sources)?.layerId, 'c-2')
  // A window that is not in the store holds nothing.
  assert.equal(heldChatOfWindow(state, 'gone', 'c-1', sources), null)
})

test("a paired machine's chat that this window holds is found by its address, with the agents its machine lists", () => {
  assert.deepEqual(heldChatOfWindow(state, 'primary', far.key, sources), {
    layerId: far.key,
    viewKey: far.key,
    workingRoot: null,
    paired: { route: DESK_B_ROUTE, chatId: 'c-far' },
    agents: [{ id: 'far-agent', name: 'Far reviewer' }],
  })
  const { focus, moves } = harness()
  assert.equal(focus({ workspaceId: far.key, kind: 'chat', id: 'far-agent' }), true)
  assert.deepEqual(moves, [`forward ${far.key}`, `reveal ${far.key} far-agent Far reviewer ${far.key}`])
  // An agent that its machine does not list is not there.
  assert.equal(focus({ workspaceId: far.key, kind: 'chat', id: 'far-ghost' }), false)
  // Its files are not this window's to resolve.
  assert.equal(focus({ workspaceId: far.key, kind: 'file', id: 'notes.md' }), false)
  assert.equal(moves.length, 2)
})

test("a paired chat with the same id as one of this machine's is another chat", () => {
  const { focus, moves } = harness()
  // The record's id reaches this machine's chat, never the paired one.
  assert.equal(focus({ workspaceId: 'c-1', kind: 'chat', id: 'far-twin' }), false)
  assert.equal(focus({ workspaceId: farSameId.key, kind: 'chat', id: 'agent-poet' }), false)
  assert.deepEqual(moves, [])
  assert.equal(focus({ workspaceId: farSameId.key, kind: 'chat', id: 'far-twin' }), true)
  assert.deepEqual(moves, [`forward ${farSameId.key}`, `reveal ${farSameId.key} far-twin Twin ${farSameId.key}`])
})

test('a sub-agent opens in the tab of the chat it works for, on the agents above it', () => {
  const { focus, moves } = harness()
  assert.equal(focus({ workspaceId: 'c-1', kind: 'chat', id: 'agent-helper' }), true)
  assert.equal(focus({ workspaceId: 'c-1', kind: 'chat', id: 'agent-deep' }), true)
  const poet = ['forward c-1', `reveal c-1 agent-poet Poet ${own.key}`]
  assert.deepEqual(moves, [
    ...poet,
    'open c-1 agent-poet agent-helper',
    ...poet,
    'open c-1 agent-poet agent-helper agent-deep',
  ])
})

test('an agent that is not a chat, or not there, moves nothing', () => {
  const { focus, moves } = harness()
  assert.equal(focus({ workspaceId: 'c-1', kind: 'chat', id: 'agent-shell' }), false)
  assert.equal(focus({ workspaceId: 'c-1', kind: 'chat', id: 'agent-orphan' }), false)
  assert.equal(focus({ workspaceId: 'c-1', kind: 'chat', id: 'agent-ghost' }), false)
  assert.deepEqual(moves, [])
})

test('a file comes forward only when its tab is there, and its tab is selected before the chat moves', () => {
  const { focus, moves } = harness({ fileTabs: ['/repo/c-1/notes/plan.md'] })
  assert.equal(focus({ workspaceId: 'c-1', kind: 'file', id: 'notes/missing.md' }), false)
  assert.deepEqual(moves, [], 'an unknown tab changes no workspace')
  assert.equal(focus({ workspaceId: 'c-1', kind: 'file', id: 'notes/plan.md' }), true)
  assert.deepEqual(moves, ['select c-1 /repo/c-1/notes/plan.md', 'forward c-1'])
})

test('a file opened at a line lands there once its tab is selected, and a missing tab lands nowhere', () => {
  const { focus, moves } = harness({ fileTabs: ['/repo/c-1/src/app.ts'] })
  assert.equal(focus({ workspaceId: 'c-1', kind: 'file', id: 'src/gone.ts', line: 9 }), false)
  assert.deepEqual(moves, [], 'no landing waits for a file that has no tab')
  assert.equal(focus({ workspaceId: 'c-1', kind: 'file', id: 'src/app.ts', line: 42, column: 7 }), true)
  assert.equal(focus({ workspaceId: 'c-1', kind: 'file', id: 'src/app.ts', line: 3 }), true)
  assert.deepEqual(moves, [
    'select c-1 /repo/c-1/src/app.ts',
    'land c-1 /repo/c-1/src/app.ts 42:7',
    'forward c-1',
    'select c-1 /repo/c-1/src/app.ts',
    'land c-1 /repo/c-1/src/app.ts 3:-',
    'forward c-1',
  ])
})

// A door is in no workspace, so its press names the chat or the file's workspace, and the window opens it from
// anywhere: the chat comes into this window first, in front of the door, then its agent's tab or its file.
function opener(chats: Record<string, string | null>) {
  const calls: unknown[] = []
  const made = createWindowOpener({
    bringChat: async (workspaceId) => {
      calls.push({ bring: workspaceId })
      return workspaceId in chats
    },
    workingRoot: (workspaceId) => chats[workspaceId] ?? null,
    focusTab: (input) => (calls.push({ focus: input }), input.id !== 'gone'),
    openFile: (file) => void calls.push({ file }),
  })
  return { made, calls }
}

test('a door opens a chat of this machine by its workspace and agent: the chat comes here, then its tab', async () => {
  const { made, calls } = opener({ 'ws-1': '/repo/ws-1' })
  assert.equal(await made.chat({ workspaceId: 'ws-1', agentId: 'agent-2' }), true)
  assert.deepEqual(calls, [{ bring: 'ws-1' }, { focus: { workspaceId: 'ws-1', kind: 'chat', id: 'agent-2' } }])
  // No such chat: nothing is focused.
  calls.length = 0
  assert.equal(await made.chat({ workspaceId: 'ws-9', agentId: 'agent-2' }), false)
  assert.deepEqual(calls, [{ bring: 'ws-9' }])
  assert.equal(await made.chat({ workspaceId: 'ws-1', agentId: 'gone' }), false)
})

test('a door opens a file in its workspace, at a line, and nothing outside the folder', async () => {
  const { made, calls } = opener({ 'ws-1': '/repo/ws-1', 'no-folder': null })
  assert.equal(await made.file({ workspaceId: 'ws-1', path: 'src/a.ts', line: 4, column: 2 }), true)
  assert.deepEqual(calls, [
    { bring: 'ws-1' },
    { file: { workspaceId: 'ws-1', path: '/repo/ws-1/src/a.ts', name: 'a.ts', line: 4, column: 2 } },
  ])
  calls.length = 0
  for (const target of [
    { workspaceId: 'ws-1', path: '../secret' },
    { workspaceId: 'ws-1', path: '/etc/hosts' },
    { workspaceId: 'no-folder', path: 'a.ts' },
    { workspaceId: 'ws-9', path: 'a.ts' },
  ])
    assert.equal(await made.file(target), false)
  assert.deepEqual(calls, [], 'nothing moved for a file that does not open')
  assert.equal(workspaceFilePath('C:\\repo', 'a.ts'), 'C:\\repo\\a.ts')
})
