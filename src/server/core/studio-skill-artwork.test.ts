import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { createWorkspaceSkillsService } from '../../main/workspace-skills-service'
import type { ScannedPlugin } from '../../../packages/studio-protocol/src/public'
import type { SkillArtworkScan } from '../../shared/skill-plugin-artwork'
import { createStudioSkillArtwork } from './studio-skill-artwork'

function plugin(overrides: Partial<ScannedPlugin>): ScannedPlugin {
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

const SCANS: SkillArtworkScan[] = [
  {
    sourceId: 'github:acme/plugins',
    scan: {
      plugins: [
        plugin({ icon: '🛰️' }),
        plugin({
          id: 'deploy',
          name: 'Deploy',
          origin: { kind: 'in-tree', path: 'plugins/deploy' },
          logo: 'https://example.com/d.png',
        }),
      ],
    },
  },
]

/** A skill folder as an install leaves it: SKILL.md and, for one from a source, the provenance marker. */
async function skill(root: string, dirName: string, marker?: { sourceId: string; skillId: string }): Promise<void> {
  const dir = join(root, '.claude', 'skills', dirName)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${dirName}\ndescription: ${dirName}\n---\n`)
  if (marker) await writeFile(join(dir, '.sprintengine-skill.json'), JSON.stringify({ ...marker, commitSha: '' }))
}

test("a plugin's skill carries its plugin's artwork, as an installed skill and as a CLI's command", async () => {
  const base = await mkdtemp(join(tmpdir(), 'sprintengine-skill-artwork-'))
  try {
    const home = join(base, 'home')
    const project = join(base, 'project')
    await skill(project, 'send', { sourceId: 'github:acme/plugins', skillId: 'external_plugins/telegram/skills/send' })
    await skill(home, 'ship', { sourceId: 'github:acme/plugins', skillId: 'plugins/deploy/skills/ship' })
    // Put in the folder by hand: no marker, no plugin, its own glyph.
    await skill(project, 'notes')
    // From a source the scans do not hold (a source removed since): no artwork.
    await skill(project, 'stray', {
      sourceId: 'github:gone/plugins',
      skillId: 'external_plugins/telegram/skills/stray',
    })

    let reads = 0
    const workspaceSkills = createWorkspaceSkillsService({ homeDir: home, pluginArtwork: () => artwork.lookup() })
    const artwork = createStudioSkillArtwork({
      cachedScans: async () => {
        reads += 1
        return SCANS
      },
      listInstalled: (folder) => workspaceSkills.listWorkspaceSkills({ workspaceRoot: folder, includeGlobal: true }),
    })

    const listed = await workspaceSkills.listWorkspaceSkills({ workspaceRoot: project, includeGlobal: true })
    assert.ok(listed.ok)
    const byId = new Map(listed.skills.map((entry) => [entry.id, entry]))
    assert.deepEqual(byId.get('send')?.pluginArtwork, { icon: '🛰️' })
    assert.deepEqual(byId.get('ship')?.pluginArtwork, { logo: 'https://example.com/d.png' })
    assert.equal(byId.get('notes')?.pluginArtwork, undefined)
    assert.equal(byId.get('stray')?.pluginArtwork, undefined)

    const catalog = await artwork.decorate({
      cli: 'claude-code',
      cwd: project,
      fetchedAt: 1,
      commands: [
        { name: 'send', source: 'skill' },
        { name: 'telegram:status', source: 'skill' },
        { name: 'notes', source: 'skill' },
        { name: 'review', source: 'cli' },
      ],
    })
    assert.deepEqual(catalog.commands, [
      { name: 'send', source: 'skill', pluginArtwork: { icon: '🛰️' } },
      { name: 'telegram:status', source: 'skill', pluginArtwork: { icon: '🛰️' } },
      { name: 'notes', source: 'skill' },
      { name: 'review', source: 'cli' },
    ])
    // The scans are read once for both answers, not once per ask.
    assert.equal(reads, 1)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('the scans are read again once the held lookup is old, and a failed read is not kept', async () => {
  let clock = 0
  let reads = 0
  let fail = true
  const artwork = createStudioSkillArtwork({
    cachedScans: async () => {
      reads += 1
      if (fail) throw new Error('store unreadable')
      return SCANS
    },
    listInstalled: async () => ({ ok: false, message: 'no folder' }),
    now: () => clock,
    ttlMs: 1_000,
  })
  await assert.rejects(artwork.lookup())
  fail = false
  assert.deepEqual((await artwork.lookup()).forPlugin('telegram'), { icon: '🛰️' })
  assert.equal(reads, 2)
  await artwork.lookup()
  assert.equal(reads, 2)
  clock = 1_000
  await artwork.lookup()
  assert.equal(reads, 3)
  // A list with no skills is passed through untouched, and a decorate never fails.
  const bare = {
    cli: 'codex',
    cwd: '/Users/dev/p',
    fetchedAt: 1,
    commands: [{ name: 'review', source: 'cli' as const }],
  }
  assert.equal(await artwork.decorate(bare), bare)
})

test("a folder's installed copies are read once a while, and not at all when every skill is named after its plugin", async () => {
  let clock = 0
  const asked: string[] = []
  const artwork = createStudioSkillArtwork({
    cachedScans: async () => SCANS,
    listInstalled: async (folder) => {
      asked.push(folder)
      return {
        ok: true,
        skills: [
          {
            id: 'ship',
            name: 'ship',
            source: 'custom',
            harnesses: [],
            installState: 'installed',
            pluginArtwork: { logo: 'https://example.com/d.png' },
          },
        ],
      }
    },
    now: () => clock,
    ttlMs: 1_000,
  })
  const list = (commands: Array<{ name: string; source: 'skill' }>) =>
    artwork.decorate({ cli: 'claude-code', cwd: '/Users/dev/p', fetchedAt: 1, commands })
  await list([{ name: 'telegram:send', source: 'skill' }])
  assert.deepEqual(asked, [], 'a plugin-named skill needs no installed copy')
  assert.deepEqual((await list([{ name: 'ship', source: 'skill' }])).commands[0].pluginArtwork, {
    logo: 'https://example.com/d.png',
  })
  await list([{ name: 'ship', source: 'skill' }])
  assert.deepEqual(asked, ['/Users/dev/p'])
  clock = 1_000
  await list([{ name: 'ship', source: 'skill' }])
  assert.deepEqual(asked, ['/Users/dev/p', '/Users/dev/p'])
})
