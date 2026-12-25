import assert from 'node:assert/strict'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../../server/policy/machine-policy'
import {
  configuredMarketplaceRegistryUrl,
  DEFAULT_MARKETPLACE_REGISTRY_URL,
  MarketplaceRegistryClient,
} from './registry-client'

// The marketplace registry under a managed policy: switched off it is never
// fetched, and the environment variable no longer moves it.

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

const managed = (marketplace?: { enabled?: boolean; url?: string }) =>
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: marketplace ? { feeds: { marketplace } } : {} },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })

test('a marketplace that the policy switched off is never fetched', async () => {
  managed({ enabled: false })
  let fetched = 0
  const client = new MarketplaceRegistryClient({
    registryUrl: DEFAULT_MARKETPLACE_REGISTRY_URL,
    cachePath: join(mkdtempSync(join(tmpdir(), 'registry-policy-')), 'cache.json'),
    packagedSeedPath: null,
    fetcher: async () => {
      fetched += 1
      return new Response('{}')
    },
  })
  const result = await client.read({ forceRefresh: true })
  assert.equal(fetched, 0)
  assert.equal(result.ok, false)
  assert.match(
    !result.ok ? (result.message ?? '') : '',
    /Your organization has turned off the marketplace on this computer\./u,
  )
})

test('a marketplace that the policy switched off serves the list that the app ships with, dated by its file', async () => {
  managed({ enabled: false })
  const dir = mkdtempSync(join(tmpdir(), 'registry-policy-'))
  const packagedSeedPath = join(dir, 'marketplace.json')
  const plugin = {
    id: 'bundled-a',
    name: 'Bundled A',
    publisher: { name: 'acme', verified: false },
    summary: 'A Claude Code plugin.',
    category: 'dev-tools',
    icon: 'https://example.com/icon.svg',
    latest: 1,
    provides: ['skills'],
    tags: ['claude-plugin'],
    source: 'https://github.com/acme/bundled-a',
  }
  writeFileSync(packagedSeedPath, JSON.stringify({ schemaVersion: 1, plugins: [plugin] }))
  const client = new MarketplaceRegistryClient({
    cachePath: join(dir, 'cache.json'),
    packagedSeedPath,
    fetcher: async () => assert.fail('a switched-off marketplace must not touch the network'),
  })
  const result = await client.read()
  assert.ok(result.ok, JSON.stringify(result))
  assert.deepEqual([result.state, result.source, result.stale], ['ok', 'bundled', false])
  // The file's own time, never now(): a refresh must not report the list the build froze as fresh.
  assert.equal(result.fetchedAt, new Date(statSync(packagedSeedPath).mtimeMs).toISOString())
  const again = await client.read()
  assert.ok(again.ok && again.marketplace === result.marketplace, 'the parse is kept while the file stands still')
})

test('under a policy the registry is read from its mirror, and not from the environment', () => {
  const env = { BUILDDOG_MARKETPLACE_REGISTRY_URL: 'http://localhost:9000/registry' }
  assert.equal(configuredMarketplaceRegistryUrl(env), 'http://localhost:9000/registry')
  managed()
  assert.equal(configuredMarketplaceRegistryUrl(env), DEFAULT_MARKETPLACE_REGISTRY_URL)
  managed({ url: 'https://mirror.example.com/marketplace.json' })
  assert.equal(configuredMarketplaceRegistryUrl(env), 'https://mirror.example.com/marketplace.json')
})
