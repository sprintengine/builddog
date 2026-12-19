import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'vitest'

import type { HostedSourcesFeedReadResult } from '../../../packages/studio-protocol/src/public'
import type { HostedFeedReadInput } from '../../shared/ipc/hosted-feeds'
import { createHostedFeeds, type HostedFeedClients } from './hosted-feeds'
import { setMachinePolicyForTests } from '../../server/policy/machine-policy'

// The hosted feed as a Studio holds it: a client's read never touches the
// network, and a refresh does.

const SOURCES: HostedSourcesFeedReadResult = {
  ok: true,
  state: 'ok',
  feedUrl: 'https://example.invalid/sources.json',
  source: 'seed',
  fetchedAt: '2026-09-06T00:00:00.000Z',
  changed: false,
  feed: { schemaVersion: 1, updatedAt: '2026-09-06T00:00:00.000Z', sources: [] },
}

/** Clients that count a read without `cachedOnly` as a fetch, which is the distinction a client's read makes. */
function fakeClients() {
  const reads = { sources: [] as HostedFeedReadInput[] }
  const clients: HostedFeedClients = {
    sources: {
      read: async (input = {}) => {
        reads.sources.push(input)
        return SOURCES
      },
    },
  }
  return { clients, reads }
}

test('a client reads what is on disk and never fetches', async () => {
  const { clients, reads } = fakeClients()
  const feeds = createHostedFeeds(() => clients)
  assert.equal((await feeds.sourcesFeed()).ok, true)
  assert.deepEqual(reads.sources, [{ cachedOnly: true }])
})

test('a refresh fetches the feed', async () => {
  const { clients, reads } = fakeClients()
  await createHostedFeeds(() => clients).refresh()
  assert.deepEqual(reads.sources, [{}])
})

test('a refresh never fetches a feed that the managed policy switched off', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { feeds: { skillSources: { enabled: false } } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const { clients, reads } = fakeClients()
    const feeds = createHostedFeeds(() => clients)
    await feeds.refresh()
    assert.deepEqual(reads.sources, [], 'nothing was fetched')
    assert.equal((await feeds.sourcesFeed()).ok, true, 'what is on disk is still read')
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('the desktop’s hourly poller is what refreshes the feed', async () => {
  // `app-lifecycle` cannot be imported into a node test (it is the whole main
  // process), so the line that makes a hosted feed hosted at all is pinned by
  // reading it: without it a shipped machine serves the bundled seed forever.
  const lifecycle = await readFile(join(process.cwd(), 'src', 'main', 'app-lifecycle.ts'), 'utf8')
  const code = lifecycle.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.ok(
    /refreshFeed:[\s\S]{0,600}?refreshHostedFeeds\s*\(/.test(code),
    'the poller’s feed leg refreshes the hosted feed',
  )
})
