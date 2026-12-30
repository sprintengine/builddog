import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { runsAsInstalledBuild } from './installed-build'
import { parseServerArgs } from './main'
import { nodePolicySourceDeps } from './policy/policy-source'
import { startStudioServer, StudioServerStartError } from './studio-server'

// A person with the installed app can run its server from a shell and set any
// variable. None of its commands may then read a policy of their choosing in
// place of the machine's.

let scratch: string
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'installed-build-'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(scratch, { recursive: true, force: true })
})

const installed = () => vi.stubGlobal('__STUDIO_SERVER_SELF_CONTAINED__', true)

test('a server from a checkout is not an installed one, and the self-contained server is', () => {
  // This file is in a checkout, as an installed app's folders look to be.
  assert.equal(runsAsInstalledBuild(), false)
  installed()
  assert.equal(runsAsInstalledBuild(), true)
})

test('the self-contained server ignores a policy file that a variable names, whatever its caller says', () => {
  const env = { BUILDDOG_POLICY_FILE: '/Users/dev/policy.json' }
  assert.equal(nodePolicySourceDeps({ packaged: false, env }).developmentFile, '/Users/dev/policy.json')
  installed()
  assert.equal(nodePolicySourceDeps({ packaged: false, env }).developmentFile, null)
})

test('serve from a checkout reads the policy file that a variable names', async () => {
  const file = join(scratch, 'policy.json')
  writeFileSync(file, '{ "version": 1 }')
  vi.stubEnv('BUILDDOG_POLICY_FILE', file)
  const command = parseServerArgs(['serve', '--data-dir', join(scratch, 'data')], {})
  assert.ok(command.kind === 'serve')
  await assert.rejects(
    startStudioServer(command.options),
    (error: unknown) => error instanceof StudioServerStartError && error.message.includes(file),
  )
})
