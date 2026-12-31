import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ManagedPolicy } from './policy-schema'
import { policyAllowsSkillSource, skillRepositoryAddress } from './skill-sources'

const under = (allowSources?: string[]): ManagedPolicy => ({
  version: 1,
  organization: 'Acme',
  limits: { skills: { allowSources } },
})

test('every way to write one repository is the same address', () => {
  for (const written of [
    'acme/skills',
    ' Acme/Skills.git ',
    'github:ACME/skills',
    'https://github.com/acme/skills',
    'https://www.github.com/acme/skills.git/',
    'https://github.com/acme/skills/tree/main/review',
    'https://github.com/acme/skills?tab=readme',
    'git@github.com:acme/skills.git',
    'ssh://git@github.com:22/acme/skills.git',
    'github.com/acme/skills',
  ])
    assert.equal(skillRepositoryAddress(written), 'github.com/acme/skills', written)
  for (const written of [
    'git.example.com/team/tools/skills',
    'github:git.example.com/team/tools/skills',
    'https://git.example.com/Team/tools/skills.git',
    'git@git.example.com:team/tools/skills.git',
    'github:ssh://git@git.example.com:7999/team/tools/skills',
  ])
    assert.equal(skillRepositoryAddress(written), 'git.example.com/team/tools/skills', written)
})

test('a list allows the repositories and the owners that it names, and nothing else', () => {
  const policy = under(['Acme/*', 'https://github.com/example/skills.git', 'git.example.com/team/*'])
  for (const source of [
    'github:acme/anything',
    'github:Example/Skills',
    'github:git.example.com/team/tools/skills',
    'github:ssh://git@git.example.com/team/skills',
  ])
    assert.equal(policyAllowsSkillSource(policy, source), true, source)
  for (const source of [
    'github:acme-other/skills',
    'github:example/other',
    'github:example/skills-two',
    // The same path on another host is another repository.
    'github:evil.example.net/acme/skills',
    'github:git.example.com/teammate/skills',
    'github:sprintengine/studio-releases',
    'local:/Users/dev/acme/skills',
    '',
  ])
    assert.equal(policyAllowsSkillSource(policy, source), false, source)
})

test('no list allows every source, and an empty one allows none', () => {
  for (const policy of [null, { version: 1, organization: 'Acme' } as ManagedPolicy, under(undefined)]) {
    assert.equal(policyAllowsSkillSource(policy, 'github:anyone/skills'), true)
    assert.equal(policyAllowsSkillSource(policy, 'local:/Users/dev/skills'), true)
  }
  assert.equal(policyAllowsSkillSource(under([]), 'github:acme/skills'), false)
})
