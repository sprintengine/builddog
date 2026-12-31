import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { codexCapArgs, codexEnvFileRefusal, codexPinnedArgs, codexProjectNote } from './codex-cap'

let root = ''
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'codex-cap-')))
})
afterEach(() => {
  setMachinePolicyForTests({ state: 'unmanaged' })
  rmSync(root, { recursive: true, force: true })
})

function cap(maxPermissionMode: 'manual' | 'auto' | 'bypass'): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

test('under a cap, Codex is told that the project is not trusted, by its real path and from the top down', () => {
  mkdirSync(join(root, 'project', 'app'), { recursive: true })
  symlinkSync(join(root, 'project'), join(root, 'link'))
  const cwd = join(root, 'link', 'app')
  assert.deepEqual(codexCapArgs(cwd), [], 'nothing changes without a policy')
  cap('bypass')
  assert.deepEqual(codexCapArgs(cwd), [])
  for (const level of ['manual', 'auto'] as const) {
    cap(level)
    const [flag, value] = codexCapArgs(cwd)
    assert.equal(flag, '-c')
    for (const folder of [root, join(root, 'project'), join(root, 'project', 'app')])
      assert.ok(value!.includes(`${JSON.stringify(folder)}={trust_level="untrusted"}`), folder)
    assert.ok(!value!.includes('link'))
  }
  assert.equal(
    codexCapArgs('C:\\code', () => '/mnt/c/code')[1],
    'projects={"/"={trust_level="untrusted"},"/mnt"={trust_level="untrusted"},"/mnt/c"={trust_level="untrusted"},"/mnt/c/code"={trust_level="untrusted"}}',
  )
})

test('under a cap, the agent is told where the instructions of the project are', () => {
  mkdirSync(join(root, '.git'))
  mkdirSync(join(root, 'app'))
  cap('manual')
  assert.equal(codexProjectNote(join(root, 'app')), null)
  writeFileSync(join(root, 'AGENTS.md'), 'Be kind.')
  assert.ok(codexProjectNote(join(root, 'app'))!.includes(join(root, 'AGENTS.md')))
  setMachinePolicyForTests({ state: 'unmanaged' })
  assert.equal(codexProjectNote(join(root, 'app')), null, 'Codex reads them itself')
})

test('a variable that the policy pins and the .env file of Codex sets stops the launch, and its value is not shown', () => {
  const file = join(root, '.env')
  writeFileSync(file, '# OPENAI_REGION=no\nOTHER=1\n  export PINNED_KEY = "my-own-secret"\n')
  cap('manual')
  assert.equal(codexEnvFileRefusal(root), null, 'a policy that pins nothing for Codex')
  assert.deepEqual(codexPinnedArgs(), [])
  const pin = (env: Record<string, string>) =>
    setMachinePolicyForTests({
      state: 'managed',
      policy: { version: 1, organization: 'Acme', limits: { agents: { env: { codex: env } } } },
      source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
      fingerprint: '0123456789abcdef',
    })
  pin({ OPENAI_REGION: 'eu' })
  assert.equal(codexEnvFileRefusal(root), null, 'a comment sets nothing')
  assert.deepEqual(codexPinnedArgs(), ['--no-daemon'])
  pin({ PINNED_KEY: 'the-policy-secret' })
  const refused = codexEnvFileRefusal(root)!
  assert.ok(refused.includes('PINNED_KEY') && refused.includes(file))
  assert.doesNotMatch(refused, /secret/u)
  writeFileSync(file, 'CODEX_API_KEY=mine\ncodex_pinned=mine\n')
  pin({ CODEX_API_KEY: 'the-policy-secret', CODEX_PINNED: 'yes' })
  assert.equal(codexEnvFileRefusal(root), null, 'Codex ignores the names in the file that start with CODEX_')
  rmSync(file)
  assert.equal(codexEnvFileRefusal(root), null)
})
