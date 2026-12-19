import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { managedFeedIsOff, managedFeedUrl } from './feed-policy'

const SHIPPED = 'https://raw.githubusercontent.com/example/feed/main/feed.json'
const base: ManagedPolicy = { version: 1, organization: 'Acme' }

test('an unmanaged machine reads the shipped address, or the one that its environment names', () => {
  assert.deepEqual(managedFeedUrl('skillSources', SHIPPED, undefined, null), { kind: 'url', url: SHIPPED })
  assert.deepEqual(managedFeedUrl('skillSources', SHIPPED, ' http://localhost:9000/f.json ', null), {
    kind: 'url',
    url: 'http://localhost:9000/f.json',
  })
})

test('under a policy the environment no longer moves a feed', () => {
  assert.deepEqual(managedFeedUrl('skillSources', SHIPPED, 'http://localhost:9000/f.json', base), {
    kind: 'url',
    url: SHIPPED,
  })
})

test('a policy reads a feed from its mirror, or not at all', () => {
  const policy: ManagedPolicy = {
    ...base,
    limits: {
      feeds: { marketplace: { url: 'https://mirror.example.com/m.json' }, modelManifest: { enabled: false } },
    },
  }
  assert.deepEqual(managedFeedUrl('marketplace', SHIPPED, 'http://localhost:1/x', policy), {
    kind: 'url',
    url: 'https://mirror.example.com/m.json',
  })
  assert.deepEqual(managedFeedUrl('modelManifest', SHIPPED, null, policy), { kind: 'off' })
  assert.equal(managedFeedIsOff('modelManifest', policy), true)
  assert.equal(managedFeedIsOff('marketplace', policy), false)
})
