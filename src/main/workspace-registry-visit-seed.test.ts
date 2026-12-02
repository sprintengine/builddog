import assert from 'node:assert/strict'
import { test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testDatabaseAt } from '../../tests/studio-database'
import { createWorkspaceRegistryStore } from './workspace-registry-store'
import { createWorkspaceRegistryService } from './workspace-registry-service'
import { createWorkspaceSyncService } from './workspace-sync-service'
import { testChatViewAddressing } from '../shared/chat-views.test-helper'

// A chat's visit clock starts at its birth, so no load marks it seen.

function boot(dir: string, now: number) {
  const store = createWorkspaceRegistryStore({ database: testDatabaseAt(dir) })
  let ids = 0
  const registry = createWorkspaceRegistryService({
    addressing: testChatViewAddressing(),
    store,
    now: () => now,
    newWorkspaceId: () => `ws-${++ids}`,
  })
  const sync = createWorkspaceSyncService({ registry, now: () => now })
  return { store, registry, sync }
}

function withDir(run: (dir: string) => Promise<void> | void) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sprintengine-visit-seed-'))
    try {
      await run(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

test(
  'a chat made under this build is born with its creation as its visit, so no later load marks it seen',
  withDir(async (dir) => {
    const first = boot(dir, 1_000)
    const created = first.sync.createWorkspace({ name: 'Never opened' }, 'gateway')
    assert.ok(created.ok)
    const record = first.registry.getRecord('ws-1')
    assert.equal(record?.lastVisitedAt, record?.createdAt)
    await first.registry.flush()

    const later = boot(dir, 9_000)
    assert.equal(later.registry.getRecord('ws-1')?.lastVisitedAt, record?.createdAt)
  }),
)

test(
  'a chat imported from an agent CLI’s history is born seen as of its last move, not unread from its start',
  withDir((dir) => {
    const { registry, sync } = boot(dir, 90_000)
    const created = sync.createWorkspace(
      { name: 'Imported', imported: { startedAt: 1_000, lastActiveAt: 40_000 } },
      'gateway',
    )
    assert.ok(created.ok)
    const record = registry.getRecord('ws-1')
    assert.equal(record?.createdAt, 1_000)
    assert.equal(record?.lastTurnEndedAt, 40_000)
    assert.equal(record?.lastVisitedAt, 40_000, 'its last finish is not one nobody has seen')
  }),
)
