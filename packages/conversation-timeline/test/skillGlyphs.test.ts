import { expect, test } from 'vitest'
import {
  fnv1a,
  SKILL_SHAPE_GLYPHS,
  SKILL_WORD_GLYPHS,
  skillGlyph,
  skillGlyphName,
  skillNameWords,
} from '../src/skillGlyphs.js'

/** What a name wears, as one readable string: `<glyph> <- <word>` or `shape <id>`. */
function wears(name: string): string {
  const pick = skillGlyph(name)
  return pick.kind === 'word' ? `${pick.glyph.id} <- ${pick.word}` : `shape ${pick.glyph.id}`
}

test('a fixed table of names wears the glyph its words pick', () => {
  const table: Array<[string, string]> = [
    // Specific beats generic: the earlier glyph in the list wins.
    ['security-review', 'shield <- security'],
    ['code-review', 'eye <- review'],
    ['fix-flaky-tests', 'flask <- flaky'],
    ['babysit-pr', 'pull-request <- pr'],
    ['leaving-pr-comments', 'pull-request <- pr'],
    ['plugin-authoring', 'puzzle <- plugin'],
    // A word of five or more letters matches the longer words it starts.
    ['containerize-the-product', 'cube <- containerize'],
    ['reviewers', 'eye <- reviewers'],
    // A trailing s is ignored.
    ['tests', 'flask <- tests'],
    ['claude-approvals', 'shield <- approvals'],
    ['frontend-slides', 'slides <- slides'],
    // Short words match whole words only: `pr` is not in `prompts`.
    ['prompts', 'robot <- prompts'],
    ['fewer-permission-prompts', 'shield <- permission'],
    ['deep-research', 'magnifier <- research'],
    ['skill-creator', 'wand <- creator'],
    ['update-config', 'gear <- config'],
    ['full-send', 'rocket <- send'],
    ['full-stop', 'stop <- stop'],
    ['xlsx', 'spreadsheet <- xlsx'],
    ['docx', 'page <- docx'],
    ['claude-api', 'braces <- api'],
  ]
  for (const [name, expected] of table) expect(wears(name), name).toBe(expected)
})

test('the name is split at dashes, underscores, spaces, dots and capitals', () => {
  expect(skillNameWords('myGitHelper')).toEqual(['my', 'git', 'helper'])
  expect(skillNameWords('release_notes v2.deploy-now')).toEqual(['release', 'notes', 'v2', 'deploy', 'now'])
  expect(wears('myGitHelper')).toBe('pull-request <- git')
  expect(skillNameWords('APIReview')).toEqual(['api', 'review'])
  expect(skillNameWords('PDFReader')).toEqual(['pdf', 'reader'])
  expect(wears('APIReview')).toBe('eye <- review')
  expect(wears('release_notes')).toBe('rocket <- release')
})

test('a plugin: prefix never counts, for the words or for the hash', () => {
  expect(skillGlyphName('acme-security:grill-me')).toBe('grill-me')
  // "security" sits in the prefix only, so it picks nothing.
  expect(wears('acme-security:grill-me')).toBe(wears('grill-me'))
  expect(wears('docs-kit:code-review')).toBe('eye <- review')
  expect(skillGlyph('acme:caveman')).toEqual(skillGlyph('caveman'))
})

test('a name no word matches is hashed to a shape, the same one every time', () => {
  // Pinned: a change here changes what people's skills look like on every
  // machine, so it has to be deliberate.
  expect(wears('grill-me')).toBe('shape dice')
  expect(wears('caveman')).toBe('shape seed')
  expect(wears('rubber-duck')).toBe('shape tiles')
  expect(wears('humanizer')).toBe('shape cairn')
  expect(wears('GRILL-ME')).toBe('shape dice')
  // FNV-1a's published test vectors.
  expect(fnv1a('')).toBe(0x811c9dc5)
  expect(fnv1a('a')).toBe(0xe40c292c)
  expect(fnv1a('foobar')).toBe(0xbf9cf968)
})

test('an empty or punctuation-only name still gets a shape', () => {
  expect(skillGlyph('').kind).toBe('shape')
  expect(skillGlyph('acme:').kind).toBe('shape')
  expect(skillGlyph('--').kind).toBe('shape')
})

test('fifty glyphs with words and thirty-nine shapes', () => {
  expect(SKILL_WORD_GLYPHS).toHaveLength(50)
  expect(SKILL_SHAPE_GLYPHS).toHaveLength(39)
})

test('no word belongs to two glyphs, and every word is a lower-case word', () => {
  const owner = new Map<string, string>()
  for (const glyph of SKILL_WORD_GLYPHS) {
    for (const word of glyph.words) {
      expect(owner.get(word), `"${word}" is in ${owner.get(word)} and ${glyph.id}`).toBeUndefined()
      owner.set(word, glyph.id)
      expect(word, `${glyph.id}: "${word}"`).toMatch(/^[a-z0-9]+$/u)
    }
  }
})

test("every word in a glyph's list picks that glyph, whatever a prefix higher up says", () => {
  for (const glyph of SKILL_WORD_GLYPHS) {
    for (const word of glyph.words) {
      const pick = skillGlyph(word)
      expect(pick.kind === 'word' ? pick.glyph.id : pick.kind, `"${word}"`).toBe(glyph.id)
    }
  }
  // The ones a prefix used to take: `serve`, `check`, `table` and `start`.
  expect(wears('mcp-server')).toBe('server <- server')
  expect(wears('serverless-deploy')).toBe('rocket <- deploy')
  expect(wears('checklist')).toBe('checklist <- checklist')
  expect(wears('tablet-layout')).toBe('palette <- layout')
  expect(wears('starter-kit')).toBe('wand <- starter')
  // A prefix still reaches words nobody listed.
  expect(wears('serve-preview')).toBe('play <- serve')
  expect(wears('checkpoint')).toBe('eye <- checkpoint')
})

test('the hashed set and the word set share no glyph', () => {
  const ids = [...SKILL_WORD_GLYPHS, ...SKILL_SHAPE_GLYPHS].map((glyph) => glyph.id)
  expect(new Set(ids).size).toBe(ids.length)
  const drawings = (glyph: { shapes: readonly unknown[] }) => JSON.stringify(glyph.shapes)
  const worded = new Set(SKILL_WORD_GLYPHS.map(drawings))
  for (const shape of SKILL_SHAPE_GLYPHS) expect(worded.has(drawings(shape)), shape.id).toBe(false)
})

test('the hash never picks a glyph with words', () => {
  const worded = new Set<unknown>(SKILL_WORD_GLYPHS)
  // Names of letters only that no word matches, enough to reach every shape.
  const reached = new Set<string>()
  for (let index = 0; index < 4000; index += 1) {
    const pick = skillGlyph(`zq${index.toString(36).replace(/[0-9]/gu, (digit) => 'xjkvwyzqfh'[Number(digit)]!)}`)
    if (pick.kind !== 'shape') continue
    expect(worded.has(pick.glyph)).toBe(false)
    reached.add(pick.glyph.id)
  }
  expect(reached.size).toBe(SKILL_SHAPE_GLYPHS.length)
})
