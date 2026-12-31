import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { grokCapRefusal } from './grok-cap'

let home = ''
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'grok-cap-'))
})
afterEach(() => {
  setMachinePolicyForTests({ state: 'unmanaged' })
  rmSync(home, { recursive: true, force: true })
})

function put(path: string, text: string): void {
  mkdirSync(dirname(join(home, path)), { recursive: true })
  writeFileSync(join(home, path), text)
}
const refusal = () => grokCapRefusal({ home, env: {}, platform: process.platform })

test('under a cap, Grok does not start while the Claude Code settings that it reads skip every question', () => {
  put('.claude/settings.json', '{"permissions":{"defaultMode":"bypassPermissions"}}')
  assert.equal(refusal(), null, 'nothing changes without a policy')
  const cap = (maxPermissionMode: 'auto' | 'bypass') =>
    setMachinePolicyForTests({
      state: 'managed',
      policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode } } },
      source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
      fingerprint: '0123456789abcdef',
    })
  cap('bypass')
  assert.equal(refusal(), null)
  cap('auto')
  assert.match(refusal()!, /Acme.*settings\.json.*claude_compat.*config\.toml/u)
  put('.claude/settings.json', '{"defaultMode":"bypassPermissions"}')
  assert.match(refusal()!, /settings\.json/u)
  put('.claude/settings.json', '{"permissions":{"defaultMode":"plan"},"defaultMode":"bypassPermissions"}')
  assert.equal(refusal(), null, 'the nested mode is the one that counts')
  put('.claude/settings.local.json', '{"permissions":{"defaultMode":"bypassPermissions"}}')
  assert.match(refusal()!, /settings\.local\.json/u)
  put('.builddog/agents/grok/config.toml', '[ui]\nimported = true\n')
  assert.match(refusal()!, /settings\.local\.json/u)
  put('.builddog/agents/grok/config.toml', '[ui]\ntheme = "x"\n\n[claude_compat]\nimported = true\n')
  assert.equal(refusal(), null, 'Grok then leaves those settings out')
})
