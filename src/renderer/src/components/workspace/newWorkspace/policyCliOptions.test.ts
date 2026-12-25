import assert from 'node:assert/strict'
import { test } from 'vitest'

import { bundledPermissionModes } from '../../../../../../tests/permission-modes'
import type { ManagedPolicy } from '../../../../../shared/policy/policy-schema'
import type { PluginCatalogEntry } from '../../../../../shared/workspace'
import { optionsUnderPolicy, permissionUnderPolicy } from './policyCliOptions'

const CLIS = ['claude-code', 'codex', 'cursor', 'kimi-code', 'antigravity']
const options = CLIS.map((value) => ({ value }))
const entries = CLIS.map((id) => ({ id, permissionModes: bundledPermissionModes(id) }) as unknown as PluginCatalogEntry)
const policyOf = (agents: NonNullable<ManagedPolicy['limits']>['agents']): ManagedPolicy => ({
  version: 1,
  organization: 'Acme',
  limits: { agents },
})
const offered = (policy: ManagedPolicy | null, launch: 'chat' | 'terminal'): string[] =>
  optionsUnderPolicy(options, policy, launch, entries).map((option) => option.value)

test('with no policy, and under a cap of Bypass, every agent is offered', () => {
  assert.deepEqual(offered(null, 'chat'), CLIS)
  assert.deepEqual(offered(policyOf({ maxPermissionMode: 'bypass' }), 'terminal'), CLIS)
})

test('an agent that the policy does not allow is not offered', () => {
  assert.deepEqual(offered(policyOf({ allow: ['codex'] }), 'chat'), ['codex'])
  assert.deepEqual(offered(policyOf({ allow: ['codex'] }), 'terminal'), ['codex'])
})

test('an agent with no level within the cap is not offered, by what each kind of launch can be held to', () => {
  assert.deepEqual(offered(policyOf({ maxPermissionMode: 'manual' }), 'terminal'), ['claude-code', 'codex'])
  assert.deepEqual(offered(policyOf({ maxPermissionMode: 'manual' }), 'chat'), ['claude-code', 'codex'])
  // Kimi Code has no Auto in a terminal, and its chat runs it. Antigravity is the other way round.
  const auto = policyOf({ maxPermissionMode: 'auto' })
  assert.deepEqual(offered(auto, 'terminal'), ['claude-code', 'codex', 'cursor', 'antigravity'])
  assert.deepEqual(offered(auto, 'chat'), ['claude-code', 'codex', 'cursor', 'kimi-code'])
})

test('a stored level above the cap shows as the level that the launch gets, without the mode of its own', () => {
  const manual = policyOf({ maxPermissionMode: 'manual' })
  assert.deepEqual(permissionUnderPolicy(manual, 'auto', 'acceptEdits'), { preset: 'manual', mode: undefined })
  assert.deepEqual(permissionUnderPolicy(manual, 'none', undefined), { preset: 'manual', mode: undefined })
  assert.deepEqual(permissionUnderPolicy(manual, 'manual', 'dontAsk'), { preset: 'manual', mode: 'dontAsk' })
  assert.deepEqual(permissionUnderPolicy(null, 'bypass', undefined), { preset: 'bypass', mode: undefined })
})
