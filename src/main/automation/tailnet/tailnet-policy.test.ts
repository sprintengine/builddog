import { removeTestFolder, testDatabaseAt } from '../../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../../../server/policy/machine-policy'
import { createTailnetRemoteService } from './tailnet-service'
import { createTailnetShareService } from './tailnet-share-service'
import { writeTailnetSettings } from './tailnet-settings'

// Remote control under a managed policy that switches it off: the listener
// does not start, nothing pairs or is shared, and the devices paired before
// are forgotten when the service starts.

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

const managed = (enabled: boolean) =>
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { remoteControl: { enabled } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

function service(dir: string) {
  return createTailnetRemoteService({
    resolveUserDataDir: () => dir,
    database: testDatabaseAt(dir),
    serverName: 'builddog',
    serverVersion: '9.9.9',
    resolveTools: () => [],
    isMutation: () => false,
    resolveBindAddress: () => '127.0.0.1',
    withdrawStaleHttps: async () => undefined,
  })
}

test('with remote control switched off, the listener stays down and the paired devices are forgotten', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-policy-'))
  writeTailnetSettings(dir, { enabled: true, port: await freePort(), notifications: true })
  const before = service(dir)
  try {
    assert.equal((await before.initialize()).running, true)
    assert.ok(before.grantReverseDevice({ machineName: 'mac-mini', scopes: ['machine:operate'] }))
    assert.equal(before.getStatus().devices.length, 1)
  } finally {
    await before.shutdown()
  }

  managed(false)
  const after = service(dir)
  try {
    const status = await after.initialize()
    assert.equal(status.running, false)
    assert.equal(status.enabled, false)
    assert.equal(status.devices.length, 0)
    await assert.rejects(after.setEnabled(true), /Acme has switched remote control off/u)
    await assert.rejects(after.setHttps(true), /Acme/u)
    assert.throws(() => after.offerPairing(), /Acme/u)
    // Turning things off is always allowed.
    assert.equal((await after.setEnabled(false)).enabled, false)
  } finally {
    await after.shutdown()
    await removeTestFolder(dir)
  }
})

test('with remote control switched off, no port is shared on the tailnet', async () => {
  managed(false)
  let asked = false
  const shares = createTailnetShareService({
    read: async () => {
      asked = true
      return null
    },
  })
  const answer = await shares.share(5173)
  assert.equal(answer.ok, false)
  assert.match(!answer.ok ? answer.message : '', /Acme has switched remote control off/u)
  assert.equal(asked, true, 'the status is still read, so that the caller sees what is shared')
})

test('a policy that leaves remote control on changes nothing', async () => {
  managed(true)
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-policy-on-'))
  writeTailnetSettings(dir, { enabled: true, port: await freePort(), notifications: true })
  const remote = service(dir)
  try {
    assert.equal((await remote.initialize()).running, true)
    assert.ok(remote.offerPairing().token)
  } finally {
    await remote.shutdown()
    await removeTestFolder(dir)
  }
})
