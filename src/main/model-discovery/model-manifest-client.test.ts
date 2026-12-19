import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { CliModelManifest } from '../../shared/cli-model-manifest'
import { BUNDLED_CLI_MODEL_MANIFEST, CLI_MODEL_MANIFEST_URL } from '../../shared/cli-model-manifest'
import { createModelManifestClient } from './model-manifest-client'
import { setMachinePolicyForTests } from '../../server/policy/machine-policy'

const manifest = (updatedAt: string, ids: string[]): CliModelManifest => ({
  schemaVersion: 1,
  updatedAt,
  clis: { codex: { models: ids.map((id) => ({ id })) } },
})

const BUNDLED = manifest('2026-11-01T00:00:00.000Z', ['gpt-6-sol'])

function serving(body: unknown, status = 200) {
  const asked: string[] = []
  const fetcher = async (url: string) => {
    asked.push(url)
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }
  return { asked, fetcher }
}

const scratch = () => join(mkdtempSync(join(tmpdir(), 'manifest-')), 'cli-model-manifest.json')

test('the shipped manifest parses and names the current Claude Code and Codex models', () => {
  const claude = BUNDLED_CLI_MODEL_MANIFEST.clis['claude-code']?.models
    .filter((model) => model.status === 'current')
    .map((model) => model.id)
  assert.deepEqual(claude, ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
  assert.ok(BUNDLED_CLI_MODEL_MANIFEST.clis.codex?.models.some((model) => model.id === 'gpt-6.1-sol'))
  assert.match(CLI_MODEL_MANIFEST_URL, /^https:\/\/raw\.githubusercontent\.com\/sprintengine\/builddog\/main\//)
})

test('a newer copy from the repository is held and saved; it is asked for at most once an hour', async () => {
  const path = scratch()
  let now = 0
  const remote = serving(manifest('2026-11-20T00:00:00.000Z', ['gpt-6-sol', 'gpt-6.1-sol']))
  const client = createModelManifestClient({
    cachePath: () => path,
    fetcher: remote.fetcher,
    now: () => now,
    bundled: BUNDLED,
  })
  assert.equal(client.current(), BUNDLED)
  const first = await client.refresh()
  assert.equal(first.updatedAt, '2026-11-20T00:00:00.000Z')
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).updatedAt, '2026-11-20T00:00:00.000Z')
  now += 30 * 60 * 1000
  await client.refresh()
  assert.equal(remote.asked.length, 1, 'within the hour the held copy answers')
  now += 31 * 60 * 1000
  await client.refresh()
  assert.equal(remote.asked.length, 2)
})

test('an older copy never replaces a newer one, from the repository or on disk', async () => {
  const path = scratch()
  writeFileSync(path, JSON.stringify(manifest('2026-11-25T00:00:00.000Z', ['saved'])))
  const remote = serving(manifest('2026-11-10T00:00:00.000Z', ['older']))
  const client = createModelManifestClient({ cachePath: () => path, fetcher: remote.fetcher, bundled: BUNDLED })
  const held = await client.refresh()
  assert.equal(held.updatedAt, '2026-11-25T00:00:00.000Z', 'the saved copy outranks an older answer')
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).updatedAt, '2026-11-25T00:00:00.000Z', 'and is not overwritten')
  // A release newer than the saved copy wins over it.
  const newerBuild = manifest('2026-12-01T00:00:00.000Z', ['shipped'])
  const later = createModelManifestClient({ cachePath: () => path, fetcher: remote.fetcher, bundled: newerBuild })
  assert.equal((await later.refresh()).updatedAt, '2026-12-01T00:00:00.000Z')
})

test('an unreachable repository or a bad body leaves the last good copy, and is retried later', async () => {
  let now = 0
  let calls = 0
  const client = createModelManifestClient({
    cachePath: () => null,
    fetcher: async () => {
      calls += 1
      return new Response('{"schemaVersion": 9}', { status: 200 })
    },
    now: () => now,
    bundled: BUNDLED,
  })
  assert.equal(await client.refresh(), BUNDLED)
  await client.refresh()
  assert.equal(calls, 1, 'not asked again straight away')
  now += 6 * 60 * 1000
  await client.refresh()
  assert.equal(calls, 2, 'asked again after the retry gap')
  const offline = createModelManifestClient({
    cachePath: () => null,
    fetcher: async () => {
      throw new Error('offline')
    },
    bundled: BUNDLED,
  })
  assert.equal(await offline.refresh(), BUNDLED)
})

test('under a managed policy the manifest is read from its mirror, or not at all', async () => {
  const managed = (modelManifest: { enabled?: boolean; url?: string }) =>
    setMachinePolicyForTests({
      state: 'managed',
      policy: { version: 1, organization: 'Acme', limits: { feeds: { modelManifest } } },
      source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
      fingerprint: '0123456789abcdef',
    })
  try {
    managed({ url: 'https://mirror.example.com/models.json' })
    const mirrored = serving(manifest('2026-11-20T00:00:00.000Z', ['gpt-6-sol']))
    await createModelManifestClient({ cachePath: () => null, fetcher: mirrored.fetcher, bundled: BUNDLED }).refresh()
    assert.deepEqual(mirrored.asked, ['https://mirror.example.com/models.json'])

    managed({ enabled: false })
    const off = serving(manifest('2026-11-20T00:00:00.000Z', ['gpt-6-sol']))
    const client = createModelManifestClient({ cachePath: () => null, fetcher: off.fetcher, bundled: BUNDLED })
    assert.equal(await client.refresh({ force: true }), BUNDLED)
    assert.deepEqual(off.asked, [], 'a manifest that is switched off is never fetched')
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})
