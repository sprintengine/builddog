import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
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

test('under a policy the registry is read from its mirror, and not from the environment', () => {
  const env = { BUILDDOG_MARKETPLACE_REGISTRY_URL: 'http://localhost:9000/registry' }
  assert.equal(configuredMarketplaceRegistryUrl(env), 'http://localhost:9000/registry')
  managed()
  assert.equal(configuredMarketplaceRegistryUrl(env), DEFAULT_MARKETPLACE_REGISTRY_URL)
  managed({ url: 'https://mirror.example.com/marketplace.json' })
  assert.equal(configuredMarketplaceRegistryUrl(env), 'https://mirror.example.com/marketplace.json')
})
