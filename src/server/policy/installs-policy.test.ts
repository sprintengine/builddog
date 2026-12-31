import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'vitest'

import { createCliToolOfferTool } from '../../main/automation/cli-tool-offer'
import { installCli, updateCli } from '../../main/cli-runtime-install'
import { readCliVersionAdvisories, setCliVersionChecksEnabled } from '../../main/cli-version-advisory-service'
import { installForgeCli } from '../../main/forge-cli-install'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { setMachinePolicyForTests } from './machine-policy'
import { installsRefusal } from './installs-policy'

// `limits.installs.enabled: false` at each place on the server that would run
// an installer. Colima's is in container-machines.test.ts, and the public
// registry's agents are in custom-agent-service.test.ts.

const WORDS = 'Acme doesn’t let BuildDog install or update programs on this machine.'

function under(limits: ManagedPolicy['limits']): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: 'test',
  })
}

beforeEach(() => under({ installs: { enabled: false } }))
afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

test('programs may be installed unless the policy says otherwise', () => {
  assert.equal(installsRefusal(), WORDS)
  under({ installs: { enabled: true } })
  assert.equal(installsRefusal(), null)
  under({})
  assert.equal(installsRefusal(), null)
  setMachinePolicyForTests({ state: 'unmanaged' })
  assert.equal(installsRefusal(), null)
})

test('no agent CLI is installed or updated, and nothing runs to find that out', async () => {
  let printed = ''
  const installed = await installCli({ cli: 'codex', methodId: 'npm' }, undefined, (chunk) => (printed += chunk))
  assert.deepEqual([installed.ok, installed.error], [false, WORDS])
  const updated = await updateCli('codex', undefined, undefined, {
    latestVersion: () => Promise.reject(new Error('the registry was asked')),
  })
  assert.deepEqual([updated.ok, updated.outcome, updated.error], [false, 'failed', WORDS])
  assert.equal(printed, '')
})

test('no newer version is looked for, whatever a client sends or forces', async () => {
  assert.equal(setCliVersionChecksEnabled(true), false)
  const read = await readCliVersionAdvisories({ force: true })
  assert.deepEqual(read.ok && read.advisories, {})
})

test('the tools of GitHub, GitLab and Gitea are not installed', async () => {
  const result = await installForgeCli('gh', {
    platform: 'darwin',
    arch: 'arm64',
    findBrew: () => Promise.reject(new Error('Homebrew was looked for')),
    run: () => Promise.reject(new Error('something ran')),
    toolDir: () => null,
    fetch: () => Promise.reject(new Error('the network was asked')),
  })
  assert.deepEqual(result, { ok: false, reason: 'failed', message: WORDS })
})

test('an agent that offers a tool is told why the person cannot install it', async () => {
  const answer = await createCliToolOfferTool().handler({ toolId: 'gh' }, {} as never)
  assert.equal(answer.isError, true)
  assert.match(JSON.stringify(answer), /Acme doesn’t let BuildDog install/u)
})
