import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { testDatabaseAt } from '../../../../tests/studio-database'
import { createTailnetDeviceStore } from './tailnet-devices'

// The devices paired with this Studio are kept in the data folder's database,
// a row each. In memory the store is the authority: a revoke holds at once,
// and is saved behind it.

const scratch = () => mkdtempSync(join(tmpdir(), 'tailnet-devices-'))

const mint = { name: 'android-phone', scopes: ['workspace:read' as const], origin: { kind: 'code' as const, by: null } }

test('a paired device is kept for the next start, and a revoked one stays revoked', async () => {
  const dir = scratch()
  const store = createTailnetDeviceStore({ database: testDatabaseAt(dir) })
  const kept = store.mintDevice(mint as never)
  const revoked = store.mintDevice({ ...mint, name: 'dev-macbook-air' } as never)
  assert.equal(store.revokeDevice(revoked.device.id), true)
  assert.equal(store.authenticate(revoked.deviceToken), null, 'refused from this moment')
  await store.flush()

  const restarted = createTailnetDeviceStore({ database: testDatabaseAt(dir) })
  assert.deepEqual(
    restarted.listDevices().map((device) => device.id),
    [kept.device.id],
  )
  assert.equal(restarted.authenticate(kept.deviceToken)?.id, kept.device.id)
  assert.equal(restarted.authenticate(revoked.deviceToken), null, 'and after a restart')
})

test('a row that does not read is not trusted, and the others still are', async () => {
  const dir = scratch()
  const store = createTailnetDeviceStore({ database: testDatabaseAt(dir) })
  const kept = store.mintDevice(mint as never)
  await store.flush()
  await testDatabaseAt(dir).run('INSERT INTO devices (id, position, body) VALUES (?, 9, ?)', [
    'tnd_broken',
    '{"id":"tnd_broken","name":"x","scopes":["workspace:read"]',
  ])
  const logged: string[] = []
  const restarted = createTailnetDeviceStore({ database: testDatabaseAt(dir), log: (line) => logged.push(line) })
  assert.deepEqual(
    restarted.listDevices().map((device) => device.id),
    [kept.device.id],
  )
  assert.ok(logged.some((line) => /tnd_broken/u.test(line)))
})

test('an introduced device keeps the device that introduced it across a restart', async () => {
  const dir = scratch()
  const store = createTailnetDeviceStore({ database: testDatabaseAt(dir) })
  const origin = { kind: 'introduced' as const, by: 'desk', introducer: 'tnd_desk' }
  const peer = { name: 'mac-mini', stableNodeId: 'nMacMini1', loginName: null }
  const minted = store.mintDevice({ name: 'laptop', scopes: ['machine:operate'], origin, peer })
  assert.deepEqual(minted.device.origin, origin)
  // Only an introduced device carries an introducer.
  const other = store.mintDevice({ ...mint, origin: { kind: 'code', by: null, introducer: 'tnd_desk' } } as never)
  assert.deepEqual(other.device.origin, { kind: 'code', by: null })
  await store.flush()

  const restarted = createTailnetDeviceStore({ database: testDatabaseAt(dir) })
  assert.deepEqual(restarted.listDevices().find((device) => device.id === minted.device.id)?.origin, origin)
  assert.equal(restarted.nodeOf(minted.device.id)?.stableNodeId, 'nMacMini1')
  assert.equal(restarted.nodeOf(other.device.id), null)
})
