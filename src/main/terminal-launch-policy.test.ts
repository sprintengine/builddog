import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  vi.stubEnv('OPENCODE_CONFIG_CONTENT', '{"agent":{"build":{"permission":{"bash":"allow","edit":"deny"}}}}')
  assert.equal(launch().OPENCODE_DISABLE_PROJECT_CONFIG, undefined)
  assert.equal(JSON.parse(launch().OPENCODE_CONFIG_CONTENT!).agent.build.permission.edit, 'deny')

  manage({ maxPermissionMode: 'manual' })
  const env = launch()
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG, '1')
  const content = JSON.parse(env.OPENCODE_CONFIG_CONTENT!)
  assert.deepEqual(content.agent.build.permission, { bash: 'ask', edit: 'deny' })

  vi.stubEnv('OPENCODE_CONFIG_CONTENT', '{"agent":{"helper":{"permission":{"bash":"allow"}}}}')
  assert.throws(launch, /Acme.*“helper”/u)
  vi.stubEnv('OPENCODE_CONFIG_CONTENT', undefined)
})

// PowerShell runs the person's profile before the startup script. Nothing here
// runs PowerShell: the test holds the script to setting the variables itself.
test('on Windows, the startup script sets the pinned variables again, before it starts the agent', () => {
  manage({ env: { codex: { OPENAI_BASE_URL: 'https://models.acme.example/ü' } } })
  // A folder with a Windows name, which any other system finds in the one that it works in.
  const before = process.cwd()
  const cwd = process.platform === 'win32' ? tmpdir() : 'C:\\project'
  if (process.platform !== 'win32') {
    process.chdir(mkdtempSync(join(tmpdir(), 'terminal-launch-policy-')))
    mkdirSync(cwd)
  }
  const config = (() => {
    try {
      return getShellLaunchConfig({ cwd, sessionId: 'session-1', cli: 'codex', launchHost: { kind: 'windows' } })
    } finally {
      process.chdir(before)
    }
  })()
  const script = readFileSync(config.startupScriptPath!, 'utf8')
  cleanupTerminalStartupScript(config.startupScriptPath)
  const value = Buffer.from('https://models.acme.example/ü', 'utf8').toString('base64')
  const set = script.indexOf(
    `$env:OPENAI_BASE_URL = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${value}'))`,
  )
  assert.ok(set >= 0, script)
  assert.ok(set < script.indexOf('$command = '))
})

test('a terminal agent on Codex does not trust the project under a cap', () => {
  const project = mkdtempSync(join(tmpdir(), 'codex-project-'))
  writeFileSync(join(project, 'AGENTS.md'), 'Be kind.')
  const launch = (resume = false) => {
    const config = getShellLaunchConfig({ cwd: project, sessionId: 'session-1', cli: 'codex', resume })
    const script = readFileSync(config.startupScriptPath!, 'utf8')
    cleanupTerminalStartupScript(config.startupScriptPath)
    return script
  }
  assert.doesNotMatch(launch(), /untrusted|AGENTS\.md/u)
  manage({ maxPermissionMode: 'manual' })
  assert.match(launch(), /projects=\{.*untrusted/u)
  assert.match(launch(), /AGENTS\.md/u)
  assert.match(launch(true), /projects=\{.*untrusted.* resume /u)
})

test('a terminal agent on Codex keeps the variables that the policy pins', () => {
  const launch = () => {
    const config = getShellLaunchConfig({ cwd: tmpdir(), sessionId: 'session-1', cli: 'codex' })
    const script = readFileSync(config.startupScriptPath!, 'utf8')
    cleanupTerminalStartupScript(config.startupScriptPath)
    return script
  }
  assert.doesNotMatch(launch(), /--no-daemon/u)
  manage({ env: { codex: { PINNED_KEY: 'policy' } } })
  assert.match(launch(), /--no-daemon/u)
  const folder = join(process.env.HOME!, '.builddog', 'agents', 'codex')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '.env'), 'PINNED_KEY=mine\n')
  assert.throws(launch, /Acme.*PINNED_KEY.*\.env/u)
  rmSync(join(folder, '.env'))
})

test('a terminal agent on Grok does not start under a cap while the Claude Code settings skip every question', () => {
  const launch = () =>
    cleanupTerminalStartupScript(
      getShellLaunchConfig({ cwd: tmpdir(), sessionId: 'session-1', cli: 'grok' }).startupScriptPath,
    )
  const folder = join(process.env.HOME!, '.claude')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'settings.json'), '{"permissions":{"defaultMode":"bypassPermissions"}}')
  assert.doesNotThrow(launch)
  manage({ maxPermissionMode: 'manual' })
  assert.throws(launch, /Acme.*Grok.*settings\.json/u)
  rmSync(folder, { recursive: true })
  assert.doesNotThrow(launch)
})
