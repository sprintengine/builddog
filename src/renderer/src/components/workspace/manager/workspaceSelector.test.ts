import assert from 'node:assert/strict'
import { beforeEach, test } from 'vitest'

import type { ChatView } from '../../../../../shared/chat-views'
import { ownChatView } from '../../../../../shared/chat-views.test-helper'
import type { Workspace } from '../../../../../shared/workspace'
import { meshPanesOf, selectMeshPanesByWorkspaceId } from '../sidebar/folderGroups'
import { selectWorkspaceManagerWorkspaces, workspaceManagerWorkspaceCache } from './workspaceSelector'

function layoutWith(tabs: object[]): ChatView['layoutModel'] {
  return {
    global: {},
    borders: [],
    layout: { type: 'row', children: [{ type: 'tabset', weight: 100, children: tabs }] },
  } as unknown as ChatView['layoutModel']
}

const agentTab = { type: 'tab', id: 'tab-agent', component: 'agent', config: { agentId: 'agent-1' } }
const meshTab = {
  type: 'tab',
  id: 'tab-mesh',
  component: 'mesh-conversation',
  config: {
    connectionId: 'conn-1',
    machineName: 'mac-mini',
    remoteWorkspaceId: 'remote-ws',
    remoteAgentId: 'remote-agent',
    remoteSessionId: 'conversation:remote-ws:remote-agent',
    title: 'Remote chat',
  },
}
const staleTerminalTab = {
  type: 'tab',
  id: 'tab-stale',
  component: 'mesh-terminal',
  config: { machineName: 'mac-mini', connectionId: 'conn-1', remoteSessionId: 'remote-1' },
}

function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws-1',
    name: 'Chat',
    mode: 'standard',
    folderPath: '/Users/dev/app',
    agents: {},
    createdAt: 1_000,
    ...overrides,
  } as Workspace
}

beforeEach(() => {
  workspaceManagerWorkspaceCache.clear()
})

// A chat's layout is its view's (`windowChatViews.ts`): the record carries
// none, and the sidebar's mesh panes come from the views, by record.
const meshState = (layoutModel: ChatView['layoutModel']) => ({
  workspaces: [workspace()],
  chatViews: [ownChatView('ws-1', layoutModel)],
})

test('a layout change that leaves the mesh panes alone keeps the mesh map', () => {
  const first = selectMeshPanesByWorkspaceId(meshState(layoutWith([agentTab, meshTab])))
  // A tab click writes a new layout object with the same structure.
  const clicked = selectMeshPanesByWorkspaceId(meshState(layoutWith([{ ...agentTab, name: 'renamed' }, meshTab])))
  assert.equal(clicked, first, 'the sidebar does not re-render for a layout write')
})

test('opening or closing a mesh pane moves the mesh map', () => {
  const first = selectMeshPanesByWorkspaceId(meshState(layoutWith([agentTab])))
  assert.deepEqual(first.get('ws-1') ?? [], [])
  const withMesh = selectMeshPanesByWorkspaceId(meshState(layoutWith([agentTab, meshTab])))
  assert.notEqual(withMesh, first, 'the sidebar draws mesh panes, so it has to see this')
  assert.equal(withMesh.get('ws-1')?.length, 1)
})

test('a persisted remote terminal tab is a stale tab, not a mesh pane', () => {
  assert.deepEqual(meshPanesOf(layoutWith([agentTab, staleTerminalTab])), [])
})

test('keystrokes in a chat that has been messaged do not move the projection', () => {
  const first = workspace({ lastUserMessageAt: 5_000, lastTerminalActivityAt: 6_000 })
  const [projected] = selectWorkspaceManagerWorkspaces([first])
  const [again] = selectWorkspaceManagerWorkspaces([{ ...first, lastTerminalActivityAt: 7_000 }])
  assert.equal(again, projected, 'the keystroke clock is not this row’s ordering key')
})

test('keystrokes in a chat that has never been messaged still reorder it', () => {
  // With no message clock, the keystroke clock IS the ordering key's fallback.
  const first = workspace({ lastTerminalActivityAt: 6_000 })
  const [projected] = selectWorkspaceManagerWorkspaces([first])
  const [again] = selectWorkspaceManagerWorkspaces([{ ...first, lastTerminalActivityAt: 7_000 }])
  assert.notEqual(again, projected)
})

test('the mesh panes are found once per layout object', () => {
  const layout = layoutWith([agentTab, meshTab])
  const panes = meshPanesOf(layout)
  assert.equal(meshPanesOf(layout), panes)
  assert.deepEqual(meshPanesOf(layoutWith([agentTab])), [])
  assert.notDeepEqual(panes, [])
})

// Every Workspace field the manager, the sidebar or its row reads off this
// projection, each given a new value. A field missing from the equality hands
// back the cached workspace, and the row keeps drawing the old value until
// something unrelated moves: Snooze and Wake did exactly that.
const RENDERED_FIELD_CHANGES: { [K in keyof Workspace]?: Workspace[K] } = {
  name: 'Renamed',
  mode: 'weather-deck',
  folderPath: '/Users/dev/other',
  folderMissing: true,
  remoteOrigin: {
    connectionId: 'conn-1',
    machineName: 'mac-mini',
    workspaceId: 'remote-ws',
    workspaceName: 'Remote chat',
  } as Workspace['remoteOrigin'],
  hostId: 'wsl:Ubuntu',
  worktree: { branch: 'feature/row' },
  templateId: 'template-2',
  worktreeState: {} as Workspace['worktreeState'],
  highlight: { starred: true, color: null },
  createdAt: 2_000,
  lastUserMessageAt: 9_000,
  lastTurnEndedAt: 9_000,
  settledAt: 9_000,
  settledOverride: 'active',
  autoSettleEnabled: true,
  snoozedUntil: 9_000,
}

for (const [field, value] of Object.entries(RENDERED_FIELD_CHANGES)) {
  test(`a change to ${field} moves the projection`, () => {
    const first = workspace()
    const [projected] = selectWorkspaceManagerWorkspaces([first])
    const changed = { ...first, [field]: value } as Workspace
    const [again] = selectWorkspaceManagerWorkspaces([changed])
    assert.notEqual(again, projected, `the sidebar reads ${field}, so it has to see the change`)
    assert.equal(again, changed)
  })
}
