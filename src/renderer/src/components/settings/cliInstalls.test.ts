import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { CliInstallMethodInfo, CliInstallResult } from '../../../../shared/electron-api'
import { createCliInstalls, installerName } from './cliInstalls'

function method(id: string, extra: Partial<CliInstallMethodInfo> = {}): CliInstallMethodInfo {
  return {
    id,
    label: id,
    available: true,
    needs: null,
    recommended: false,
    commandPreview: `install ${id}`,
    platform: 'darwin',
    ...extra,
  }
}

function result(extra: Partial<CliInstallResult> = {}): CliInstallResult {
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

const failed = (extra: Partial<CliInstallResult> = {}) =>
  result({ ok: false, installed: false, version: null, resolvedPath: null, ...extra })

type Deps = Parameters<typeof createCliInstalls>[0]

function harness(extra: Partial<Deps> = {}) {
  const ran: string[] = []
  const kept: string[] = []
  const installs = createCliInstalls({
    methods: async () => [method('official', { recommended: true }), method('npm')],
    install: async (_cli, methodId) => {
      ran.push(methodId)
      return result()
    },
    cancel: async () => undefined,
    detect: async (cli) => ({ ...result(), cli, binary: cli, hostId: 'local' }),
    follow: () => () => undefined,
    installed: (cli, hostId) => kept.push(`${cli}@${hostId}`),
    ...extra,
  })
  return { installs, ran, kept }
}

test('an install says its installer at once, keeps what it found, and ignores a second press', async () => {
  const { installs, ran, kept } = harness()
  const running = installs.install('codex')
  assert.equal(installs.get('codex')?.status, 'installing')
  await installs.install('codex')
  await running
  assert.deepEqual(ran, ['official'])
  assert.deepEqual(kept, ['codex@local'])
  const run = installs.get('codex')
  assert.equal(run?.status === 'installed' && run.version, '0.61.0')
})

test('a recommended installer that cannot run gives way to one that can, and the row says so', async () => {
  let said: string | null = null
  const { installs } = harness({
    methods: async () => [
      method('official', { recommended: true, available: false, needs: 'curl' }),
      method('npm', { label: 'npm (requires Node.js)' }),
    ],
    install: async () => {
      const run = installs.get('claude-code')
      if (run?.status === 'installing') said = run.insteadOf
      return result()
    },
  })
  await installs.install('claude-code')
  assert.equal(said, 'BuildDog is using npm, because the official installer needs curl, which isn’t on this computer.')
})

test('a failure keeps the reason, the output and the other installers', async () => {
  const { installs } = harness({ install: async () => failed({ problem: 'no_connection', log: 'curl: (6)' }) })
  await installs.install('codex')
  const run = installs.get('codex')
  assert.ok(run?.status === 'failed')
  assert.deepEqual(
    [run.why, run.log, run.installer?.id, run.others.map((other) => other.id)],
    ['no_connection', 'curl: (6)', 'official', ['npm']],
  )
})

test('the installer that was chosen is the one that runs, on its own machine only', async () => {
  const { installs, ran } = harness()
  installs.choose('codex', 'npm')
  await installs.install('codex')
  await installs.install('codex', { hostId: 'wsl:Ubuntu' })
  assert.deepEqual(ran, ['npm', 'official'])
})

test('no installer, none that can run, and a lost connection are each said', async () => {
  const none = harness({ methods: async () => [] }).installs
  await none.install('muse')
  const unable = harness({
    methods: async () => [method('official', { recommended: true, available: false, needs: 'curl' })],
  }).installs
  await unable.install('muse')
  const lost = harness({
    install: async () => {
      throw new Error('the server is not answering')
    },
  }).installs
  await lost.install('muse')
  const unread = harness({
    methods: async () => {
      throw new Error('The server is not answering.')
    },
  }).installs
  await unread.install('muse')
  const told = [none, unable, lost, unread].map((installs) => {
    const run = installs.get('muse')
    return run?.status === 'failed' ? [run.why, run.detail] : null
  })
  assert.deepEqual(told, [
    ['no_installer', null],
    ['missing_tool', 'The official installer needs curl, which isn’t on this computer.'],
    ['no_answer', null],
    ['could_not_look', 'BuildDog couldn’t look up the installers. The server is not answering.'],
  ])
})

test('an install that is stopped leaves the row as it was', async () => {
  let end = (_result: CliInstallResult) => {}
  const stopped: string[] = []
  const { installs } = harness({
    install: () => new Promise((resolve) => (end = resolve)),
    cancel: async (cli) => {
      stopped.push(cli)
      end(failed({ cancelled: true }))
    },
  })
  const running = installs.install('codex')
  await Promise.resolve()
  await Promise.resolve()
  await installs.cancel('codex')
  await running
  assert.deepEqual(stopped, ['codex'])
  assert.equal(installs.get('codex'), undefined)
})

test('a stop that did not get through offers itself again', async () => {
  let end = (_result: CliInstallResult) => {}
  const { installs } = harness({
    install: () => new Promise((resolve) => (end = resolve)),
    cancel: async () => {
      throw new Error('offline')
    },
  })
  const running = installs.install('codex')
  await Promise.resolve()
  await Promise.resolve()
  await installs.cancel('codex')
  const run = installs.get('codex')
  assert.equal(run?.status === 'installing' && run.stopping, false)
  end(result())
  await running
})

test('checking again finds what the person installed themselves', async () => {
  const { installs, kept } = harness({ install: async () => failed({ problem: 'no_permission' }) })
  await installs.install('codex')
  assert.deepEqual(await installs.check('codex'), { found: 'installed' })
  assert.equal(installs.get('codex')?.status, 'installed')
  assert.deepEqual(kept, ['codex@local'])
})

test('checking again keeps the failure of a program that is there and does not start', async () => {
  const { installs, kept } = harness({
    install: async () => failed({ problem: 'does_not_start' }),
    detect: async (cli) => ({ ...failed(), cli, binary: cli, hostId: 'local', doesNotStart: true }),
  })
  await installs.install('codex')
  assert.deepEqual(await installs.check('codex'), { found: 'does_not_start' })
  const run = installs.get('codex')
  assert.equal(run?.status === 'failed' && run.why, 'does_not_start')
  assert.deepEqual(kept, [])
})

test('an installer is named without the notes of its label', () => {
  assert.equal(
    installerName({ id: 'official', label: 'Official installer in WSL (recommended)' }),
    'the official installer',
  )
  assert.equal(installerName({ id: 'other', label: 'Nix (needs flakes)' }), 'Nix')
})
