import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  AGENT_TELEMETRY_OFF_ENV,
  capPermissionPreset,
  policyAgentEnv,
  policyAllows,
  policyAllowsAgent,
  policyAllowsCustomAgents,
  policyAllowsExtensionAutoUpdate,
  policyAllowsFeedOverrides,
  policyExtensionRefusal,
  policyFeedSource,
  policyUpdates,
  settingUnderPolicy,
} from './policy-limits'
import type { ManagedPolicy } from './policy-schema'

const base: ManagedPolicy = { version: 1, organization: 'Acme' }

test('an unmanaged machine is allowed everything', () => {
  assert.equal(policyAllows(null, 'containers'), true)
  assert.deepEqual(policyFeedSource(null, 'marketplace'), { kind: 'default' })
  assert.equal(policyAllowsFeedOverrides(null), true)
  assert.deepEqual(policyUpdates(null), { enabled: true, feedUrl: null, allowNightly: true })
  assert.equal(policyExtensionRefusal(null, { id: 'x', origin: 'development', worker: true }), null)
  assert.equal(policyAllowsAgent(null, 'codex'), true)
  assert.deepEqual(policyAgentEnv(null, 'claude-code'), {})
  assert.equal(capPermissionPreset(null, 'bypass'), 'bypass')
})

test('a policy with no limits allows every feature, but environment variables no longer move the feeds', () => {
  assert.equal(policyAllows(base, 'browser'), true)
  assert.equal(policyAllowsFeedOverrides(base), false)
})

test('a feed is off, mirrored or the default', () => {
  const policy: ManagedPolicy = {
    ...base,
    limits: { feeds: { skillSources: { enabled: false }, marketplace: { url: 'https://mirror.example.com/m.json' } } },
  }
  assert.deepEqual(policyFeedSource(policy, 'skillSources'), { kind: 'off' })
  assert.deepEqual(policyFeedSource(policy, 'marketplace'), {
    kind: 'mirror',
    url: 'https://mirror.example.com/m.json',
  })
  assert.deepEqual(policyFeedSource(policy, 'modelManifest'), { kind: 'default' })
})

test('extensions are held to the switch, the allow list, the catalogue, development and workers', () => {
  const policy = (extensions: NonNullable<ManagedPolicy['limits']>['extensions']): ManagedPolicy => ({
    ...base,
    limits: { extensions },
  })
  const plain = { id: 'acme.board', origin: 'catalogue' as const, worker: false }
  assert.equal(policyExtensionRefusal(policy({ enabled: false }), plain), 'extensions-off')
  assert.equal(policyExtensionRefusal(policy({ allow: ['acme/*'] }), plain), null)
  assert.equal(policyExtensionRefusal(policy({ allow: ['acme.board'] }), plain), null)
  assert.equal(policyExtensionRefusal(policy({ allow: ['other/*'] }), plain), 'not-allowed')
  assert.equal(
    policyExtensionRefusal(policy({ allow: ['beta/*'] }), {
      id: 'board',
      publisher: 'Beta',
      origin: 'catalogue',
      worker: false,
    }),
    null,
  )
  assert.equal(
    policyExtensionRefusal(policy({ catalogueOnly: true }), { ...plain, origin: 'folder' }),
    'not-from-catalogue',
  )
  assert.equal(policyExtensionRefusal(policy({ catalogueOnly: true }), { ...plain, origin: 'bundled' }), null)
  assert.equal(
    policyExtensionRefusal(policy({ allowDevelopment: false }), { ...plain, origin: 'development' }),
    'development',
  )
  assert.equal(policyExtensionRefusal(policy({ allowWorkers: false }), { ...plain, worker: true }), 'worker')
})

test('extension updates stop with the catalogue, with extensions, or on their own', () => {
  assert.equal(policyAllowsExtensionAutoUpdate(base), true)
  assert.equal(policyAllowsExtensionAutoUpdate({ ...base, limits: { extensions: { autoUpdate: false } } }), false)
  assert.equal(policyAllowsExtensionAutoUpdate({ ...base, limits: { extensions: { enabled: false } } }), false)
  assert.equal(
    policyAllowsExtensionAutoUpdate({ ...base, limits: { feeds: { extensionCatalogue: { enabled: false } } } }),
    false,
  )
})

test('agents are held to the allow list and the environment that the policy pins', () => {
  const policy: ManagedPolicy = {
    ...base,
    limits: {
      agents: { allow: ['claude-code'], env: { 'claude-code': { CLAUDE_CODE_USE_BEDROCK: '1' } } },
      agentTelemetry: { enabled: false },
    },
  }
  assert.equal(policyAllowsAgent(policy, 'claude-code'), true)
  assert.equal(policyAllowsAgent(policy, 'codex'), false)
  assert.deepEqual(policyAgentEnv(policy, 'claude-code'), { ...AGENT_TELEMETRY_OFF_ENV, CLAUDE_CODE_USE_BEDROCK: '1' })
  assert.deepEqual(policyAgentEnv(policy, 'codex'), { ...AGENT_TELEMETRY_OFF_ENV })
  assert.equal(policyAgentEnv(policy, 'codex')['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'], '1')
  assert.deepEqual(policyAgentEnv(base, 'codex'), {})
})

test('an agent that the person added is held to the allow list, the switch for such agents, and the cap', () => {
  const under = (agents: NonNullable<ManagedPolicy['limits']>['agents']): ManagedPolicy => ({
    ...base,
    limits: { agents },
  })
  assert.equal(policyAllowsAgent(null, 'acp-tiny'), true)
  assert.equal(policyAllowsAgent(under({ allow: ['claude-code'] }), 'acp-tiny'), false)
  assert.equal(policyAllowsAgent(under({ allow: ['acp-tiny'] }), 'acp-tiny'), true)
  // The switch turns away the ones that the list names as well, and no other agent.
  const off = under({ allow: ['acp-tiny', 'codex'], allowCustom: false })
  assert.equal(policyAllowsCustomAgents(off), false)
  assert.equal(policyAllowsAgent(off, 'acp-tiny'), false)
  assert.equal(policyAllowsAgent(off, 'codex'), true)
  // Nothing can make such an agent ask first, so a cap below Bypass turns it away too.
  assert.equal(policyAllowsAgent(under({ maxPermissionMode: 'auto' }), 'acp-tiny'), false)
  assert.equal(policyAllowsAgent(under({ maxPermissionMode: 'bypass' }), 'acp-tiny'), true)
  assert.equal(policyAllowsAgent(under({ maxPermissionMode: 'auto' }), 'codex'), true)
})

test('the permission cap takes a launch down to it, and never up', () => {
  const policy: ManagedPolicy = { ...base, limits: { agents: { maxPermissionMode: 'auto' } } }
  assert.equal(capPermissionPreset(policy, 'bypass'), 'auto')
  assert.equal(capPermissionPreset(policy, 'auto'), 'auto')
  assert.equal(capPermissionPreset(policy, 'manual'), 'manual')
  // `none` leaves the CLI to its own configuration, which the cap cannot
  // judge, so it starts at the strictest level rather than at the cap.
  assert.equal(capPermissionPreset(policy, 'none'), 'manual')
  assert.equal(capPermissionPreset(policy, 'plan'), 'manual')
  assert.equal(capPermissionPreset(base, 'none'), 'none')
})

test('a locked setting wins over the person, and an unlocked one is only the default', () => {
  const locked: ManagedPolicy = { ...base, settings: { checkCliVersions: { value: false, locked: true } } }
  const unlocked: ManagedPolicy = { ...base, settings: { checkCliVersions: { value: false } } }
  assert.equal(settingUnderPolicy(locked, 'checkCliVersions', true, true), false)
  assert.equal(settingUnderPolicy(unlocked, 'checkCliVersions', true, true), true)
  assert.equal(settingUnderPolicy(unlocked, 'checkCliVersions', undefined, true), false)
  assert.equal(settingUnderPolicy(null, 'checkCliVersions', undefined, true), true)
})

test('work at a set time is allowed unless the policy says otherwise', () => {
  assert.equal(policyAllows(base, 'schedules'), true)
  assert.equal(policyAllows({ ...base, limits: { schedules: { enabled: true } } }, 'schedules'), true)
  assert.equal(policyAllows({ ...base, limits: { schedules: { enabled: false } } }, 'schedules'), false)
})

test('BuildDog may install programs unless the policy says otherwise', () => {
  assert.equal(policyAllows(base, 'installs'), true)
  assert.equal(policyAllows({ ...base, limits: { installs: { enabled: false } } }, 'installs'), false)
})
