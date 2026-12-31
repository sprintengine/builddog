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

const PRESET = {
  '*': 'ask',
  read: { '*': 'allow', '*.env': 'ask' },
  glob: 'allow',
  edit: 'ask',
  bash: 'ask',
} as const
const preset = (edit = 'ask') => ({
  OPENCODE_PERMISSION: JSON.stringify({ ...PRESET, edit }),
  OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { ...PRESET, edit }, instructions: ['context.md'] }),
})
const launch = (extra: { file?: string; content?: string; permission?: string } = {}, edit = 'ask') =>
  opencodeUnderCap(join(root, 'project'), { folders: [join(root, 'setup')], ...extra }, preset(edit))
const refusal = (result: ReturnType<typeof launch>) => ('refused' in result ? result.refused : '')

test('a cap leaves the configuration of the project out, and names its instructions again', () => {
  const instructions = put('project/AGENTS.md', 'Be kind.')
  put('setup/opencode.json', '{"agent":{"plan":{"permission":{"edit":"deny"}}}}')
  assert.deepEqual(launch(), { env: preset() }, 'nothing changes without a policy')
  cap('bypass')
  assert.deepEqual(launch(), { env: preset() }, 'nor under a cap that asks about nothing')
  put('setup/opencode.json', '{}')
  assert.equal(cliProbeEnv('opencode').OPENCODE_DISABLE_PROJECT_CONFIG, undefined)
  for (const level of ['manual', 'auto'] as const) {
    cap(level)
    assert.deepEqual(launch(), {
      env: {
        OPENCODE_DISABLE_PROJECT_CONFIG: '1',
        OPENCODE_CONFIG_PROJECT_DISABLE: '1',
        OPENCODE_PERMISSION: preset().OPENCODE_PERMISSION,
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: PRESET, instructions: ['context.md', instructions] }),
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
  assert.equal(refusal(launch()), '', "OpenCode's own agents are held to the preset, and one with no rules follows it")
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
  assert.match(refusal(opencodeUnderCap(root, null, {})), /couldn’t read/u)
})

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null
const merge = (under: Json, over: Json): Json =>
  Object.entries(over).reduce<Json>(
    (all, [key, value]) => ({
      ...all,
      [key]: isObject(all[key]) && isObject(value) ? merge(all[key], value) : value,
    }),
    under,
  )

/**
 * What OpenCode decides, from the person's file and the launch: the layers
 * merged in its order, an agent's rules after the global ones, and the last
 * rule that matches. Checked against `opencode debug agent` on 1.18.32.
 */
function decides(person: Json, agent: string, tool: string, target: string, edit?: string): unknown {
  put('setup/opencode.json', JSON.stringify(person))
  const result = launch({}, edit)
  assert.ok('env' in result, refusal(result))
  const config = merge(merge(person, JSON.parse(result.env.OPENCODE_CONFIG_CONTENT!) as Json), {
    permission: JSON.parse(result.env.OPENCODE_PERMISSION!) as Json,
  })
  const settings = merge(
    ((config.agent as Json | undefined)?.[agent] ?? {}) as Json,
    ((config.mode as Json | undefined)?.[agent] ?? {}) as Json,
  )
  const matches = (pattern: string, value: string) =>
    new RegExp(`^${pattern.replaceAll('.', '\\.').replaceAll(/\*+/gu, '.*')}$`, 'u').test(value)
  return [config.permission, settings.permission ?? {}]
    .flatMap((rules) => Object.entries(rules as Json))
    .flatMap(([name, rule]) =>
      Object.entries(isObject(rule) ? rule : { '*': rule }).map(([pattern, action]) => ({ name, pattern, action })),
    )
    .findLast((rule) => matches(rule.name, tool) && matches(rule.pattern, target))?.action
}

test('under a cap, what the person denied stays denied, and what they allowed asks', () => {
  cap('manual')
  const infra = { edit: { 'infra/**': 'deny' } }
  for (const agent of ['build', 'plan', 'general', 'explore', 'mine']) {
    const mine = { agent: { mine: { mode: 'primary' } } }
    assert.equal(decides({ ...mine, permission: infra }, agent, 'edit', 'infra/a'), 'deny', agent)
    assert.equal(decides({ ...mine, permission: infra }, agent, 'edit', 'src/a'), 'ask', agent)
    assert.equal(decides({ ...mine, permission: infra }, agent, 'edit', 'infra/a', 'allow'), 'deny', agent)
  }
  assert.equal(decides({ agent: { plan: { permission: { edit: 'deny' } } } }, 'plan', 'edit', 'a'), 'deny')
  assert.equal(decides({ agent: { build: { permission: infra } } }, 'build', 'edit', 'infra/a'), 'deny')
  assert.equal(decides({ agent: { build: { permission: infra } } }, 'build', 'edit', 'src/a'), 'ask')
  assert.equal(decides({ mode: { build: { permission: { bash: 'allow', ...infra } } } }, 'build', 'bash', 'ls'), 'ask')
  assert.equal(decides({ mode: { build: { permission: infra } } }, 'build', 'edit', 'infra/a'), 'deny')

  const shell = { permission: { bash: { '*': 'ask', 'git *': 'allow', 'rm *': 'deny' } } }
  assert.equal(decides(shell, 'build', 'bash', 'rm a'), 'deny')
  assert.equal(decides(shell, 'build', 'bash', 'git push'), 'ask')
  assert.equal(decides({ agent: { build: shell } }, 'build', 'bash', 'rm a'), 'deny')
  assert.equal(decides({ agent: { build: shell } }, 'build', 'bash', 'git push'), 'ask')

  const nothing = { permission: { '*': 'deny', read: 'allow' } }
  assert.equal(decides(nothing, 'build', 'bash', 'ls'), 'deny')
  assert.equal(decides(nothing, 'build', 'edit', 'a'), 'deny')
  assert.equal(decides(nothing, 'build', 'read', 'a'), 'allow')

  const server = { permission: { '*': 'ask', 'tracker_*': 'allow' } }
  assert.equal(decides(server, 'build', 'tracker_close', '*'), 'ask', 'a tool that the preset does not name')
  assert.equal(decides({ permission: { 'tracker_*': 'deny' } }, 'build', 'tracker_close', '*'), 'deny')

  assert.equal(decides({ tools: { write: false } }, 'build', 'edit', 'a'), 'deny', 'the older table')
  assert.equal(decides({ agent: { build: { tools: { bash: true } } } }, 'build', 'bash', 'ls'), 'ask')
  assert.equal(decides({ agent: { build: { permission: 'allow' } } }, 'build', 'bash', 'ls'), 'ask')
  assert.equal(decides({ agent: { build: { permission: 'allow' } } }, 'build', 'read', 'a'), 'allow')
  assert.equal(
    decides(
      { permission: infra, agent: { build: { permission: { edit: { 'src/**': 'allow' } } } } },
      'build',
      'edit',
      'infra/a',
    ),
    'deny',
  )
})

test('under a cap, the rules in the variables of the person count as well', () => {
  cap('auto')
  const result = launch(
    {
      permission: '{"edit":"deny"}',
      content: '{"agent":{"build":{"prompt":"Be brief.","permission":{"bash":"deny"}}}}',
    },
    'allow',
  )
  assert.ok('env' in result)
  assert.deepEqual(JSON.parse(result.env.OPENCODE_CONFIG_CONTENT!).agent.build, {
    prompt: 'Be brief.',
    permission: { bash: 'deny', edit: 'deny' },
  })
})
