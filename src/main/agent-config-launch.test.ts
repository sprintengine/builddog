import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, test, vi } from 'vitest'

import { createPluginRegistry } from './plugin-registry'
import { __resetPluginRegistryForTest, __setPluginRegistryForTest } from './plugin-registry-instance'
import { cleanupTerminalStartupScript, getShellLaunchConfig } from './terminal-launch'
import { installElectronPlatformOver } from '../../tests/electron-platform'

vi.mock('electron', () => import('../../tests/stubs/electron'))
installElectronPlatformOver()

// An agent that a terminal launches on this machine uses its runtime's folder
// in BuildDog's own setup, set through the runtime's variable, even when the
// person exported the same variable for their own agents. The home is a
// scratch folder, so nothing is made in the real one.

let temp = ''
const saved: Record<string, string | undefined> = {}

beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), 'se-agent-config-launch-'))
  __resetPluginRegistryForTest()
  const registry = createPluginRegistry({ bundledRoot: join(process.cwd(), 'resources', 'plugins') })
  __setPluginRegistryForTest(registry, registry.loadSync())
})
afterAll(() => {
  __resetPluginRegistryForTest()
})
beforeEach(() => {
  for (const key of ['HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME']) saved[key] = process.env[key]
  process.env.HOME = join(temp, 'home')
  mkdirSync(process.env.HOME, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = '/Users/dev/claude-work'
})
afterEach(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

test.skipIf(process.platform === 'win32')(
  'a terminal launch points the agent at its folder in BuildDog’s setup, over the person’s own value',
  () => {
    const cwd = join(temp, 'workspace')
    mkdirSync(cwd, { recursive: true })
    const config = getShellLaunchConfig(cwd, 'sid-claude', false, 'claude-code', undefined, {})
    try {
      const folder = join(temp, 'home', '.builddog', 'agents', 'claude')
      assert.equal(config.env?.CLAUDE_CONFIG_DIR, folder)
      assert.ok(existsSync(folder), 'the folder is made before the agent starts')
      // Exported again after the login profile, so a value set in the person's shell profile loses too.
      const script = readFileSync(config.startupScriptPath!, 'utf8')
      assert.ok(script.includes(`export CLAUDE_CONFIG_DIR='${folder}'`), script)
    } finally {
      cleanupTerminalStartupScript(config.startupScriptPath)
    }
  },
)

test.skipIf(process.platform === 'win32')('a plain launch of another runtime sets only its own variable', () => {
  const cwd = join(temp, 'workspace-codex')
  mkdirSync(cwd, { recursive: true })
  const config = getShellLaunchConfig(cwd, 'sid-codex', false, 'codex', undefined, {})
  try {
    assert.equal(config.env?.CODEX_HOME, join(temp, 'home', '.builddog', 'agents', 'codex'))
    assert.equal(
      config.env?.CLAUDE_CONFIG_DIR,
      '/Users/dev/claude-work',
      'the person’s Claude folder is not Codex’s to move',
    )
  } finally {
    cleanupTerminalStartupScript(config.startupScriptPath)
  }
})
