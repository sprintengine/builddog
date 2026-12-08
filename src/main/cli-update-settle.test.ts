import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { CliInstallResult } from '../shared/electron-api'
import { settleUpdate } from './cli-runtime-install'

const ran = (version: string | null, over: Partial<CliInstallResult> = {}): CliInstallResult => ({
  ok: true,
  cli: 'codex',
  installed: true,
  version,
  resolvedPath: '/Users/dev/.local/bin/codex',
  log: '$ codex update\n',
  error: null,
  ...over,
})

test('a version that moved is an update', () => {
  const settled = settleUpdate('Codex', { version: 'codex-cli 0.145.0' }, '0.161.0', ran('codex-cli 0.161.0'))
  assert.equal(settled.ok, true)
  assert.equal(settled.outcome, 'updated')
  assert.equal(settled.previousVersion, 'codex-cli 0.145.0')
})

test('a run that left the version behind the newest is "still out of date", not a success', () => {
  const settled = settleUpdate('Codex', { version: 'codex-cli 0.145.0' }, '0.161.0', ran('codex-cli 0.145.0'))
  assert.equal(settled.ok, false)
  assert.equal(settled.outcome, 'unchanged')
  assert.match(settled.error ?? '', /still at codex-cli 0\.145\.0 after the update, and 0\.161\.0 is out/)
})

test('without a registry answer, an unmoved version may already be the newest', () => {
  const settled = settleUpdate('Codex', { version: '0.161.0' }, null, ran('0.161.0'))
  assert.equal(settled.outcome, 'unchanged')
  assert.match(settled.error ?? '', /may already be the newest/)
})

test('a failed run and a manual one keep their own outcome', () => {
  const failed = settleUpdate(
    'Codex',
    { version: '0.145.0' },
    '0.161.0',
    ran('0.145.0', { ok: false, error: 'boom', exitCode: 1 }),
  )
  assert.equal(failed.outcome, 'failed')
  // The code the command exited with reaches the window beside the words.
  assert.equal(failed.exitCode, 1)
  const manual = settleUpdate(
    'Codex',
    { version: '0.145.0' },
    '0.161.0',
    ran('0.145.0', { ok: false, outcome: 'manual', manualCommand: 'mise upgrade', error: 'mise' }),
  )
  assert.equal(manual.outcome, 'manual')
  assert.equal(manual.manualCommand, 'mise upgrade')
})
