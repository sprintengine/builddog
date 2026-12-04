import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ScannedPlugin } from '../../packages/studio-protocol/src/public'
import {
  installedSkillArtwork,
  skillPluginArtworkLookup,
  skillPluginFolder,
  withSkillPluginArtwork,
} from './skill-plugin-artwork'

function plugin(overrides: Partial<ScannedPlugin> = {}): ScannedPlugin {
  return {
    id: 'telegram',
    name: 'Telegram',
    description: '',
    version: '',
    category: '',
    author: '',
    homepage: '',
    origin: { kind: 'in-tree', path: 'external_plugins/telegram' },
    strict: true,
    tags: [],
    keywords: [],
    componentsKnown: true,
    components: {
      skills: [],
      commands: [],
      agents: [],
      hooks: [],
      mcpServers: [],
      lspServers: [],
      missingSkills: [],
    },
    ...overrides,
  }
}

const LOOKUP = skillPluginArtworkLookup([
  {
    sourceId: 'github:acme/plugins',
    scan: {
      plugins: [
        plugin({ icon: '🛰️' }),
        // Named one way by the marketplace and another by its folder.
        plugin({
          id: 'acme-deploy',
          name: 'Deploy',
          origin: { kind: 'in-tree', path: 'plugins/deploy' },
          logo: 'https://example.com/d.png',
        }),
        plugin({ id: 'plain', name: 'Plain', origin: { kind: 'in-tree', path: 'plugins/plain' } }),
        plugin({
          id: 'bad',
          name: 'Bad',
          origin: { kind: 'in-tree', path: 'plugins/bad' },
          logo: 'http://example.com/b.png',
        }),
      ],
    },
  },
  // A second source lists the same plugin with the same glyph, and another
  // plugin by a name the first source uses, with a different one.
  {
    sourceId: 'github:other/plugins',
    scan: {
      plugins: [
        plugin({ icon: '🛰️' }),
        plugin({ id: 'acme-deploy', name: 'Deploy', origin: { kind: 'in-tree', path: 'deploy' }, icon: '🦀' }),
      ],
    },
  },
])

test("an installed copy wears its plugin's artwork, found as the catalogue finds it", () => {
  assert.deepEqual(LOOKUP.forCopy('github:acme/plugins', 'external_plugins/telegram/skills/send'), { icon: '🛰️' })
  assert.deepEqual(LOOKUP.forCopy('github:acme/plugins', 'plugins/deploy/skills/ship'), {
    logo: 'https://example.com/d.png',
  })
  assert.equal(LOOKUP.forCopy('github:acme/plugins', 'plugins/plain/skills/x'), undefined, 'no artwork of its own')
  assert.equal(LOOKUP.forCopy('github:acme/plugins', 'plugins/bad/skills/x'), undefined, 'an http logo is not drawn')
  assert.equal(LOOKUP.forCopy('github:acme/plugins', 'skills/tdd'), undefined, 'a skill outside a plugin')
  assert.equal(LOOKUP.forCopy('local:/Users/dev/skills', 'external_plugins/telegram/skills/send'), undefined)
  assert.equal(skillPluginFolder('external_plugins/discord/skills/access'), 'discord')
})

test("a CLI's plugin skill wears the artwork of the plugin it is named after", () => {
  assert.deepEqual(LOOKUP.forPlugin('Telegram'), { icon: '🛰️' })
  // Two sources disagree about `acme-deploy`, so neither logo is the answer.
  assert.equal(LOOKUP.forPlugin('acme-deploy'), undefined)
  assert.equal(LOOKUP.forPlugin('plain'), undefined)
  assert.equal(LOOKUP.forPlugin(''), undefined)
})

test('a command list gets each skill its artwork, and nothing else changes', () => {
  const installed = installedSkillArtwork([
    { id: 'ship', name: 'Ship it', pluginArtwork: { logo: 'https://example.com/d.png' } },
    { id: 'mine', name: 'mine' },
  ])
  const commands = withSkillPluginArtwork(
    [
      { name: 'telegram:send', source: 'skill' },
      { name: 'ship it', source: 'skill' },
      { name: 'mine', source: 'skill', pluginArtwork: { icon: '🦀' } },
      { name: 'telegram:status', source: 'custom' },
      { name: 'review', source: 'cli' },
      // Listed under its bare name, with the plugin's name as an alias.
      { name: 'status', source: 'skill', aliases: ['telegram:status'] },
    ],
    LOOKUP,
    installed,
  )
  assert.deepEqual(commands, [
    { name: 'telegram:send', source: 'skill', pluginArtwork: { icon: '🛰️' } },
    { name: 'ship it', source: 'skill', pluginArtwork: { logo: 'https://example.com/d.png' } },
    // Made by hand: no plugin, and an artwork a list carried before is dropped.
    { name: 'mine', source: 'skill' },
    { name: 'telegram:status', source: 'custom' },
    { name: 'review', source: 'cli' },
    { name: 'status', source: 'skill', aliases: ['telegram:status'], pluginArtwork: { icon: '🛰️' } },
  ])
})

test("a plugin at the repository's root, or one that names its skills' paths, is found by the skills it lists", () => {
  const listed = { id: 'skills/release-notes', name: 'release-notes' } as ScannedPlugin['components']['skills'][number]
  const lookup = skillPluginArtworkLookup([
    {
      sourceId: 'github:acme/notes',
      scan: {
        plugins: [
          plugin({
            id: 'notes',
            origin: { kind: 'in-tree', path: '' },
            icon: '📝',
            components: { ...plugin().components, skills: [listed] },
          }),
        ],
      },
    },
  ])
  assert.deepEqual(lookup.forCopy('github:acme/notes', 'skills/release-notes'), { icon: '📝' })
  assert.equal(lookup.forCopy('github:acme/notes', 'skills/other'), undefined)
})
