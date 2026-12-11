import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { createStudioPhoneReads } from '../../../server/phone/phone-reads'
import type { MobileControlPullRequestReader } from '../../mobile/control/pull-request'
import { deviceRig, refusalOf, until, type DeviceRig } from './tailnet-studio.test-helper'

// A paired device's reach to a Studio's shares and the pull request reads, on
// the real tailnet listener: its workspace read reads the shares, and its
// workspace operate reads a pull request in full (as the old command lane had
// it). A narrowed pairing is refused at the next request and a removed one is
// closed.

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const reader: MobileControlPullRequestReader = {
  summary: async () => ({ settled: false, reason: 'rate-limited' }),
  files: async () => ({ settled: false, reason: 'rate-limited' }),
  diff: async () => ({ settled: false, reason: 'rate-limited' }),
}

async function rig(): Promise<DeviceRig> {
  const phoneReads = createStudioPhoneReads({
    readShares: async () => [
      {
        id: 'serve:443',
        label: 'localhost:5173',
        url: 'https://mac-mini.example.ts.net/',
        localPort: 5173,
        machine: 'mac-mini',
      },
    ],
    pullRequests: reader,
  })
  const r = await deviceRig({ phoneReads })
  cleanups.push(() => r.dispose())
  return r
}

test('a read-only pairing reads the shares; the pull request reads need workspace operate', async () => {
  const r = await rig()
  const phone = await r.client(r.pair(['workspace:read', 'conversation:read']).token)
  assert.deepEqual(
    (await phone.rpc['shares.list']({})).shares.map((share) => share.localPort),
    [5173],
  )
  assert.equal(
    await refusalOf(phone.rpc['pullRequests.detail']({ url: 'https://github.com/acme/app/pull/1' })),
    'scope_required',
  )

  const operator = await r.client(r.pair(['workspace:operate']).token)
  // Reached, and refused for what GitHub said, in words.
  assert.equal(
    await refusalOf(operator.rpc['pullRequests.detail']({ url: 'https://github.com/acme/app/pull/1' })),
    'unavailable',
  )
})

test('a narrowed pairing is refused at its next request, and a removed one is closed', async () => {
  const r = await rig()
  const paired = r.pair(['workspace:read'])
  const phone = await r.client(paired.token)
  await phone.rpc['shares.list']({})
  r.devices.updateDeviceScopes(paired.id, ['conversation:read'])
  assert.equal(await refusalOf(phone.rpc['shares.list']({})), 'scope_required')
  r.devices.revokeDevice(paired.id)
  await until(() => phone.state !== 'open', 'the revoked connection to close')
})
