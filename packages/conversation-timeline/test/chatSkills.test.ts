import { describe, expect, test } from 'vitest'
import {
  CHAT_SKILL_USES_KEPT,
  chatSkillOffered,
  chatSkillPlugin,
  chatSkillShortName,
  chatSkillsCard,
  chatSkillsMatching,
  groupChatSkills,
  insertChatSkill,
  readChatSkillUses,
  recentChatSkills,
  rememberChatSkillUse,
  type ChatSkill,
} from '../src/chatSkills.js'

const skills: ChatSkill[] = [
  { name: 'run', description: 'Launch the app and see the change working' },
  { name: 'github:file-pr', description: 'Open a pull request that leads with the problem' },
  { name: 'github:babysit-pr', description: 'Watch CI until it is merged' },
  { name: 'dataviz', description: 'Charts that read the same in both themes' },
  { name: 'changelog', description: 'Write the changelog', from: 'BuildDog' },
  { name: 'documents:pdf', description: 'Read, merge and fill PDFs' },
]

describe('names', () => {
  test('a plugin is the part before the last colon', () => {
    expect(chatSkillPlugin('github:file-pr')).toBe('github')
    expect(chatSkillPlugin('a:b:c')).toBe('a:b')
    expect(chatSkillPlugin('run')).toBeNull()
    expect(chatSkillPlugin(':odd')).toBeNull()
  })
  test('the card shows a name without its plugin', () => {
    expect(chatSkillShortName('github:file-pr')).toBe('file-pr')
    expect(chatSkillShortName('run')).toBe('run')
    expect(chatSkillShortName('trailing:')).toBe('trailing:')
  })
})

test('a dotted folder a CLI lists beside its skills is not offered', () => {
  expect(chatSkillOffered('run')).toBe(true)
  expect(chatSkillOffered('.system')).toBe(false)
  expect(chatSkillOffered('plugin:.trash')).toBe(false)
  expect(chatSkillOffered('')).toBe(false)
})

describe('grouping', () => {
  test('the person’s own first, then sources and plugins by name, each sorted by the name it shows', () => {
    const groups = groupChatSkills(skills)
    expect(groups.map((group) => [group.kind, group.title])).toEqual([
      ['own', null],
      ['source', 'BuildDog'],
      ['plugin', 'documents'],
      ['plugin', 'github'],
    ])
    expect(groups[0].skills.map((skill) => skill.name)).toEqual(['dataviz', 'run'])
    expect(groups[3].skills.map((skill) => skill.name)).toEqual(['github:babysit-pr', 'github:file-pr'])
  })
  test('a plugin in the name wins over a source the client knows', () => {
    const [group] = groupChatSkills([{ name: 'github:file-pr', from: 'acme/skills' }])
    expect(group).toMatchObject({ kind: 'plugin', title: 'github' })
  })
  test('nothing makes no groups', () => {
    expect(groupChatSkills([])).toEqual([])
  })
})

describe('search', () => {
  test('matches the name or the description, case aside, and a typed / or $ is ignored', () => {
    expect(chatSkillsMatching(skills, 'PR').map((skill) => skill.name)).toEqual(['github:file-pr', 'github:babysit-pr'])
    expect(chatSkillsMatching(skills, 'merge').map((skill) => skill.name)).toEqual([
      'github:babysit-pr',
      'documents:pdf',
    ])
    expect(chatSkillsMatching(skills, 'charts').map((skill) => skill.name)).toEqual(['dataviz'])
    expect(chatSkillsMatching(skills, '/run').map((skill) => skill.name)).toEqual(['run'])
    expect(chatSkillsMatching(skills, '$run').map((skill) => skill.name)).toEqual(['run'])
    expect(chatSkillsMatching(skills, '  ')).toHaveLength(skills.length)
  })
  test('the card drops the recent chips while searching, and counts the matches', () => {
    const uses = [{ name: 'run', at: 2 }]
    expect(chatSkillsCard(skills, uses, '').recent.map((skill) => skill.name)).toEqual(['run'])
    const searching = chatSkillsCard(skills, uses, 'pr')
    expect(searching.recent).toEqual([])
    expect(searching.matches).toBe(2)
    expect(searching.groups.map((group) => group.title)).toEqual(['github'])
  })
})

describe('recent use', () => {
  test('a use goes to the front, once, and the record is bounded', () => {
    let uses = rememberChatSkillUse([], 'run', 1)
    uses = rememberChatSkillUse(uses, 'dataviz', 2)
    uses = rememberChatSkillUse(uses, 'run', 3)
    expect(uses).toEqual([
      { name: 'run', at: 3 },
      { name: 'dataviz', at: 2 },
    ])
    for (let index = 0; index < CHAT_SKILL_USES_KEPT + 5; index++) uses = rememberChatSkillUse(uses, `s${index}`, index)
    expect(uses).toHaveLength(CHAT_SKILL_USES_KEPT)
  })
  test('recent lists only skills the chat still has, most lately first', () => {
    const uses = [
      { name: 'gone', at: 5 },
      { name: 'github:file-pr', at: 4 },
      { name: 'run', at: 3 },
    ]
    expect(recentChatSkills(skills, uses).map((skill) => skill.name)).toEqual(['github:file-pr', 'run'])
    expect(recentChatSkills(skills, uses, 1).map((skill) => skill.name)).toEqual(['github:file-pr'])
  })
  test('a stored record is read defensively', () => {
    expect(readChatSkillUses('nope')).toEqual([])
    expect(
      readChatSkillUses([
        { name: 'old', at: 1 },
        null,
        { name: 'new', at: 9 },
        { name: '', at: 3 },
        { name: 'new', at: 2 },
        { name: 'nan', at: Number.NaN },
      ]),
    ).toEqual([
      { name: 'new', at: 9 },
      { name: 'old', at: 1 },
    ])
  })
})

describe('putting a skill in the draft', () => {
  test('an empty draft takes /name and a space', () => {
    expect(insertChatSkill('', 0, { name: 'run' })).toEqual({ draft: '/run ', caret: 5 })
  })
  test('at the message’s start it goes before what is there', () => {
    expect(insertChatSkill('fix the build', 0, { name: 'github:file-pr' })).toEqual({
      draft: '/github:file-pr fix the build',
      caret: 16,
    })
    expect(insertChatSkill('  fix', 2, { name: 'run' })).toEqual({ draft: '/run fix', caret: 5 })
  })
  test('later in a message it goes in as words the agent follows', () => {
    expect(insertChatSkill('then use', 8, { name: 'run' })).toEqual({ draft: 'then use the run skill ', caret: 23 })
    expect(insertChatSkill('use  now', 4, { name: 'run' })).toEqual({ draft: 'use the run skill now', caret: 17 })
  })
  test('a CLI’s own text is used where it has one, anywhere in the message', () => {
    expect(insertChatSkill('', 0, { name: 'deploy', insertText: '$deploy ' })).toEqual({
      draft: '$deploy ',
      caret: 8,
    })
    expect(insertChatSkill('please', 6, { name: 'deploy', insertText: '$deploy ' })).toEqual({
      draft: 'please $deploy ',
      caret: 15,
    })
  })
  test('a caret past the end is held to it', () => {
    expect(insertChatSkill('', 40, { name: 'run' })).toEqual({ draft: '/run ', caret: 5 })
  })
})
