import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { getShellLaunchConfig } from './terminal-launch'

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

// Every terminal launcher (a window's, the phone's, a schedule's and an
// agent tool's) builds its launch here, so the policy holds here.
test('a terminal agent on a CLI that the managed policy does not allow does not launch', () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['claude-code'] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  assert.throws(
    () => getShellLaunchConfig({ cwd: tmpdir(), sessionId: 'session-1', cli: 'codex' }),
    /Acme manages BuildDog on this computer and doesn’t allow codex/u,
  )
})
