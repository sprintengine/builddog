import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, test, vi } from 'vitest'

import { installElectronPlatformOver } from '../../tests/electron-platform'
import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import type { ManagedPolicy } from '../shared/policy/policy-schema'
import { createPluginRegistry } from './plugin-registry'
import { __resetPluginRegistryForTest, __setPluginRegistryForTest } from './plugin-registry-instance'
import { cleanupTerminalStartupScript, getShellLaunchConfig } from './terminal-launch'

vi.mock('electron', () => import('../../tests/stubs/electron'))
installElectronPlatformOver()

// The home is a scratch folder, so a launch that is allowed makes nothing in the real one.
beforeAll(() => {
  vi.stubEnv('HOME', mkdtempSync(join(tmpdir(), 'terminal-launch-policy-')))
  const registry = createPluginRegistry({ bundledRoot: join(process.cwd(), 'resources', 'plugins') })
  __setPluginRegistryForTest(registry, registry.loadSync())
})
afterAll(() => {
  vi.unstubAllEnvs()
  __resetPluginRegistryForTest()
})
afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

// Every terminal launcher (a window's, the phone's, a schedule's and an
// agent tool's) builds its launch here, so the policy holds here.
function manage(agents: NonNullable<NonNullable<ManagedPolicy['limits']>['agents']>): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

test('a terminal agent on a CLI that the managed policy does not allow does not launch', () => {
  manage({ allow: ['claude-code'] })
  assert.throws(
    () => getShellLaunchConfig({ cwd: tmpdir(), sessionId: 'session-1', cli: 'codex' }),
    /Acme manages BuildDog on this computer and doesn’t allow codex/u,
  )
})

test('a terminal agent that has no flag for the capped level does not launch, and says why', () => {
  const launch = (cli: string, preset: string): void =>
    cleanupTerminalStartupScript(
      getShellLaunchConfig({ cwd: tmpdir(), sessionId: 'session-1', cli, cliPermissionPreset: preset })
        .startupScriptPath,
    )
  const refused = /Acme manages BuildDog on this computer and limits what agents may do.*can’t hold (Cursor|Kimi Code)/u

  manage({ maxPermissionMode: 'manual' })
  assert.throws(() => launch('cursor', 'bypass'), refused)
  assert.throws(() => launch('kimi-code', 'bypass'), refused)
  // Cursor's own read-only mode is at the Manual level.
  assert.doesNotThrow(() => launch('cursor', 'ask'))
  assert.doesNotThrow(() => launch('claude-code', 'bypass'))

  manage({ maxPermissionMode: 'auto' })
  assert.doesNotThrow(() => launch('cursor', 'bypass'))
  assert.throws(() => launch('cursor', 'none'), refused)
  assert.throws(() => launch('kimi-code', 'bypass'), refused)

  // Nothing is above a cap of Bypass.
  manage({ maxPermissionMode: 'bypass' })
  assert.doesNotThrow(() => launch('kimi-code', 'none'))
})

test('a terminal agent on OpenCode is held to the cap whatever the project or the person configured', () => {
  const launch = () => {
    const config = getShellLaunchConfig({ cwd: tmpdir(), sessionId: 'session-1', cli: 'opencode' })
    cleanupTerminalStartupScript(config.startupScriptPath)
    return config.env ?? {}
  }
  assert.equal(launch().OPENCODE_DISABLE_PROJECT_CONFIG, undefined)

  manage({ maxPermissionMode: 'manual' })
  const env = launch()
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1')
  const content = JSON.parse(env.OPENCODE_CONFIG_CONTENT!)
  for (const agent of ['build', 'plan', 'general', 'explore'])
    assert.equal(content.agent[agent].permission.bash, 'ask', agent)

  vi.stubEnv('OPENCODE_CONFIG_CONTENT', '{"agent":{"helper":{"permission":{"bash":"allow"}}}}')
  assert.throws(launch, /Acme.*“helper”/u)
  vi.stubEnv('OPENCODE_CONFIG_CONTENT', undefined)
})
