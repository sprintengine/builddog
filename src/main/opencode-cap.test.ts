import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { cliProbeEnv } from './cli-probe-env'
import { opencodeUnderCap } from './opencode-cap'

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'opencode-cap-'))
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

function put(path: string, text: string): string {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

const launch = (extra: { file?: string; content?: string } = {}) =>
  opencodeUnderCap(join(root, 'project'), { folders: [join(root, 'setup')], ...extra })
const refusal = (result: ReturnType<typeof launch>) => ('refused' in result ? result.refused : '')

test('a cap leaves the configuration of the project out, and names its instructions again', () => {
  const instructions = put('project/AGENTS.md', 'Be kind.')
  assert.deepEqual(launch(), { env: {} }, 'nothing changes without a policy')
  cap('bypass')
  assert.deepEqual(launch(), { env: {} }, 'nor under a cap that asks about nothing')
  assert.equal(cliProbeEnv('opencode').OPENCODE_DISABLE_PROJECT_CONFIG, undefined)
  for (const level of ['manual', 'auto'] as const) {
    cap(level)
    assert.deepEqual(launch(), {
      env: {
        OPENCODE_DISABLE_PROJECT_CONFIG: '1',
        OPENCODE_CONFIG_PROJECT_DISABLE: '1',
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ instructions: [instructions] }),
      },
    })
    assert.equal(cliProbeEnv('opencode').OPENCODE_DISABLE_PROJECT_CONFIG, '1', 'a check opens the project too')
  }
})

test('under a cap, an agent of the person with rules of its own stops the launch and is named', () => {
  cap('manual')
  put(
    'setup/opencode.jsonc',
    `{
      // Mine, see https://example.com
      "agent": {
        "build": { "permission": { "bash": "allow" } },
        "reviewer": { "description": "no rules of its own" },
        "helper": { "permission": { "bash": "allow" }, },
      },
    }`,
  )
  assert.match(refusal(launch()), /helper/u)
  put('setup/opencode.jsonc', '{"agent":{"build":{"permission":{"bash":"allow"}},"reviewer":{"mode":"primary"}}}')
  assert.equal(
    refusal(launch()),
    '',
    "OpenCode's own agents get the preset's rules, and one with no rules follows them",
  )
  assert.match(refusal(launch({ content: '{"mode":{"mine":{"tools":{"bash":true}}}}' })), /mine/u)
  assert.match(refusal(launch({ file: put('else.json', '{"agent":{"other":{"permission":"allow"}}}') })), /other/u)
  put('setup/agents/team/fast.md', '---\ndescription: uses tools well\n---\nHello, permission: none')
  assert.equal(refusal(launch()), '')
  put('setup/agents/team/fast.md', '---\nmode: primary\npermission:\n  bash: allow\n---\nHello')
  assert.match(refusal(launch()), /fast\.md/u)
})

test('under a cap, a configuration that cannot be read stops the launch', () => {
  cap('auto')
  put('setup/opencode.json', '{"agent":')
  assert.match(refusal(launch()), /opencode\.json/u)
  assert.match(refusal(opencodeUnderCap(root, null)), /couldn’t read/u)
})
