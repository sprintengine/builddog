import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioCatalogueListing, StudioCatalogueView } from '../../../../../packages/studio-protocol/src/public'
import type { InstalledPluginRecord } from '../../../../shared/electron-api'
import {
  emptyPluginComponents,
  OFFICIAL_PLUGINS_SKILL_SOURCE_ID,
  STUDIO_SKILL_SOURCE_ID,
  type ScanResult,
  type ScannedPlugin,
  type SkillSource,
} from '../../../../shared/skills'
import { STUDIO_PLUGIN_ID } from '../../../../shared/studio-plugin'
import { firstSentence, setupExtensionChoices, setupPluginRows } from './packSetupModel'
import { POPULAR_PLUGIN_IDS } from './popularPlugins'

function source(id: string): SkillSource {
  return { id, kind: 'github', name: id, repo: id, monogram: 'XX', blurb: '', commitSha: 'a', scannedAt: '' }
}

function plugin(id: string, description = `${id} connects a tool. It does more.`): ScannedPlugin {
  return {
    id,
    name: id,
    description,
    version: '',
    category: '',
    author: '',
    homepage: '',
    origin: { kind: 'in-tree', path: `plugins/${id}` },
    strict: true,
    tags: [],
    keywords: [],
    componentsKnown: true,
    components: emptyPluginComponents(),
  }
}

function scan(plugins: ScannedPlugin[]): { status: 'ready'; scan: ScanResult } {
  return {
    status: 'ready',
    scan: {
      skills: [],
      groups: [],
      groupingSignal: 'none',
      fileCount: 0,
      commitSha: 'a',
      shape: 'claude-marketplace',
      marketplaceName: 'market',
      plugins,
      mcpServers: [],
    },
  }
}

const OFFICIAL = source(OFFICIAL_PLUGINS_SKILL_SOURCE_ID)
const OURS = source(STUDIO_SKILL_SOURCE_ID)

test('firstSentence keeps only the first sentence of a description', () => {
  assert.equal(firstSentence('Issues and pull requests. And code search.'), 'Issues and pull requests.')
  assert.equal(firstSentence('  Version 1.2 of\nthe tool  '), 'Version 1.2 of the tool')
  assert.equal(firstSentence(undefined), '')
})

test('with no search, only the popular plugins show, in the list’s order', () => {
  const [first, second] = POPULAR_PLUGIN_IDS
  const rows = setupPluginRows({
    sources: [OURS, OFFICIAL],
    scans: {
      [OFFICIAL.id]: scan([plugin('frontend-design'), plugin(second!), plugin(first!)]),
      [OURS.id]: scan([plugin('elsewhere')]),
    },
    installed: [],
    query: '',
  })
  assert.deepEqual(
    rows.map((row) => row.pluginId),
    [first, second],
  )
  assert.equal(rows[0]!.sentence, `${first} connects a tool.`)
})

test('a search covers every catalogue, popular plugins first, and never lists the app’s own plugin', () => {
  const [first] = POPULAR_PLUGIN_IDS
  const rows = setupPluginRows({
    sources: [OURS, OFFICIAL],
    scans: {
      [OFFICIAL.id]: scan([plugin('alpha-tool'), plugin(first!, 'A tool for the alpha team.')]),
      [OURS.id]: scan([plugin('alpha-extra'), plugin(STUDIO_PLUGIN_ID, 'alpha')]),
    },
    installed: [],
    query: 'alpha',
  })
  assert.deepEqual(
    rows.map((row) => row.pluginId),
    [first, 'alpha-extra', 'alpha-tool'],
  )
})

test('a plugin that is installed in the project is marked so', () => {
  const [first] = POPULAR_PLUGIN_IDS
  const record: InstalledPluginRecord = {
    workspaceRoot: '/ws',
    sourceId: OFFICIAL.id,
    pluginId: first!,
    pluginName: first!,
    marketplaceName: 'market',
    claudePluginKey: '',
    skillDirNames: [],
    mcpServerIds: [],
    commitSha: '',
    installedAt: '2026-12-09T00:00:00Z',
  }
  const rows = setupPluginRows({
    sources: [OFFICIAL],
    scans: { [OFFICIAL.id]: scan([plugin(first!)]) },
    installed: [record],
    query: '',
  })
  assert.equal(rows[0]!.installed, true)
})

test('every popular plugin is called by its own name, not by its id', () => {
  const rows = setupPluginRows({
    sources: [OFFICIAL],
    scans: { [OFFICIAL.id]: scan(POPULAR_PLUGIN_IDS.map((id) => plugin(id))) },
    installed: [],
    query: '',
  })
  assert.deepEqual(
    rows.filter((row) => row.name === row.pluginId).map((row) => row.pluginId),
    [],
  )
  assert.equal(rows[0]!.name, 'GitHub')
})

function listing(id: string, over: Partial<StudioCatalogueListing> = {}): StudioCatalogueListing {
  return {
    id,
    name: id,
    publisher: 'someone',
    description: `${id} adds a panel. It is good.`,
    categories: [],
    version: '1.0.0',
    installable: true,
    tier: 'ui',
    permissions: [],
    contributes: [],
    label: 'Official',
    ...over,
  }
}

function catalogue(id: string, entries: StudioCatalogueListing[]): StudioCatalogueView {
  return { id, kind: id === 'official' ? 'official' : 'community', name: id, entries }
}

test('extension choices come from the official catalogue only, without what cannot be installed here', () => {
  const choices = setupExtensionChoices([
    catalogue('official', [
      listing('a.board'),
      listing('a.old', { installable: false, needsStudio: '99.0.0' }),
      listing('a.gone', { killed: { reason: 'withdrawn' } }),
      listing('a.mine', { installed: { version: '1.0.0', fromHere: true } }),
      listing('a.other', { installed: { version: '1.0.0', fromHere: false } }),
    ]),
    catalogue('community', [listing('a.board'), listing('b.radar')]),
  ])
  assert.deepEqual(
    choices.map((choice) => [choice.catalogue, choice.id, choice.installed]),
    [
      ['official', 'a.board', false],
      ['official', 'a.mine', true],
    ],
  )
  assert.equal(choices[0]!.sentence, 'a.board adds a panel.')
})

test('an extension that the managed policy refuses says so on its card', () => {
  const managed = {
    policy: { version: 1 as const, organization: 'Acme', limits: { extensions: { allow: ['a.board'] } } },
    organization: 'Acme',
    supportUrl: null,
  }
  const choices = setupExtensionChoices([catalogue('official', [listing('a.board'), listing('a.other')])], managed)
  assert.deepEqual(
    choices.map((choice) => choice.refused),
    [undefined, 'Acme does not allow this extension on this machine.'],
  )
})

test('an empty catalogue offers nothing', () => {
  assert.deepEqual(setupExtensionChoices([catalogue('official', []), catalogue('community', [])]), [])
})
