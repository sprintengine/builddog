import assert from 'node:assert/strict'
import { test } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { savedRegistry, seedRegistry, testDatabaseAt } from '../../tests/studio-database'
import { importChatRecords } from '../server/db/import-files'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from '../server/db/database'
import { createWorkspaceRegistryStore, WORKSPACE_REGISTRY_FILE_NAME } from './workspace-registry-store'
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
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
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

test('a headless create is readable from the registry in the same tick', () => {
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
    h.cleanup()
  }
})

test('a headless create gives each template agent an id of its own, and its tab follows', () => {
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
    h.cleanup()
  }
})

test('an explicitly named workspace locks its title at creation', () => {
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
    h.cleanup()
  }
})

test('a workspace records This PC only for a folder inside a distribution', () => {
  const h = harness()
  try {
    const unc = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'
    assert.equal(create(h, { folderPath: unc, hostId: 'local' }).workspace.hostId, 'local', 'it would read as Ubuntu')
    assert.equal(create(h, { folderPath: 'C:\\Users\\dev\\repo', hostId: 'local' }).workspace.hostId, undefined)
    assert.equal(create(h, { folderPath: unc }).workspace.hostId, undefined, 'nothing picked: the folder decides')
    assert.equal(create(h, { folderPath: 'C:\\Users\\dev\\repo', hostId: 'wsl:Ubuntu' }).workspace.hostId, 'wsl:Ubuntu')
  } finally {
    h.cleanup()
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
    h.cleanup()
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
    assert.equal(reloaded.needsHydration(), false, 'a loaded registry is authoritative; hydration is over')
  } finally {
    h.cleanup()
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
  rmSync(dir, { recursive: true, force: true })
})

test('hydration seeds once from a window and then no-ops', () => {
  const h = harness()
  try {
    assert.equal(h.registry.needsHydration(), true, 'a fresh install has nothing to mirror yet')
    const made = create(h, { name: 'discarded' })
    const legacyLayout = made.view.layoutModel
    // The frozen legacy key: records with their layout, windows listing record ids.
    const payload = {
      workspaces: [{ ...made.workspace, id: 'legacy-1', name: 'From localStorage', layoutModel: legacyLayout }],
      activeWorkspaceId: 'legacy-1',
      workspaceWindows: [
        {
          id: 'primary',
          kind: 'primary',
          workspaceIds: ['legacy-1'],
          activeWorkspaceId: 'legacy-1',
          bounds: null,
          isMaximized: false,
          displayId: null,
          createdAt: 1,
          lastFocusedAt: 1,
        },
      ],
      rawLocalStorage: JSON.stringify({ state: { workspaces: [{ id: 'legacy-1' }] } }),
    }
    // The create above already wrote, so hydration must refuse to overwrite it.
    assert.equal(h.registry.hydrate(payload).reason, 'already_present')

    const fresh = harness()
    try {
      const first = fresh.registry.hydrate(payload)
      assert.equal(first.reason, 'seeded')
      assert.equal(first.seededWorkspaceCount, 1)
      assert.equal(fresh.registry.getRecord('legacy-1')?.name, 'From localStorage')
      // Its layout became its chat's view, which its window holds and shows.
      const seededState = fresh.registry.getState()
      assert.equal('layoutModel' in fresh.registry.getRecord('legacy-1')!, false)
      assert.deepEqual(
        seededState.chatViews.map((view) => [view.key, view.layoutModel]),
        [[ownChatKey('legacy-1'), legacyLayout]],
      )
      assert.deepEqual(seededState.workspaceWindows[0]?.chats, [ownChatKey('legacy-1')])
      assert.equal(seededState.workspaceWindows[0]?.activeChat, ownChatKey('legacy-1'))
      assert.equal(seededState.activeChat, ownChatKey('legacy-1'))
      // A second window racing the first is a no-op, not a merge.
      const second = fresh.registry.hydrate({ ...payload, workspaces: [] })
      assert.equal(second.reason, 'already_present')
      assert.equal(fresh.registry.getRecords().length, 1)
    } finally {
      fresh.cleanup()
    }
  } finally {
    h.cleanup()
  }
})

test('hydration refuses every dangerous-empty row and leaves the legacy key to retry', () => {
  for (const rawLocalStorage of [null, '{ not json', JSON.stringify({ state: { workspaces: [] } })]) {
    const h = harness()
    try {
      const result = h.registry.hydrate({ workspaces: [], rawLocalStorage })
      assert.equal(result.reason, 'refused_dangerous_empty')
      assert.equal(result.changed, false)
      assert.equal(h.registry.needsHydration(), true, 'a refusal retries on the next boot')
      assert.equal(
        h.diagnostics.some((diagnostic) => diagnostic.title === 'Workspace registry not seeded'),
        true,
        'a refusal is loud',
      )
    } finally {
      h.cleanup()
    }
  }
})

test('an empty offer WITH the intent record seeds an empty registry', () => {
  const h = harness()
  try {
    const result = h.registry.hydrate({
      workspaces: [],
      workspaceRegistryEmptyState: { reason: 'user_removed_all', updatedAt: '2026-08-06T00:00:00.000Z' },
      rawLocalStorage: JSON.stringify({ state: { workspaces: [] } }),
    })
    assert.equal(result.reason, 'seeded_empty_intent')
    assert.equal(h.registry.getRecords().length, 0)
    assert.equal(h.registry.needsHydration(), false, 'the user really did remove everything')
  } finally {
    h.cleanup()
  }
})

test('hydration drops one bad record and keeps the rest', () => {
  const h = harness()
  try {
    const good = create(h, { name: 'Good' }).workspace
    const fresh = harness()
    try {
      const result = fresh.registry.hydrate({
        workspaces: [good, { id: 'broken', name: 'Broken' }],
        rawLocalStorage: JSON.stringify({ state: { workspaces: [{ id: good.id }, { id: 'broken' }] } }),
      })
      assert.equal(result.reason, 'seeded')
      assert.deepEqual(result.droppedRecordIds, ['broken'])
      assert.deepEqual(
        fresh.registry.getRecords().map((record) => record.id),
        [good.id],
      )
      assert.equal(
        fresh.diagnostics.some((diagnostic) => diagnostic.title === 'Workspace dropped during registry migration'),
        true,
      )
    } finally {
      fresh.cleanup()
    }
  } finally {
    h.cleanup()
  }
})

test('hydration validates a window routing block from an old profile', () => {
  const h = harness()
  try {
    const good = create(h, { name: 'Good' }).workspace
    const fresh = harness()
    try {
      const result = fresh.registry.hydrate({
        workspaces: [good],
        primaryWorkspaceWindowId: 'primary',
        // One well-formed window and one malformed entry, as an old profile can
        // carry. Seeding the malformed one verbatim would break routing on the
        // very first boot.
        workspaceWindows: [
          {
            id: 'primary',
            kind: 'primary',
            workspaceIds: [good.id],
            activeWorkspaceId: good.id,
            bounds: null,
            isMaximized: false,
            displayId: null,
            createdAt: 0,
            lastFocusedAt: 0,
          },
          { id: 'broken', kind: 'detached' },
        ],
        rawLocalStorage: JSON.stringify({ state: { workspaces: [{ id: good.id }] } }),
      })
      assert.equal(result.reason, 'seeded')
      assert.deepEqual(
        fresh.registry.getState().workspaceWindows.map((windowState) => windowState.id),
        ['primary'],
        'the malformed window is dropped; the valid one seeds normally',
      )
    } finally {
      fresh.cleanup()
    }
  } finally {
    h.cleanup()
  }
})

test('hydration keeps one view of two records of one chat: the one in the window focused last, in that window only', async () => {
  const h = harness()
  try {
    const record = (id: string, label: string) => ({
      id,
      name: id,
      mode: 'standard',
      folderPath: null,
      templateId: 'solo',
      agents: {},
      worktreeState: { containerPath: null, entries: {}, updatedAt: null },
      createdAt: 1,
      remoteOrigin: { connectionId: 'desk-b', machineName: 'build-box', workspaceId: 'chat-9' },
      layoutModel: { global: { label }, borders: [], layout: { type: 'row', children: [] } },
    })
    const local = { ...record('local-1', 'local'), remoteOrigin: undefined }
    const window = (id: string, workspaceIds: string[], active: string, lastFocusedAt: number) => ({
      id,
      kind: id === 'primary' ? 'primary' : 'detached',
      workspaceIds,
      activeWorkspaceId: active,
      bounds: null,
      isMaximized: false,
      displayId: null,
      createdAt: 0,
      lastFocusedAt,
    })
    const result = h.registry.hydrate({
      workspaces: [record('dup-primary', 'primary'), local, record('dup-detached', 'detached')],
      primaryWorkspaceWindowId: 'primary',
      activeWorkspaceId: 'dup-primary',
      workspaceWindows: [
        window('primary', ['dup-primary', 'local-1'], 'dup-primary', 10),
        window('w2', ['dup-detached'], 'dup-detached', 20),
      ],
      rawLocalStorage: JSON.stringify({ state: { workspaces: [{ id: 'dup-primary' }] } }),
    })
    assert.equal(result.reason, 'seeded')
    const key = 'waiting:tailnet:desk-b|chat-9'
    const state = h.registry.getState()
    assert.deepEqual(
      state.chatViews.map((view) => [view.key, (view.layoutModel.global as { label?: string }).label]),
      [
        [key, 'detached'],
        [ownChatKey('local-1'), 'local'],
      ],
    )
    assert.deepEqual(
      state.workspaceWindows.map((each) => [each.id, each.chats, each.activeChat]),
      [
        ['primary', [ownChatKey('local-1')], ownChatKey('local-1')],
        ['w2', [key], key],
      ],
    )
    await h.store.flush()
    const saved = h.readFile()!.file
    assert.deepEqual(
      saved.workspaceWindows.map((each) => each.chats),
      [[ownChatKey('local-1')], [key]],
      'what is written lists each view in one window',
    )
  } finally {
    h.cleanup()
  }
})

test('a corrupt registry file is refused rather than presented as an empty list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sprintengine-workspace-registry-corrupt-'))
  try {
    writeFileSync(join(dir, WORKSPACE_REGISTRY_FILE_NAME), '{ truncated', 'utf8')
    // The upgrade's import finds it, cannot read it, and leaves it as it was.
    const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
    assert.deepEqual(importChatRecords(connection, dir)[0], {
      source: WORKSPACE_REGISTRY_FILE_NAME,
      records: 0,
      skipped: 1,
    })
    connection.close()
    const diagnostics: WorkspaceRegistryDiagnostic[] = []
    const registry = createWorkspaceRegistryService({
      addressing: testChatViewAddressing(),
      store: createWorkspaceRegistryStore({ database: testDatabaseAt(dir) }),
      logDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    })
    assert.equal(registry.getRecords().length, 0)
    assert.equal(registry.needsHydration(), true, 'the next boot re-seeds from the untouched legacy key')
    assert.equal(
      diagnostics.some((diagnostic) => diagnostic.title === 'Workspace registry unreadable'),
      true,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a retired-mode row is dropped on load and cannot be proposed back', async () => {
  const h = harness()
  try {
    const kept = create(h, { name: 'Kept', folderPath: '/repo' })
    const retired = create(h, { name: 'Old sprint', folderPath: '/repo' })
    await h.registry.flush()

    // An older build wrote the second row as a sprint-engine workspace, and
    // left it the active one.
    const raw = savedRegistry(h.dir) as unknown as {
      workspaces: { id: string; mode: string }[]
      activeChat: string | null
      workspaceWindows: { chats: string[]; activeChat: string | null }[]
    }
    raw.workspaces.find((record) => record.id === retired.workspace.id)!.mode = 'sprintengine'
    raw.activeChat = retired.view.key
    raw.workspaceWindows[0]!.activeChat = retired.view.key
    assert.equal(raw.workspaceWindows[0]!.chats.includes(retired.view.key), true)
    seedRegistry(h.dir, raw)

    const diagnostics: WorkspaceRegistryDiagnostic[] = []
    const store = createWorkspaceRegistryStore({
      database: testDatabaseAt(h.dir),
      logDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    })
    const registry = createWorkspaceRegistryService({
      addressing: testChatViewAddressing(),
      store,
      logDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    })
    const sync = createWorkspaceSyncService({ registry })

    // Main's own consumers read these: the gateway's workspace_list and the
    // phone snapshot never see the retired row.
    assert.deepEqual(
      registry.getRecords().map((record) => record.id),
      [kept.workspace.id],
    )
    const snapshot = sync.getSnapshot().state
    assert.deepEqual(
      snapshot.workspaces.map((record) => record.id),
      [kept.workspace.id],
    )
    assert.equal(snapshot.workspaceWindows[0]!.chats.includes(retired.view.key), false)
    assert.equal(snapshot.workspaceWindows[0]!.activeChat, null)
    assert.equal(snapshot.activeChat, null)
    assert.equal(
      snapshot.chatViews.some((view) => view.key === retired.view.key),
      false,
      'its view goes with it',
    )
    assert.equal(diagnostics.length, 0, 'a retired row is filtered quietly, not reported as a malformed record')

    // A window that still holds the row cannot propose it back…
    const reproposed = sync.dispatch({
      sourceWindowId: 'primary',
      command: {
        type: 'workspace.created',
        payload: {
          workspace: { ...retired.workspace, mode: 'sprintengine' },
          windowId: 'primary',
          insert: { kind: 'folder_head', folderPath: '/repo' },
        },
      },
    })
    assert.equal(reproposed.ok, false)
    assert.equal(reproposed.ok ? '' : reproposed.reason, 'retired_workspace_mode')
    // …nor adopt it, nor mint a fresh one…
    const adopted = sync.adoptWorkspace({ ...retired.workspace, mode: 'sprintengine' }, 'primary', '/repo', 'module')
    assert.equal(adopted.ok ? '' : adopted.reason, 'retired_workspace_mode')
    const minted = sync.createWorkspace({ folderPath: '/repo', mode: 'sprintengine' }, 'gateway')
    assert.equal(minted.ok ? '' : minted.reason, 'retired_workspace_mode')
    // …and an edit naming it is refused as unknown.
    const renamed = sync.dispatch({
      sourceWindowId: 'primary',
      command: {
        type: 'workspace.rename',
        payload: { workspaceId: retired.workspace.id, name: 'Back', editedAt: 9_999_999 },
      },
    })
    assert.equal(renamed.ok ? '' : renamed.reason, 'unknown_workspace')
    assert.deepEqual(
      registry.getRecords().map((record) => record.id),
      [kept.workspace.id],
    )

    // The next accepted write persists the registry without the row.
    const ok = sync.createWorkspace({ name: 'Fresh', folderPath: '/repo' }, 'gateway')
    assert.ok(ok.ok)
    await registry.flush()
    const persisted = savedRegistry(h.dir) as unknown as { workspaces: { id: string }[] }
    assert.equal(
      persisted.workspaces.some((record) => record.id === retired.workspace.id),
      false,
    )
  } finally {
    h.cleanup()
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
    h.cleanup()
  }
})

console.log('workspace-registry-service.test.ts: ok')
