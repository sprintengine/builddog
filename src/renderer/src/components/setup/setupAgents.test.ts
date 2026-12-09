import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { CliInstallMethodInfo, CliInstallResult } from '../../../../shared/electron-api'
import type { PluginCatalogEntry } from '../../../../shared/workspace'
import { createAgentInstalls, shortVersion, shownDefaultAgent, splitAgentRows } from './setupAgents'

function entry(id: string): PluginCatalogEntry {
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

const installedHere = (id: string) => ({
  cli: id,
  installed: true,
  resolvedPath: `/usr/local/bin/${id}`,
  version: '1.0.0',
})

test('the common agents come first in their own order, and the rest wait, without the plain terminal', () => {
  const entries = ['zai', 'codex', 'generic-shell', 'muse', 'claude-code', 'cursor'].map(entry)
  const { first, rest } = splitAgentRows(entries, {})
  assert.deepEqual(
    first.map((row) => row.id),
    ['claude-code', 'codex', 'cursor'],
  )
  assert.deepEqual(
    rest.map((row) => row.id),
    ['zai', 'muse'],
  )
})

test('an agent that is already on this computer is shown first even when it is not a common one', () => {
  const entries = ['claude-code', 'muse', 'zai'].map(entry)
  const { first, rest } = splitAgentRows(entries, { muse: installedHere('muse') })
  assert.deepEqual(
    first.map((row) => row.id),
    ['claude-code', 'muse'],
  )
  assert.deepEqual(
    rest.map((row) => row.id),
    ['zai'],
  )
})

test('the default is the pick, else the stored default, else the first installed agent', () => {
  assert.equal(shownDefaultAgent('codex', 'claude-code', ['claude-code', 'codex']), 'codex')
  assert.equal(shownDefaultAgent(null, 'codex', ['claude-code', 'codex']), 'codex')
  // The app's own default is Claude Code; when it is not installed, the first installed one is shown.
  assert.equal(shownDefaultAgent(null, 'claude-code', ['codex', 'cursor']), 'codex')
  assert.equal(shownDefaultAgent('cursor', 'claude-code', ['codex']), 'codex')
  assert.equal(shownDefaultAgent(null, 'claude-code', []), null)
})

function method(id: string, extra: Partial<CliInstallMethodInfo> = {}): CliInstallMethodInfo {
  return {
    id,
    label: id,
    available: true,
    unavailableReason: null,
    recommended: false,
    commandPreview: `install ${id}`,
    platform: 'darwin',
    ...extra,
  }
}

function result(extra: Partial<CliInstallResult>): CliInstallResult {
  return {
    ok: true,
    cli: 'codex',
    installed: true,
    version: '0.61.0',
    resolvedPath: '/Users/dev/.local/bin/codex',
    log: '',
    error: null,
    ...extra,
  }
}

test('an install runs the recommended method that can run, keeps what it found and says it is installed', async () => {
  const ran: string[] = []
  const kept: Array<{ cli: string; command: string }> = []
  const installs = createAgentInstalls({
    methods: async () => [method('brew', { recommended: true, available: false }), method('npm'), method('curl')],
    install: async (cli, methodId) => {
      ran.push(methodId)
      return result({ cli })
    },
    command: () => '',
    installed: (cli, _result, command) => kept.push({ cli, command }),
  })
  let changes = 0
  installs.subscribe(() => (changes += 1))
  const running = installs.install('codex', 'Codex')
  assert.deepEqual(installs.get('codex'), { status: 'installing' })
  // A second press while it runs starts nothing.
  await installs.install('codex', 'Codex')
  await running
  assert.deepEqual(ran, ['npm'])
  assert.deepEqual(kept, [{ cli: 'codex', command: '' }])
  assert.deepEqual(installs.get('codex'), { status: 'installed', version: '0.61.0' })
  assert.equal(changes, 2)
})

test('an install that cannot run, or that fails, says why in words', async () => {
  const none = createAgentInstalls({
    methods: async () => [],
    install: async () => assert.fail('nothing should run'),
    command: () => '',
    installed: () => assert.fail('nothing was installed'),
  })
  await none.install('muse', 'Muse')
  assert.equal(none.get('muse')?.status, 'failed')

  const failing = createAgentInstalls({
    methods: async () => [method('npm', { recommended: true })],
    install: async () => result({ ok: false, installed: false, error: 'npm exited with code 1' }),
    command: () => '',
    installed: () => assert.fail('nothing was installed'),
  })
  await failing.install('codex', 'Codex')
  const failed = failing.get('codex')
  assert.equal(failed?.status, 'failed')
  assert.match(
    failed.status === 'failed' ? failed.message : '',
    /Codex could not be installed: npm exited with code 1/u,
  )

  const throwing = createAgentInstalls({
    methods: async () => {
      throw new Error('the server is not answering')
    },
    install: async () => assert.fail('nothing should run'),
    command: () => '',
    installed: () => assert.fail('nothing was installed'),
  })
  await throwing.install('codex', 'Codex')
  assert.equal(throwing.get('codex')?.status, 'failed')
  // A failed one can be tried again.
  await failing.install('codex', 'Codex')
  assert.equal(failing.get('codex')?.status, 'failed')
})

test('an agent that rides another agent is not brought forward by being installed', () => {
  const entries = [entry('claude-code'), { ...entry('zai'), hostedVia: 'claude-code' as const }]
  const { first, rest } = splitAgentRows(entries, {
    'claude-code': installedHere('claude-code'),
    zai: installedHere('zai'),
  })
  assert.deepEqual(
    first.map((row) => row.id),
    ['claude-code'],
  )
  assert.deepEqual(
    rest.map((row) => row.id),
    ['zai'],
  )
})

test('the version is the number in what the CLI prints', () => {
  assert.equal(shortVersion('2.1.336 (Claude Code)'), '2.1.336')
  assert.equal(shortVersion('codex-cli 0.161.0'), '0.161.0')
  assert.equal(shortVersion('grok 1.0.41 (4220f3b224a6) [stable]'), '1.0.41')
  assert.equal(shortVersion('2026.12.04-3564be9'), '2026.12.04-3564be9')
  assert.equal(shortVersion(' nightly '), 'nightly')
})
