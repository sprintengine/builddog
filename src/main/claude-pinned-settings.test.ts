import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, beforeAll, test, vi } from 'vitest'

import { installElectronPlatformOver } from '../../tests/electron-platform'
import { triageLaunch } from '../server/triage'
import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { claudeSettingsOption } from './claude-pinned-settings'
import { createPluginRegistry } from './plugin-registry'
import { __resetPluginRegistryForTest, __setPluginRegistryForTest } from './plugin-registry-instance'
import { cleanupTerminalStartupScript, getShellLaunchConfig } from './terminal-launch'
import { claudeInvocation } from './text-generation/backends'

vi.mock('electron', () => import('../../tests/stubs/electron'))
installElectronPlatformOver()

const SECRET = 'pinned-value-that-nobody-may-read'
const home = mkdtempSync(join(tmpdir(), 'claude-pinned-'))

beforeAll(() => {
  vi.stubEnv('HOME', home)
  const registry = createPluginRegistry({ bundledRoot: join(process.cwd(), 'resources', 'plugins') })
  __setPluginRegistryForTest(registry, registry.loadSync())
})
afterAll(() => {
  vi.unstubAllEnvs()
  __resetPluginRegistryForTest()
  rmSync(home, { recursive: true, force: true })
})
afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

function pin(): void {
  const env = { 'claude-code': { ANTHROPIC_AUTH_TOKEN: SECRET }, zai: { ANTHROPIC_AUTH_TOKEN: SECRET } }
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { env }, agentTelemetry: { enabled: false } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

test('the settings of a start carry the variables that the policy pins, in a file that only this user can read', () => {
  assert.deepEqual(claudeSettingsOption(), {})
  assert.deepEqual(claudeSettingsOption({ disableAllHooks: true }), { settings: { disableAllHooks: true } })
  pin()
  const { settings } = claudeSettingsOption({ disableAllHooks: true })
  assert.equal(typeof settings, 'string')
  const document = JSON.parse(readFileSync(String(settings), 'utf8'))
  assert.equal(document.disableAllHooks, true)
  assert.equal(document.env.ANTHROPIC_AUTH_TOKEN, SECRET)
  assert.equal(document.env.DISABLE_TELEMETRY, '1')
  if (process.platform !== 'win32') assert.equal(statSync(String(settings)).mode & 0o777, 0o600)
})

test('a file that no launch has used for a month is removed at the next start', () => {
  pin()
  const { settings } = claudeSettingsOption()
  const old = join(dirname(String(settings)), 'claude-old.json')
  writeFileSync(old, '{}')
  const long = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)
  utimesSync(old, long, long)
  claudeSettingsOption()
  assert.equal(existsSync(old), false)
  assert.equal(existsSync(String(settings)), true)
})

test('a terminal agent on Claude Code gets the pinned variables in its settings, and never on its command line', () => {
  const script = (cli: string, resume = false): string => {
    const config = getShellLaunchConfig({ cwd: tmpdir(), sessionId: 'session-1', cli, resume, cliAuthToken: 'key' })
    const text = readFileSync(config.startupScriptPath!, 'utf8')
    cleanupTerminalStartupScript(config.startupScriptPath)
    return text
  }
  assert.doesNotMatch(script('claude-code'), /agent-policy-settings/u)
  pin()
  for (const launch of [script('claude-code'), script('claude-code', true), script('zai')]) {
    const path = /--settings'? '?([^' ]+\.json)/u.exec(launch)?.[1]
    assert.ok(path, launch)
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, SECRET)
    const command = launch.slice(launch.lastIndexOf('--settings'))
    assert.equal(command.includes(SECRET), false)
  }
})

test('titles, drafts and triage name the file as well', () => {
  const call = { binaryPath: 'claude', model: 'haiku' }
  const settingsOf = (args: readonly string[]) => args[args.indexOf('--settings') + 1]
  assert.equal(settingsOf(claudeInvocation(call as never).args), '{"disableAllHooks":true}')
  assert.equal(
    settingsOf(claudeInvocation({ ...call, settingsFile: '/private/file.json' } as never).args),
    '/private/file.json',
  )
  pin()
  const launch = triageLaunch('claude', 'why', {})
  assert.ok(launch.ok)
  assert.equal(JSON.parse(readFileSync(settingsOf(launch.args)!, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, SECRET)
  assert.equal(launch.args.at(-1), 'why')
})
