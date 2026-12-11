// The app ships no bundled skill at present, but the mechanism that hands one
// to a launch stays (src/main/builtin-skills.ts). Its tests ship this one, so
// that they go on proving the mechanism rather than an empty list.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BUILTIN_SKILLS } from '../src/main/builtin-skills'
import type { BuiltinSkill } from '../src/shared/electron-api'

export const FIXTURE_SKILL_ID = 'sample-skill'

const FIXTURE_SKILL: BuiltinSkill = {
  id: FIXTURE_SKILL_ID,
  name: 'Sample skill',
  version: '1.0.0',
  description: 'A skill that only the tests ship.',
  targetPolicy: 'all-native',
}

/** Ship the fixture skill until the returned function is called. */
export function shipFixtureSkill(): () => void {
  if (!BUILTIN_SKILLS.some((skill) => skill.id === FIXTURE_SKILL_ID)) BUILTIN_SKILLS.push(FIXTURE_SKILL)
  return () => {
    const index = BUILTIN_SKILLS.findIndex((skill) => skill.id === FIXTURE_SKILL_ID)
    if (index >= 0) BUILTIN_SKILLS.splice(index, 1)
  }
}

/**
 * Write the fixture skill's folder under `root`, the way `resources/builtin-skills`
 * holds a skill, and return `root`. Without a root, a new temporary folder.
 */
export function writeFixtureSkillSource(root = mkdtempSync(join(tmpdir(), 'sprintengine-fixture-skill-'))): string {
  const dir = join(root, FIXTURE_SKILL_ID)
  mkdirSync(join(dir, 'agents'), { recursive: true })
  writeFileSync(
    join(dir, 'SKILL.md'),
    `---\nname: ${FIXTURE_SKILL_ID}\ndescription: A skill that only the tests ship.\n---\n`,
  )
  writeFileSync(join(dir, 'agents', 'openai.yaml'), `display_name: ${FIXTURE_SKILL_ID}\n`)
  return root
}
