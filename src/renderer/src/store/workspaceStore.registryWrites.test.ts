import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'
import { createWorkspaceRegistryService } from '../../../main/workspace-registry-service'
import { createInMemoryWorkspaceRegistryStore } from '../../../main/workspace-registry-store'
import { createWorkspaceSyncService } from '../../../main/workspace-sync-service'
import { defaultAgent } from '../../../shared/agent-state'
import type { WorkspaceSyncCommand, WorkspaceSyncEvent } from '../../../shared/workspace-sync'
import type { LayoutTemplate, Workspace } from '../../../shared/workspace'
import type { ChatViewArrangement } from '../../../shared/chat-views'
import { defaultWorkspaceWorktreeState } from './slices/worktreesSlice'
import { terminalsDouble } from '../studio/terminals.double'
import { testChatViewAddressing } from '../../../shared/chat-views.test-helper'

vi.mock('../studio/terminals', () => import('../studio/terminals.double'))

// Main owns the registry. A move that only changed the window's store left
// main, every other window and the next start with the agent in the chat it
// was dragged out of; the same goes for forgetting a project and for giving a
// chat another folder.

beforeEach(() => vi.resetModules())
afterEach(() => vi.unstubAllGlobals())

const AGENT = 'agent-0123456789abcdef'

function workspace(id: string, agents: Workspace['agents']): Workspace & ChatViewArrangement {
  return {
    id,
    name: id,
    mode: 'standard',
    folderPath: '/repo',
    templateId: 'test',
    agents,
    layoutModel: { global: {}, borders: [], layout: { type: 'row', children: [] } },
    worktreeState: defaultWorkspaceWorktreeState(),
    createdAt: 1,
  }
}

async function harness() {
  const disk = createInMemoryWorkspaceRegistryStore()
  const registry = createWorkspaceRegistryService({ addressing: testChatViewAddressing(), store: disk })
  const bus = createWorkspaceSyncService({ registry })
  bus.adoptWorkspace(
    workspace('a', { [AGENT]: { ...defaultAgent(AGENT, 'Scout'), cli: 'codex', cliSessionId: 'cli-1' } }),
    'primary',
    '/repo',
    'system',
  )
  bus.adoptWorkspace(workspace('b', {}), 'primary', '/repo', 'system')
  const commands: WorkspaceSyncCommand[] = []
  const stored = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      stored.set(key, value)
    },
    removeItem: (key: string) => {
      stored.delete(key)
    },
  }
  vi.stubGlobal('localStorage', localStorage)
  terminalsDouble.listTerminals = async () => []
  vi.stubGlobal('window', {
    location: { href: 'http://localhost/?windowId=primary' },
    localStorage,
    addEventListener: () => {},
    api: {
      workspaceSyncGetSnapshot: async () => bus.getSnapshot(),
      workspaceSyncGetEventsAfter: async (sequence: number) => bus.getEventsAfter(sequence),
      workspaceSyncDispatch: async (command: WorkspaceSyncCommand) => {
        // IPC structured cloning also proves no revoked Immer draft escaped.
        commands.push(structuredClone(command))
        return bus.dispatch({ command, sourceWindowId: 'primary' })
      },
      onWorkspaceSyncEvent: (_listener: (event: WorkspaceSyncEvent) => void) => () => {},
    },
  })
  const { useWorkspaceStore: store, __workspaceStoreBackupRecoveryPromise } = await import('./workspaceStore')
  await __workspaceStoreBackupRecoveryPromise
  await vi.waitFor(() =>
    assert.equal(store.getState().workspaces.find((ws) => ws.id === 'a')?.agents[AGENT]?.name, 'Scout'),
  )
  return { store, disk, registry, bus, commands }
}

test('an agent dragged into another chat moves there in main, for other windows and the next start', async () => {
  const app = await harness()
  const before = app.bus.getSnapshot().sequence
  assert.equal(app.store.getState().moveAgentToWorkspace('a', 'b', AGENT), true)

  await vi.waitFor(() => assert.equal(app.registry.getRecord('a')?.agents[AGENT], undefined))
  const moved = app.registry.getRecord('b')?.agents[AGENT]
  assert.equal(moved?.name, 'Scout')
  assert.equal(moved?.cli, 'codex', 'the whole record moves, not a skeleton')
  assert.equal(moved?.cliSessionId, 'cli-1')

  // Other windows learn it from the bus: the agent arrives in the destination
  // before it leaves the source, so no reader sees it in neither chat.
  const events = app.bus.getEventsAfter(before)
  assert.deepEqual(
    events.map((event) =>
      event.type === 'workspace.agents_updated'
        ? [event.payload.workspaceId, event.payload.patch === null ? 'removed' : 'added']
        : [event.type],
    ),
    [
      ['b', 'added'],
      ['a', 'removed'],
    ],
  )

  const restarted = createWorkspaceRegistryService({ addressing: testChatViewAddressing(), store: app.disk })
  assert.equal(restarted.getRecord('a')?.agents[AGENT], undefined)
  assert.equal(restarted.getRecord('b')?.agents[AGENT]?.name, 'Scout')
})

test('a refused move sends nothing to main', async () => {
  const app = await harness()
  app.store.getState().updateAgent('b', AGENT, { name: 'Other' })
  await vi.waitFor(() => assert.equal(app.registry.getRecord('b')?.agents[AGENT]?.name, 'Other'))
  const sent = app.commands.length
  assert.equal(app.store.getState().moveAgentToWorkspace('a', 'b', AGENT), false)
  assert.equal(app.commands.length, sent)
  assert.equal(app.registry.getRecord('a')?.agents[AGENT]?.name, 'Scout')
  assert.equal(app.registry.getRecord('b')?.agents[AGENT]?.name, 'Other')
})

test('an agent dragged out into a new chat is in that chat’s create, so main never holds its tab alone', async () => {
  const app = await harness()
  const template: LayoutTemplate = {
    id: 'extracted-tab-test',
    name: 'Scout',
    description: '',
    layout: {
      global: {},
      borders: [],
      layout: {
        type: 'row',
        children: [
          {
            type: 'tabset',
            children: [{ type: 'tab', name: 'Scout', component: 'agent', config: { agentId: AGENT } }],
          },
        ],
      },
    },
  }
  const id = app.store.getState().addWorkspace(template, {
    folderPath: '/repo',
    windowId: 'primary',
    moveLayoutAgentsFrom: 'a',
  })

  const local = app.store.getState().workspaces
  assert.equal(local.find((ws) => ws.id === id)?.agents[AGENT]?.name, 'Scout')
  assert.equal(local.find((ws) => ws.id === 'a')?.agents[AGENT], undefined)

  await vi.waitFor(() => assert.equal(app.registry.getRecord('a')?.agents[AGENT], undefined))
  const create = app.commands.find((command) => command.type === 'workspace.created')
  assert.ok(create?.type === 'workspace.created')
  assert.equal(create.payload.workspace.agents[AGENT]?.name, 'Scout', 'the create itself carries the agent')
  assert.equal(app.registry.getRecord(id)?.agents[AGENT]?.cliSessionId, 'cli-1')
  // The layout is the new chat's view's (`shared/chat-views.ts`), not its record's.
  assert.equal(app.registry.getRecord(id) && 'layoutModel' in app.registry.getRecord(id)!, false)
  assert.match(
    JSON.stringify(app.bus.getSnapshot().state.chatViews.find((view) => view.chatId === id)?.layoutModel),
    new RegExp(`"agentId":"${AGENT}"`),
  )
  assert.deepEqual(
    app.commands.map((command) => command.type),
    ['workspace.created', 'workspace.update_agent'],
    'the create goes first, and the source lets go of the agent only after it',
  )
})

test('forgetting a project removes its chats from main, for other windows and the next start', async () => {
  const app = await harness()
  const other = { ...workspace('elsewhere', {}), folderPath: '/other' }
  app.bus.adoptWorkspace(other, 'primary', '/other', 'system')

  app.store.getState().forgetFolder(
    '/repo',
    app.store
      .getState()
      .workspaces.filter((ws) => ws.folderPath === '/repo')
      .map((ws) => ws.id),
  )

  assert.equal(
    app.store.getState().workspaces.some((ws) => ws.folderPath === '/repo'),
    false,
  )
  const left = (registry: Pick<typeof app.registry, 'getRecords'>) => registry.getRecords().map((record) => record.id)
  await vi.waitFor(() => assert.deepEqual(left(app.registry), ['elsewhere']))
  assert.deepEqual(
    left(createWorkspaceRegistryService({ addressing: testChatViewAddressing(), store: app.disk })),
    ['elsewhere'],
    'they do not come back with the next start',
  )
})

test('a folder picked for a chat is the chat’s folder in main, for the next start', async () => {
  const app = await harness()
  app.store.getState().setFolderMissing('b', true)
  app.store.getState().setFolderPath('b', '/found')

  await vi.waitFor(() => assert.equal(app.registry.getRecord('b')?.folderPath, '/found'))
  const restarted = createWorkspaceRegistryService({ addressing: testChatViewAddressing(), store: app.disk })
  assert.equal(restarted.getRecord('b')?.folderPath, '/found')

  const sent = app.commands.length
  app.store.getState().setFolderPath('b', '/found')
  assert.equal(app.commands.length, sent, 'the folder it already has is not sent again')
})
