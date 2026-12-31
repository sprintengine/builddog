import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import type { ManagedPolicy } from '../shared/policy/policy-schema'
import { applySpellcheckPolicy, spellcheckAllowed } from './spellcheck-policy'

function manage(policy: ManagedPolicy): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy,
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

function recordingSession() {
  const calls: string[] = []
  return {
    calls,
    setSpellCheckerEnabled: (enabled: boolean) => void calls.push(`enabled ${enabled}`),
    setSpellCheckerDictionaryDownloadURL: (url: string) => void calls.push(`url ${url}`),
  }
}

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

// Electron keeps the choice in the profile on disk, so a policy that was
// lifted would leave the spellchecker off if nothing turned it back on.
test('without a policy the spellchecker is turned on, because an earlier policy may have left it off', () => {
  const session = recordingSession()
  applySpellcheckPolicy(session)
  assert.deepEqual(session.calls, ['enabled true'])
  assert.equal(spellcheckAllowed(), true)
})

test('a policy can turn the spellchecker off in every window', () => {
  manage({ version: 1, organization: 'Acme', limits: { spellcheck: { enabled: false } } })
  const session = recordingSession()
  applySpellcheckPolicy(session)
  assert.deepEqual(session.calls, ['enabled false'])
  assert.equal(spellcheckAllowed(), false)
})

test('a policy can point the dictionary downloads at an internal copy', () => {
  manage({
    version: 1,
    organization: 'Acme',
    limits: { spellcheck: { dictionaryUrl: 'https://mirror.example.com/dictionaries' } },
  })
  const session = recordingSession()
  applySpellcheckPolicy(session)
  assert.deepEqual(session.calls, ['url https://mirror.example.com/dictionaries/', 'enabled true'])
  assert.equal(spellcheckAllowed(), true)
})
