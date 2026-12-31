import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { setMachinePolicyForTests } from '../../server/policy/machine-policy'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { refusedSourcesGate } from './refused-skills'

// What the check reads at each agent's start: nothing at all without
// `limits.skills.allowSources`, and with it, no folder inside a skill.

const touched = vi.hoisted(() => [] as string[])
vi.mock('node:fs/promises', async (original) => {
  const real = await original<Record<string, unknown>>()
  return Object.fromEntries(
    Object.entries(real).map(([name, value]) => [
      name,
      typeof value === 'function'
        ? (...args: unknown[]) => {
            touched.push(`${name} ${String(args[0])}`)
            return (value as (...given: unknown[]) => unknown)(...args)
          }
        : value,
    ]),
  )
})

let temp = ''
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'builddog-refused-skills-'))
  mkdirSync(join(temp, 'project', '.git'), { recursive: true })
  mkdirSync(join(temp, 'project', '.claude', 'skills', 'big', 'deep', 'deeper'), { recursive: true })
  writeFileSync(
    join(temp, 'project', '.claude', 'skills', 'big', '.builddog-skill.json'),
    JSON.stringify({ sourceId: 'github:acme/skills', skillId: 'big' }),
  )
  touched.length = 0
})
afterEach(() => {
  setMachinePolicyForTests({ state: 'unmanaged' })
  rmSync(temp, { recursive: true, force: true })
})

const start = () =>
  refusedSourcesGate({
    workspaceRoot: join(temp, 'project'),
    settings: undefined,
    mcpConfig: { sync: async () => assert.fail('no config is written') },
    machine: 'build-box',
    home: join(temp, 'home'),
  })

function manage(limits: ManagedPolicy['limits']): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: 'test',
  })
}

test('without the key, no file is looked at', async () => {
  setMachinePolicyForTests({ state: 'unmanaged' })
  assert.deepEqual(await start(), { ok: true })
  manage({ extensions: { enabled: true } })
  assert.deepEqual(await start(), { ok: true })
  assert.deepEqual(touched, [])
})

test('with the key, it lists each skills folder once and reads one marker for each skill', async () => {
  manage({ skills: { allowSources: ['acme/*'] } })
  assert.deepEqual(await start(), { ok: true })
  const project = touched.filter((call) => call.includes(join(temp, 'project')))
  assert.deepEqual(
    project.filter((call) => !call.startsWith('readdir ')).map((call) => relative(temp, call.split(' ')[1]!)),
    ['project/.git', 'project/.claude/skills/big/.builddog-skill.json'],
  )
  assert.equal(new Set(touched).size, touched.length)
  assert.ok(touched.length < 30, `${touched.length} calls`)
})
