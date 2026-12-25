import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioWelcomeFrame } from '../../../../packages/studio-protocol/src/public'
import { policedSetting, welcomeManagedPolicy } from './managedPolicy'

function welcomeWith(document: Record<string, unknown> | null): StudioWelcomeFrame {
  return {
    ...(document ? { policy: { organization: 'Acme', fingerprint: '0123456789abcdef', document } } : {}),
  } as unknown as StudioWelcomeFrame
}

test('a welcome without a policy is an unmanaged machine', () => {
  assert.equal(welcomeManagedPolicy(welcomeWith(null)), null)
  assert.equal(welcomeManagedPolicy(null), null)
})

test('a welcome whose policy this window cannot read shows no policy', () => {
  assert.equal(welcomeManagedPolicy(welcomeWith({ version: 1, organization: 'Acme', limits: { nope: {} } })), null)
})

test('a locked setting shows the policy’s value and the organisation that locks it', () => {
  const managed = welcomeManagedPolicy(
    welcomeWith({ version: 1, organization: 'Acme', settings: { checkCliVersions: { value: false, locked: true } } }),
  )
  assert.deepEqual(policedSetting(managed, 'checkCliVersions', true, true, true), { value: false, lockedBy: 'Acme' })
})

test('an unlocked setting is the default only until the person chooses', () => {
  const off = welcomeManagedPolicy(
    welcomeWith({ version: 1, organization: 'Acme', settings: { checkCliVersions: { value: false } } }),
  )
  assert.deepEqual(policedSetting(off, 'checkCliVersions', true, true, false), { value: false, lockedBy: null })
  // Turning the check back on is a choice, though it is the app's default too.
  assert.deepEqual(policedSetting(off, 'checkCliVersions', true, true, true), { value: true, lockedBy: null })
  assert.deepEqual(policedSetting(null, 'checkCliVersions', true, true, false), { value: true, lockedBy: null })
})

test('a stored value that differs from the default is a choice, whichever build stored it', () => {
  const on = welcomeManagedPolicy(
    welcomeWith({ version: 1, organization: 'Acme', settings: { checkCliVersions: { value: true } } }),
  )
  assert.deepEqual(policedSetting(on, 'checkCliVersions', false, true, false), { value: false, lockedBy: null })
})
