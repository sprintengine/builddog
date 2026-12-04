import assert from 'node:assert/strict'
import { test } from 'vitest'

import { parseConversationCommandsAnswer } from '../src/composerReads'
import {
  pickConversationSkillArtwork,
  pluginIconGlyph,
  pluginLogoUrl,
  readConversationSkillArtwork,
} from '../src/skillArtwork'

test("a skill command keeps its plugin's artwork, checked, and no other command carries any", () => {
  const answer = parseConversationCommandsAnswer({
    cli: 'claude',
    fetchedAt: 1,
    commands: [
      { name: 'telegram:send', source: 'skill', pluginArtwork: { icon: '🛰️', logo: 'https://example.com/t.png' } },
      { name: 'acme:deploy', source: 'skill', pluginArtwork: { logo: 'http://example.com/a.png' } },
      { name: 'acme:ship', source: 'skill', pluginArtwork: { icon: './icon.png', logo: 'https://example.com/a.png' } },
      { name: 'review', source: 'cli', pluginArtwork: { icon: '🦀' } },
      { name: 'odd', source: 'skill', pluginArtwork: 'https://example.com/a.png' },
    ],
  })
  assert.deepEqual(answer?.commands, [
    { name: 'telegram:send', source: 'skill', pluginArtwork: { icon: '🛰️', logo: 'https://example.com/t.png' } },
    // An http picture is not one a client fetches, so nothing is left.
    { name: 'acme:deploy', source: 'skill' },
    // A path is not a glyph; the https picture still stands.
    { name: 'acme:ship', source: 'skill', pluginArtwork: { logo: 'https://example.com/a.png' } },
    { name: 'review', source: 'cli' },
    { name: 'odd', source: 'skill' },
  ])
})

test('a glyph is one or two things that draw, and a logo is an https address', () => {
  assert.equal(pluginIconGlyph('👩‍💻'), '👩‍💻', 'an emoji built with a joiner is one glyph')
  assert.equal(pluginIconGlyph('AI'), 'AI')
  assert.equal(pluginIconGlyph('ABC'), '', 'three letters spill the chip')
  assert.equal(pluginIconGlyph('‮A'), '', 'a bidi override reverses the name beside it')
  assert.equal(pluginIconGlyph('https:x'), '', 'a URL is not a glyph')
  assert.equal(pluginLogoUrl('https://example.com/a.png?v=2'), 'https://example.com/a.png?v=2')
  assert.equal(pluginLogoUrl('HTTPS://example.com/a.png'), 'HTTPS://example.com/a.png')
  assert.equal(pluginLogoUrl('https://example.com/a b.png'), '', 'white space is never in an address')
  assert.equal(pluginLogoUrl('https:///a.png'), '', 'an address names a host')
  assert.equal(pluginLogoUrl('data:image/png;base64,AAAA'), '')
  assert.equal(pluginLogoUrl(`https://example.com/${'a'.repeat(3000)}`), '')
})

test('the mark draws the glyph first, then the picture, else nothing', () => {
  assert.deepEqual(pickConversationSkillArtwork({ icon: '🦀', logo: 'https://example.com/a.png' }), {
    kind: 'glyph',
    glyph: '🦀',
  })
  assert.deepEqual(pickConversationSkillArtwork({ icon: '../x', logo: 'https://example.com/a.png' }), {
    kind: 'image',
    url: 'https://example.com/a.png',
  })
  assert.equal(pickConversationSkillArtwork({ logo: 'file:///etc/passwd' }), null)
  assert.equal(pickConversationSkillArtwork(undefined), null)
  assert.equal(readConversationSkillArtwork({ icon: '', logo: '' }), undefined)
  assert.equal(readConversationSkillArtwork(['🦀']), undefined)
})
