import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import type { ManagedPolicy } from '../shared/policy/policy-schema'
import type { PluginManifest } from '../shared/plugin-manifest'
import {
  agentPolicyRefusal,
  capTerminalPermissionSetting,
  savedRulesRefusal,
  unaskedToolsRefusal,
  withPolicyAgentEnv,
  withPolicyPermissionCap,
} from './agent-policy'
import { cliProbeEnv } from './cli-probe-env'
import { installCli, updateCli } from './cli-runtime-install'

function manage(limits: ManagedPolicy['limits']): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

test('an unmanaged machine starts every CLI as it was asked to', () => {
  assert.equal(agentPolicyRefusal('codex'), null)
  assert.deepEqual(withPolicyPermissionCap({ permissionPreset: 'bypass' as const }), { permissionPreset: 'bypass' })
  assert.deepEqual(withPolicyAgentEnv('codex', { HOME: '/Users/dev' }), { HOME: '/Users/dev' })
  assert.equal(capTerminalPermissionSetting('bypass', undefined), 'bypass')
})

test('a CLI that the policy does not list is refused in words that name the organisation', () => {
  manage({ agents: { allow: ['claude-code'] } })
  assert.equal(agentPolicyRefusal('claude-code'), null)
  assert.match(agentPolicyRefusal('codex') ?? '', /Acme manages BuildDog on this computer and doesn’t allow codex/u)
  // A provider that is not a CLI is not the policy's to refuse.
  assert.equal(agentPolicyRefusal(null), null)
})

test('the policy pins its variables over the person’s own, and turns agent telemetry off', () => {
  manage({
    agents: { env: { 'claude-code': { CLAUDE_CODE_USE_BEDROCK: '1' } } },
    agentTelemetry: { enabled: false },
  })
  const env: Record<string, string | undefined> = withPolicyAgentEnv('claude-code', {
    CLAUDE_CODE_USE_BEDROCK: '0',
    HOME: '/Users/dev',
  } as Record<string, string | undefined>)
  assert.equal(env['CLAUDE_CODE_USE_BEDROCK'], '1')
  assert.equal(env['HOME'], '/Users/dev')
  assert.equal(env['DISABLE_TELEMETRY'], '1')
  assert.equal(env['CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'], '1')
  // A background check runs with the same variables as a launch.
  assert.equal(cliProbeEnv('claude-code').CLAUDE_CODE_USE_BEDROCK, '1')
  assert.equal(cliProbeEnv('grok').GROK_DISABLE_AUTOUPDATER, '1')
  assert.equal(cliProbeEnv('grok').DISABLE_TELEMETRY, '1')
})

test('a chat starts no looser than the cap, and a capped level loses the CLI’s own mode', () => {
  manage({ agents: { maxPermissionMode: 'manual' } })
  assert.deepEqual(withPolicyPermissionCap({ permissionPreset: 'bypass' as const, permissionMode: 'yolo' }), {
    permissionPreset: 'manual',
  })
  // No preset is the default, Auto, which is above this cap.
  assert.deepEqual(withPolicyPermissionCap({}), { permissionPreset: 'manual' })
  assert.deepEqual(withPolicyPermissionCap({ permissionPreset: 'manual' as const, permissionMode: 'plan' }), {
    permissionPreset: 'manual',
    permissionMode: 'plan',
  })
})

test('a terminal launch is held to the cap, and its own modes by the level that the manifest gives them', () => {
  manage({ agents: { maxPermissionMode: 'auto' } })
  const manifest = {
    permissionPresets: { plan: { level: 'manual' }, yolo: { level: 'bypass' }, odd: {} },
  } as unknown as PluginManifest
  assert.equal(capTerminalPermissionSetting('bypass', manifest), 'auto')
  // `none` and a mode with no level leave the CLI to rules that the cap
  // cannot judge, so they start at the strictest level, never at the cap.
  assert.equal(capTerminalPermissionSetting('none', manifest), 'manual')
  assert.equal(capTerminalPermissionSetting('manual', manifest), 'manual')
  assert.equal(capTerminalPermissionSetting('plan', manifest), 'plan')
  assert.equal(capTerminalPermissionSetting('yolo', manifest), 'auto')
  assert.equal(capTerminalPermissionSetting('odd', manifest), 'manual')
  assert.deepEqual(withPolicyPermissionCap({ permissionPreset: 'none' as const }), { permissionPreset: 'manual' })
})

test('a CLI that the policy refuses is neither installed nor updated, whoever asks', async () => {
  manage({ agents: { allow: ['claude-code'] } })
  const words = /Acme manages BuildDog on this computer and doesn’t allow codex/u
  // Neither of these calls could change this machine without the refusal: no
  // installer has that id, and no version is older than 0.0.0.
  const installed = await installCli({ cli: 'codex', methodId: 'no-such-installer' }, undefined)
  assert.equal(installed.ok, false)
  assert.match(installed.error ?? '', words)
  const updated = await updateCli('codex', undefined, undefined, { latestVersion: async () => '0.0.0' })
  assert.equal(updated.ok, false)
  assert.equal(updated.outcome, 'failed')
  assert.match(updated.error ?? '', words)
})

test('no tool runs unasked under a cap below Bypass, whatever level the launch asked for', () => {
  const asked = { permissionPreset: 'manual' as const, allowedTools: ['Bash'] }
  assert.equal(unaskedToolsRefusal(), null)
  assert.deepEqual(withPolicyPermissionCap(asked), asked)
  for (const maxPermissionMode of ['manual', 'auto'] as const) {
    manage({ agents: { maxPermissionMode } })
    assert.deepEqual(withPolicyPermissionCap(asked), { permissionPreset: 'manual' })
    assert.match(unaskedToolsRefusal() ?? '', /Acme manages BuildDog/u)
  }
  manage({ agents: { maxPermissionMode: 'bypass' } })
  assert.deepEqual(withPolicyPermissionCap(asked), asked)
})

test('a cap of Manual holds saved rules, and the mode that lets a CLI’s own allow rules answer', () => {
  const asked = { permissionPreset: 'manual' as const, permissionMode: 'dontAsk' }
  manage({ agents: { maxPermissionMode: 'auto' } })
  assert.equal(savedRulesRefusal(), null)
  assert.deepEqual(withPolicyPermissionCap(asked), asked)
  manage({ agents: { maxPermissionMode: 'manual' } })
  assert.match(savedRulesRefusal() ?? '', /Acme manages BuildDog/u)
  assert.deepEqual(withPolicyPermissionCap(asked), { permissionPreset: 'manual' })
})
