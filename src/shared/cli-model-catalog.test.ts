import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  cliModelListing,
  mergeCliModelCatalog,
  PINNED_MODELS,
  residentsDefaultModel,
  type DiscoveredCliModelCatalog,
} from './cli-model-catalog'

const NOW = Date.parse('2026-11-01T12:00:00Z')
const DECLARED = { allowCustomId: true }
const reported = (...ids: string[]): DiscoveredCliModelCatalog => ({
  models: ids.map((id) => ({ id, displayName: id.toUpperCase() })),
  fetchedAt: '2026-11-01T11:00:00Z',
  source: 'argv-probe',
})
const ids = (catalog: ReturnType<typeof mergeCliModelCatalog>) => catalog?.options.map((option) => option.id)

test('a removed id leaves the CLI’s rows, in every picker’s merge', () => {
  assert.deepEqual(ids(mergeCliModelCatalog(DECLARED, undefined, reported('a', 'b'), NOW, ['a'])), ['b'])
})

test('a refresh that lists a removed id again does not bring it back', () => {
  const before = mergeCliModelCatalog(DECLARED, ['mine'], reported('a', 'b'), NOW, ['a'])
  const after = mergeCliModelCatalog(DECLARED, ['mine'], reported('a', 'b', 'c'), NOW, ['a'])
  assert.deepEqual(ids(before), ['b', 'mine'])
  assert.deepEqual(ids(after), ['b', 'c', 'mine'], 'the typed id survives the replaced list too')
})

test('removing every reported row leaves an empty list', () => {
  assert.deepEqual(ids(mergeCliModelCatalog(DECLARED, undefined, reported('a'), NOW, ['a'])), [])
})

test('a hidden id stays hidden, whoever lists it, the person included', () => {
  // Typing a hidden id in again unhides it (cliModelListEdit.ts); a stored
  // pair of both is one hidden id.
  const merged = mergeCliModelCatalog(DECLARED, ['a'], reported('a', 'b'), NOW, ['a'])
  assert.deepEqual(ids(merged), ['b'])
})

test('with no answer at all, the list is the typed ids alone', () => {
  assert.deepEqual(ids(mergeCliModelCatalog(DECLARED, ['mine'], undefined, NOW)), ['mine'])
  assert.deepEqual(ids(mergeCliModelCatalog(DECLARED, undefined, undefined, NOW)), [], 'nothing is made up to fill it')
  assert.deepEqual(
    ids(mergeCliModelCatalog(DECLARED, ['mine'], reported(), NOW)),
    ['mine'],
    'an empty answer is no answer',
  )
})

test('the listing Settings edits marks hidden rows in place, and drops a hidden id nothing lists', () => {
  const listing = cliModelListing(DECLARED, ['mine'], reported('a', 'b'), NOW, ['a', 'gone-from-the-cli'])
  assert.deepEqual(
    listing.listed.map((option) => option.id),
    ['b', 'mine'],
  )
  assert.deepEqual(
    listing.rows.map((row) => [row.id, row.label ?? null, row.hidden]),
    [
      ['a', 'A', true],
      ['b', 'B', false],
      ['mine', null, false],
    ],
  )
  assert.deepEqual([...listing.reportedIds], ['a', 'b'])
})

test('a CLI with no model selection has an empty listing', () => {
  const listing = cliModelListing(undefined, ['mine'], reported('a'), NOW, undefined)
  assert.deepEqual(listing.listed, [])
  assert.deepEqual(listing.rows, [])
})

const MANIFEST = {
  defaultModel: 'claude-opus-5-5',
  models: [
    {
      id: 'claude-fable-5-2',
      displayName: 'Fable 5.2',
      aliases: ['fable'],
      status: 'current' as const,
      reasoning: true,
    },
    { id: 'claude-opus-5-5', displayName: 'Opus 5.5', aliases: ['opus'], status: 'current' as const, reasoning: true },
    { id: 'claude-next-1', displayName: 'Next 1', status: 'current' as const, minCliVersion: '3.0.0' },
    { id: 'claude-old-4', displayName: 'Old 4', status: 'legacy' as const },
    {
      id: 'claude-fresh-1',
      displayName: 'Fresh 1',
      status: 'current' as const,
      releasedAt: new Date(NOW - 2 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ],
}

test('manifest models the CLI did not list join it; one it reports by alias is its own row, tagged', () => {
  const merged = mergeCliModelCatalog(DECLARED, ['mine'], reported('opus'), NOW, undefined, {
    manifest: MANIFEST,
    cliVersion: '2.1.300 (Claude Code)',
  })
  assert.deepEqual(ids(merged), ['opus', 'claude-fable-5-2', 'claude-fresh-1', 'mine'])
  const opus = merged?.options.find((option) => option.id === 'opus')
  assert.equal(opus?.label, 'OPUS', "the CLI's own label stands")
  assert.equal(opus?.reasoning, true)
  assert.equal(opus?.isDefault, true, 'the alias of the default is the default')
  assert.equal(merged?.options.find((option) => option.id === 'claude-fable-5-2')?.origin, 'manifest')
  assert.equal(merged?.options.find((option) => option.id === 'claude-fresh-1')?.isNew, true, 'released this week')
  assert.ok(!(ids(merged) ?? []).includes('claude-old-4'), 'a legacy model is never added on the manifest alone')
})

test('a model the installed CLI is too old for waits apart, never in the picker', () => {
  const merged = mergeCliModelCatalog(DECLARED, undefined, reported('opus'), NOW, undefined, {
    manifest: MANIFEST,
    cliVersion: '2.1.300',
  })
  assert.ok(!(ids(merged) ?? []).includes('claude-next-1'))
  assert.deepEqual(merged?.needsUpdate, [{ id: 'claude-next-1', label: 'Next 1', minCliVersion: '3.0.0' }])
  const current = mergeCliModelCatalog(DECLARED, undefined, reported('opus'), NOW, undefined, {
    manifest: MANIFEST,
    cliVersion: '3.0.1',
  })
  assert.ok((ids(current) ?? []).includes('claude-next-1'), 'a new enough CLI is offered it')
  const unknown = mergeCliModelCatalog(DECLARED, undefined, undefined, NOW, undefined, { manifest: MANIFEST })
  assert.ok((ids(unknown) ?? []).includes('claude-next-1'), 'an unknown version is not held against it')
})

test('hiding a manifest model hides it, and the listing still shows it to switch back on', () => {
  const listing = cliModelListing(DECLARED, undefined, reported('opus'), NOW, ['claude-fable-5-2'], {
    manifest: MANIFEST,
    cliVersion: '2.1.300',
  })
  assert.ok(!listing.listed.some((option) => option.id === 'claude-fable-5-2'))
  assert.equal(listing.rows.find((row) => row.id === 'claude-fable-5-2')?.hidden, true)
  assert.deepEqual(
    listing.needsUpdate.map((row) => row.id),
    ['claude-next-1'],
  )
})

test('the manifest decides whether a model it knows is new, whenever this machine first listed it', () => {
  const justNow = new Date(NOW - 60 * 1000).toISOString()
  const listed: DiscoveredCliModelCatalog = {
    models: [
      { id: 'claude-old-4', firstSeenAt: justNow },
      { id: 'claude-old-4-20251001', firstSeenAt: justNow },
      { id: 'claude-old-4[1m]', firstSeenAt: justNow },
      { id: 'claude-fable-5-2', firstSeenAt: justNow },
      { id: 'claude-stale-1', firstSeenAt: justNow },
      { id: 'something-unknown', firstSeenAt: justNow },
    ],
    fetchedAt: justNow,
    source: 'agent-sdk',
  }
  const manifest = {
    ...MANIFEST,
    models: [
      ...MANIFEST.models,
      {
        id: 'claude-stale-1',
        displayName: 'Stale 1',
        status: 'current' as const,
        releasedAt: new Date(NOW - 60 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ],
  }
  const merged = mergeCliModelCatalog(DECLARED, undefined, listed, NOW, undefined, { manifest })
  const isNew = (id: string) => merged?.options.find((option) => option.id === id)?.isNew === true
  assert.equal(isNew('claude-old-4'), false, 'a legacy model is never new')
  assert.equal(isNew('claude-old-4-20251001'), false, 'nor is its dated id')
  assert.equal(isNew('claude-old-4[1m]'), false, 'nor its long-window id')
  assert.equal(isNew('claude-stale-1'), false, 'a release date two months back beats a recent first listing')
  assert.equal(isNew('claude-fable-5-2'), true, 'a current model with no date falls back to its first listing')
  assert.equal(isNew('something-unknown'), true, 'and so does a model the manifest does not know')
})

test('the model that long-lived agents start on is pinned by id: Claude Code where it is installed, else Codex', () => {
  const opus = { cli: 'claude-code', model: PINNED_MODELS.opus55.model }
  const sol = { cli: 'codex', model: PINNED_MODELS.gpt62Sol.model }
  assert.deepEqual(residentsDefaultModel({ 'claude-code': true, codex: true }), opus)
  assert.deepEqual(residentsDefaultModel({ codex: true }), sol)
  assert.deepEqual(residentsDefaultModel({}), opus)
})
