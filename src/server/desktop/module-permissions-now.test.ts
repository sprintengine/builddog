import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { CapabilityManifest } from '../../shared/modules/manifest'
import { modulePermissionsNow } from './module-permissions-now'

const extension = {
  id: 'local.board',
  displayName: 'Board',
  version: 1,
  defaultEnabled: true,
  source: 'third-party',
  permissions: ['conversation:own', 'conversation:bypass', 'limits:read'],
} as CapabilityManifest

test('an extension holds what its approval grants now, not what its manifest asks', () => {
  const narrowed = modulePermissionsNow(extension, () => ['conversation:own'])
  assert.deepEqual(narrowed, ['conversation:own'], 'a narrowed approval loses bypass and the limits')
  assert.deepEqual(
    modulePermissionsNow(extension, () => null),
    [],
    'no longer approved, it holds nothing',
  )
  assert.deepEqual(modulePermissionsNow(extension, null), [], 'before the kernel exists, nothing either')
})

test('one of BuildDog’s own modules holds what its manifest says, and an unknown module nothing', () => {
  const own = { ...extension, id: 'agent-runtime', source: undefined } as unknown as CapabilityManifest
  assert.deepEqual(
    modulePermissionsNow(own, () => null),
    extension.permissions,
  )
  assert.equal(
    modulePermissionsNow(undefined, () => ['x']),
    undefined,
  )
})
