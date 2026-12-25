// On Windows, CLI detection looks for each of this PC's own CLIs itself, with
// no shell, and asks about each WSL machine's CLIs in one request to that
// machine's helper.

import type { ExecutionHostId } from '../shared/execution-host'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, test } from 'vitest'

import type { AgentCli, CliDetectResult, CliRuntimeSettings } from '../shared/electron-api'
import type { PluginRegistryListEntry } from '../shared/plugin-manifest'
import { clearCliAvailabilityCache, detectAgentCliAvailability } from './cli-availability'
import { detectCli, detectCliBatch } from './cli-runtime-install'
import { createPluginRegistry } from './plugin-registry'
import { __resetPluginRegistryForTest, __setPluginRegistryForTest } from './plugin-registry-instance'

let temp = ''

beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), 'se-cli-batch-'))
  __resetPluginRegistryForTest()
  const registry = createPluginRegistry({
    bundledRoot: join(process.cwd(), 'resources', 'plugins'),
  })
  __setPluginRegistryForTest(registry, registry.loadSync())
})

afterAll(() => {
  __resetPluginRegistryForTest()
  rmSync(temp, { recursive: true, force: true })
})

beforeEach(() => clearCliAvailabilityCache())

test('detectCliBatch asks each WSL machine once, and looks for this PC’s own CLIs here', async () => {
  const here: Array<{ cli: AgentCli; platform?: NodeJS.Platform }> = []
  const asked: Array<{ hostId: ExecutionHostId; clis: AgentCli[] }> = []
  const results = await detectCliBatch(
    [
      { cli: 'claude-code', runtime: { hostId: 'wsl:Debian' } },
      { cli: 'codex', runtime: { hostId: 'wsl:Debian' } },
      { cli: 'opencode', runtime: { hostId: 'wsl:Ubuntu' } },
      { cli: 'cursor', runtime: {} },
    ],
    {
      platform: 'win32',
      env: {},
      detectHere: async (cli, _runtime, _env, platform) => {
        here.push({ cli, platform })
        return { ...found(cli, 'local'), installed: false }
      },
      detectOnHost: async (hostId, group) => {
        asked.push({ hostId, clis: group.map((request) => request.cli) })
        return group.map((request) => found(request.cli, hostId))
      },
    },
  )
  assert.deepEqual(here, [{ cli: 'cursor', platform: 'win32' }])
  assert.deepEqual(
    asked.sort((a, b) => a.hostId.localeCompare(b.hostId)),
    [
      { hostId: 'wsl:Debian', clis: ['claude-code', 'codex'] },
      { hostId: 'wsl:Ubuntu', clis: ['opencode'] },
    ],
    'each WSL machine is asked once, through its own helper',
  )
  assert.deepEqual(
    results.map((result) => [result.cli, result.hostId, result.installed]),
    [
      ['claude-code', 'wsl:Debian', true],
      ['codex', 'wsl:Debian', true],
      ['opencode', 'wsl:Ubuntu', true],
      ['cursor', 'local', false],
    ],
  )
})

test('force reaches each WSL machine’s helper, and a plain read does not ask for it', async () => {
  const forced: boolean[] = []
  const deps = {
    platform: 'win32' as NodeJS.Platform,
    env: {},
    detectOnHost: async (
      hostId: ExecutionHostId,
      group: ReadonlyArray<{ cli: AgentCli }>,
      options: { force: boolean },
    ) => {
      forced.push(options.force)
      return group.map((request) => found(request.cli, hostId))
    },
  }
  await detectCliBatch([{ cli: 'codex', runtime: { hostId: 'wsl:Ubuntu' } }], deps)
  await detectCliBatch([{ cli: 'codex', runtime: { hostId: 'wsl:Ubuntu' } }], { ...deps, force: true })
  assert.deepEqual(forced, [false, true])
})

test('a WSL machine whose helper could not answer reports every CLI there as unanswered', async () => {
  const results = await detectCliBatch(
    [
      { cli: 'claude-code', runtime: { hostId: 'wsl:Ubuntu' } },
      { cli: 'codex', runtime: { hostId: 'wsl:Ubuntu' } },
    ],
    {
      platform: 'win32',
      env: {},
      detectOnHost: async () => {
        throw new Error("Couldn't set up WSL: no network to download Node.js")
      },
    },
  )
  for (const result of results) {
    assert.equal(result.installed, false)
    assert.match(result.error ?? '', /no network to download Node\.js/u, 'an error, never "not installed"')
  }
})

test.skipIf(process.platform !== 'win32')(
  'on Windows a CLI is found by its launcher and asked for its version without a shell, Grok with its self-updater off',
  async () => {
    // The script its package manager's launcher runs, and that launcher.
    writeFileSync(join(temp, 'grok.js'), 'console.log("grok 1.0." + process.env.GROK_DISABLE_AUTOUPDATER)\n')
    writeFileSync(join(temp, 'grok.ps1'), 'exit 1\n')
    writeFileSync(join(temp, 'grok.cmd'), `@"${process.execPath}" "%~dp0\\grok.js" %*\r\n`)
    const env = { ...process.env, PATH: temp, GROK_DISABLE_AUTOUPDATER: '0' }
    const [grok, cursor] = await detectCliBatch([{ cli: 'grok' }, { cli: 'cursor' }], { env })
    assert.deepEqual(
      [grok.installed, grok.version, grok.resolvedPath?.toLowerCase()],
      [true, 'grok 1.0.1', join(temp, 'grok.cmd').toLowerCase()],
    )
    assert.deepEqual([cursor.installed, cursor.error], [false, null])
    assert.equal(env.GROK_DISABLE_AUTOUPDATER, '0')
  },
)

test.skipIf(process.platform === 'win32')(
  "Grok's `--version` on this machine runs with its self-updater off, whatever the caller's environment says",
  async () => {
    const grok = join(temp, 'grok')
    writeFileSync(grok, '#!/bin/sh\necho "grok 1.0.$GROK_DISABLE_AUTOUPDATER"\n')
    chmodSync(grok, 0o755)
    const env = { PATH: process.env.PATH, GROK_DISABLE_AUTOUPDATER: '0' }
    const result = await detectCli('grok', { command: grok }, env)
    assert.equal(result.version, 'grok 1.0.1')
    assert.equal(env.GROK_DISABLE_AUTOUPDATER, '0')
  },
)

// Antigravity's binary is `agy`, not its plugin id.
test.skipIf(process.platform === 'win32')(
  'Antigravity is found as `agy` on PATH with its version, and reads as missing when it is not there',
  async () => {
    writeFileSync(join(temp, 'agy'), '#!/bin/sh\necho "agy 1.4.0"\n')
    chmodSync(join(temp, 'agy'), 0o755)
    const found = await detectCli('antigravity', {}, { PATH: `${temp}:/usr/bin:/bin` })
    assert.deepEqual([found.installed, found.version, found.resolvedPath], [true, 'agy 1.4.0', join(temp, 'agy')])
    assert.equal((await detectCli('antigravity', {}, { PATH: '/usr/bin:/bin' })).installed, false)
  },
)

function entry(id: string): PluginRegistryListEntry {
  return {
    id,
    displayName: id,
    source: 'bundled',
    version: 1,
    binary: id,
    resumeSession: false,
    sessionIdFromCaller: false,
    agentStateCapable: true,
  }
}

function found(cli: AgentCli, hostId: ExecutionHostId): CliDetectResult {
  return {
    cli,
    binary: cli,
    installed: true,
    version: '1.0.0',
    resolvedPath: `/usr/bin/${cli}`,
    hostId,
    error: null,
  }
}

test('availability on Windows batches the cache misses and shares the batch with callers who arrive during it', async () => {
  const batches: Array<Array<{ cli: AgentCli; runtime?: Partial<CliRuntimeSettings> }>> = []
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const deps = {
    platform: 'win32' as const,
    listEntries: () => ['claude-code', 'codex', 'cursor'].map(entry),
    detect: async () => {
      throw new Error('the per-CLI probe must not run on Windows')
    },
    detectBatch: async (requests: Array<{ cli: AgentCli; runtime?: Partial<CliRuntimeSettings> }>) => {
      batches.push(requests)
      await gate
      return requests.map((request) => found(request.cli, request.runtime?.hostId ?? 'local'))
    },
  }
  const input = {
    cliRuntimes: { 'claude-code': { hostId: 'wsl:Ubuntu' as const }, codex: { hostId: 'wsl:Ubuntu' as const } },
  }
  const first = detectAgentCliAvailability(input, deps)
  const second = detectAgentCliAvailability(input, deps)
  await Promise.resolve()
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(batches.length, 2, 'one batch for the WSL CLIs and one for the native one, shared by both callers')
  assert.deepEqual(batches.map((batch) => batch.map((request) => request.cli).sort()).sort(), [
    ['claude-code', 'codex'],
    ['cursor'],
  ])
  assert.deepEqual(Object.keys(a).sort(), ['claude-code', 'codex', 'cursor'])
  assert.deepEqual(b, a)

  // Cached now: a third caller starts nothing.
  await detectAgentCliAvailability(input, deps)
  assert.equal(batches.length, 2)
})
