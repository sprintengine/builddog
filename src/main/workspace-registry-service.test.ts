import assert from 'node:assert/strict'
import { test } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { removeTestFolder, savedRegistry, testDatabaseAt } from '../../tests/studio-database'
import { createWorkspaceRegistryStore } from './workspace-registry-store'
import { createWorkspaceRegistryService } from './workspace-registry-service'
import { createWorkspaceSyncService } from './workspace-sync-service'
import { parseWorkspaceRegistryFile } from '../shared/workspace-registry'
import type { WorkspaceRegistryDiagnostic } from './workspace-registry-service'
import type { AgentState } from '../shared/agent-state'
import { ownChatKey, testChatViewAddressing } from '../shared/chat-views.test-helper'

type Harness = ReturnType<typeof harness>

function harness() {
  const dir = mkdtempSync(join(tmpdir(), 'sprintengine-workspace-registry-'))
  const diagnostics: WorkspaceRegistryDiagnostic[] = []
  let clock = 1_000
  const store = createWorkspaceRegistryStore({
    database: testDatabaseAt(dir),
    logDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  })
  let ids = 0
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store,
    now: () => (clock += 1),
    newWorkspaceId: () => `ws-${++ids}`,
    logDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  })
  const sync = createWorkspaceSyncService({ registry, now: () => clock })
  return {
    dir,
    diagnostics,
    registry,
    store,
    sync,
    advanceClock: (ms: number) => {
      clock += ms
    },
    readFile: () => parseWorkspaceRegistryFile(savedRegistry(dir)),
    cleanup: () => removeTestFolder(dir),
  }
}

/** Every agent id a layout's tabs name, in layout order. */
function layoutAgentIds(layout: unknown): string[] {
  return [...JSON.stringify(layout).matchAll(/"agentId":"([^"]+)"/g)].map((match) => match[1]!)
}

function create(h: Harness, input: Parameters<Harness['sync']['createWorkspace']>[0]) {
  const outcome = h.sync.createWorkspace(input, 'gateway')
  assert.ok(outcome.ok, `create should succeed: ${outcome.ok ? '' : outcome.message}`)
  return outcome.result
}

test('a headless create is readable from the registry in the same tick', async () => {
  const h = harness()
  try {
    // The property that retires `createWorkspaceConfirmed`'s 7s bus poll: the
    // caller never gets back an id it cannot observe.
    const result = create(h, { name: 'Gateway workspace', folderPath: '/repo' })
    assert.equal(h.registry.getRecord(result.workspace.id)?.name, 'Gateway workspace')
    assert.equal(
      h.sync.getSnapshot().state.workspaces.some((entry) => entry.id === result.workspace.id),
      true,
    )
    // Fully formed with zero windows: a window opening later can render it.
    assert.ok(result.view.layoutModel, 'a headless create carries a real layout')
    assert.notDeepEqual(result.view.layoutModel, {})
    assert.equal('layoutModel' in result.workspace, false, 'the layout is the view’s, not the record’s')
    assert.equal(result.view.key, ownChatKey(result.workspace.id), 'this Studio’s chat is kept at its address')
    assert.equal(result.workspace.folderPath, '/repo')
    assert.equal(result.workspace.mode, 'standard')
    assert.equal(result.windowId, 'primary', 'membership is main’s, not a window’s to claim later')
    assert.equal(h.sync.getSnapshot().state.workspaceWindows[0]?.chats.includes(result.view.key), true)
  } finally {
    await h.cleanup()
  }
})

test('a headless create gives each template agent an id of its own, and its tab follows', async () => {
  const h = harness()
  try {
    // Two workspaces from one template: the template's `agent-1` … `agent-9`
    // are placeholders, so neither workspace's tabs name an id the other's do.
    const firstIds = layoutAgentIds(create(h, { templateId: 'command-center' }).view.layoutModel)
    const secondIds = layoutAgentIds(create(h, { templateId: 'command-center' }).view.layoutModel)
    assert.equal(firstIds.length, 9)
    assert.equal(new Set([...firstIds, ...secondIds]).size, 18)
    for (const id of [...firstIds, ...secondIds]) assert.match(id, /^agent-[0-9a-z]{16}$/)

    // A record handed in under the template's id moves with its agent to the
    // tab's new id; one under an id the caller assigned is that agent already.
    const agent = { id: 'agent-1', name: 'Ada' } as AgentState
    const rekeyedResult = create(h, { templateId: 'solo', agents: { 'agent-1': agent } })
    const rekeyed = rekeyedResult.workspace
    const [soloId] = layoutAgentIds(rekeyedResult.view.layoutModel)
    assert.deepEqual(Object.keys(rekeyed.agents), [soloId])
    assert.equal(rekeyed.agents[soloId!]?.id, soloId)
    assert.equal(rekeyed.agents[soloId!]?.name, 'Ada')
    const assigned = create(h, {
      templateId: 'solo',
      templateAgentIds: { 'agent-1': 'agent-claude-code-minted' },
      agents: { 'agent-claude-code-minted': { ...agent, id: 'agent-claude-code-minted' } },
    })
    assert.deepEqual(layoutAgentIds(assigned.view.layoutModel), ['agent-claude-code-minted'])
    assert.deepEqual(Object.keys(assigned.workspace.agents), ['agent-claude-code-minted'])
  } finally {
    await h.cleanup()
  }
})

test('an explicitly named workspace locks its title at creation', async () => {
  const h = harness()
  try {
    assert.equal(create(h, { name: 'Named' }).workspace.titleLocked, true)
    assert.equal(create(h, {}).workspace.titleLocked, undefined, 'a default name stays auto-titleable')
    assert.equal(
      create(h, { name: 'Chat 63' }).workspace.titleLocked,
      undefined,
      'an app-minted "Chat N" name passed explicitly is still a default name',
    )
  } finally {
    await h.cleanup()
  }
})

test('a workspace records This PC only for a folder inside a distribution', async () => {
  const h = harness()
  try {
    const unc = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
    assert.equal(create(h, { folderPath: unc, hostId: 'local' }).workspace.hostId, 'local', 'it would read as Ubuntu')
    assert.equal(create(h, { folderPath: 'C:\\Users\\dev\\repo', hostId: 'local' }).workspace.hostId, undefined)
    assert.equal(create(h, { folderPath: unc }).workspace.hostId, undefined, 'nothing picked: the folder decides')
    assert.equal(create(h, { folderPath: 'C:\\Users\\dev\\repo', hostId: 'wsl:Ubuntu' }).workspace.hostId, 'wsl:Ubuntu')
  } finally {
    await h.cleanup()
  }
})

test('two mutations in one tick land in revision order and persist', async () => {
  const h = harness()
  try {
    const first = create(h, { name: 'One' })
    const second = create(h, { name: 'Two' })
    assert.ok(
      h.registry.getRecord(second.workspace.id)!.revision > h.registry.getRecord(first.workspace.id)!.revision,
      'the later write carries the higher record revision',
    )
    await h.registry.flush()
    const persisted = h.readFile()
    assert.ok(persisted)
    assert.equal(persisted.file.revision, h.registry.getRevision())
    assert.deepEqual(persisted.file.workspaces.map((record) => record.name).sort(), ['One', 'Two'])
  } finally {
    await h.cleanup()
  }
})

test('a restart reloads a complete registry — no placeholders, every layout real', async () => {
  const h = harness()
  try {
    create(h, { name: 'Survivor', folderPath: '/repo', mode: 'weather-deck' })
    await h.registry.flush()

    // Second boot against the same userData dir, with no window at any point.
    const reloadedStore = createWorkspaceRegistryStore({ database: testDatabaseAt(h.dir) })
    const reloaded = createWorkspaceRegistryService({ addressing: testChatViewAddressing(), store: reloadedStore })
    const records = reloaded.getRecords()
    assert.equal(records.length, 1)
    const record = records[0]!
    assert.equal(record.name, 'Survivor')
    assert.equal(record.folderPath, '/repo')
    assert.equal(record.mode, 'weather-deck', 'a module-registered mode survives the restart')
    assert.notEqual(record.templateId, 'workspace-sync-routing-placeholder')
    const view = reloaded.getState().chatViews.find((candidate) => candidate.chatId === record.id)
    assert.ok(view, 'its view comes back with it')
    assert.notDeepEqual(view.layoutModel, { global: {}, borders: [], layout: { type: 'row', children: [] } })
    assert.equal(reloaded.knowsEveryRecord(), true, 'a loaded registry is every record there is')
  } finally {
    await h.cleanup()
  }
})

test('a failed write warns and leaves in-memory state usable', async () => {
  const diagnostics: WorkspaceRegistryDiagnostic[] = []
  const dir = mkdtempSync(join(tmpdir(), 'sprintengine-workspace-registry-failing-'))
  const database = testDatabaseAt(dir)
  // A database that refuses every write: the app keeps working.
  const store = createWorkspaceRegistryStore({
    database: {
      ...database,
      readNow: (sql, params) => database.readNow(sql, params),
      batch: async () => {
        throw new Error('database or disk is full')
      },
    },
    logDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
  })
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store,
    newWorkspaceId: () => 'ws-1',
  })
  const sync = createWorkspaceSyncService({ registry })
  const outcome = sync.createWorkspace({ name: 'Still works' }, 'ui')
  assert.ok(outcome.ok)
  await registry.flush()
  assert.equal(registry.getRecord('ws-1')?.name, 'Still works', 'in-memory state stays authoritative')
  assert.equal(
    diagnostics.some((diagnostic) => diagnostic.title === 'Workspace registry not persisted'),
    true,
    'a failed write is a named warning, never a silent success',
  )
  await removeTestFolder(dir)
})

test('a retired mode cannot be proposed, adopted or minted', async () => {
  const h = harness()
  try {
    const existing = create(h, { name: 'Old sprint', folderPath: '/repo' })
    const sync = createWorkspaceSyncService({ registry: h.registry })
    // An older client asks for a row in a mode nothing renders any more.
    const proposed = sync.dispatch({
      sourceWindowId: 'primary',
      command: {
        type: 'workspace.created',
        payload: {
          workspace: { ...existing.workspace, id: 'ws-retired', mode: 'sprintengine' },
          windowId: 'primary',
          insert: { kind: 'folder_head', folderPath: '/repo' },
        },
      },
    })
    assert.equal(proposed.ok ? '' : proposed.reason, 'retired_workspace_mode')
    const adopted = sync.adoptWorkspace(
      { ...existing.workspace, id: 'ws-retired', mode: 'sprintengine' },
      'primary',
      '/repo',
      'module',
    )
    assert.equal(adopted.ok ? '' : adopted.reason, 'retired_workspace_mode')
    const minted = sync.createWorkspace({ folderPath: '/repo', mode: 'sprintengine' }, 'gateway')
    assert.equal(minted.ok ? '' : minted.reason, 'retired_workspace_mode')
    assert.deepEqual(
      h.registry.getRecords().map((record) => record.id),
      [existing.workspace.id],
    )
  } finally {
    await h.cleanup()
  }
})

test('an imported chat is dated by the session it came from, and stays in the list', async () => {
  const h = harness()
  try {
    const result = create(h, {
      name: 'Fix the login bug',
      folderPath: '/Users/dev/acme-app',
      imported: { startedAt: 100, lastActiveAt: 200 },
    })
    const record = h.registry.getRecord(result.workspace.id)
    assert.equal(record?.createdAt, 100)
    assert.equal(record?.settledAt, undefined)
    assert.equal(record?.lastUserMessageAt, 200)
    assert.equal(record?.lastTurnEndedAt, 200)
    await h.registry.flush()
    assert.equal(
      h.readFile()?.file.workspaces.find((entry) => entry.id === result.workspace.id)?.lastUserMessageAt,
      200,
    )
  } finally {
    await h.cleanup()
  }
})

console.log('workspace-registry-service.test.ts: ok')
