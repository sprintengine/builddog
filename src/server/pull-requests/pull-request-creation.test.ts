import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import { normalizeTextGenerationSettings } from '../../shared/text-generation/contract'
import type { StudioCore } from '../core/studio-core'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import { studioPullRequestCreationDeps } from './pull-request-creation'

vi.mock('../../main/plugin-registry-instance', () => ({
  listPluginRegistryEntries: () => [{ id: 'claude-code' }, { id: 'codex' }],
}))

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

test('a pull request is drafted by a CLI that the managed policy allows, whichever one the person chose', () => {
  const core = {
    textGenerationSettings: {
      get: () => normalizeTextGenerationSettings({ engine: { cli: 'claude-code', model: 'claude-haiku-5-5' } }),
    },
    agentLaunchSettings: { get: () => ({}) },
  } as unknown as StudioCore
  const engine = () => {
    const found = studioPullRequestCreationDeps(core).draftEngine()
    return typeof found === 'string' ? found : found.engine.cli
  }
  assert.equal(engine(), 'claude-code')
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['codex'] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  assert.equal(engine(), 'codex')
})

test('with nothing to draft it, it says whether text generation is off or no CLI here can', () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: [] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  const draftEngine = (enabled: boolean) =>
    studioPullRequestCreationDeps({
      textGenerationSettings: { get: () => normalizeTextGenerationSettings({ enabled }) },
      agentLaunchSettings: { get: () => ({}) },
    } as unknown as StudioCore).draftEngine()
  assert.equal(draftEngine(true), 'no-cli')
  assert.equal(draftEngine(false), 'off')
})
