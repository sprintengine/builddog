import assert from 'node:assert/strict'

import { test } from 'vitest'

import type {
  PullRequestFollowOutcome,
  PullRequestReadOutcome,
  PullRequestReading,
} from '../../server/pull-requests/pull-request-record'
import type { ModulePullRequest } from '../../shared/modules/pull-request-service'
import { createModulePullRequestRegistry } from './module-pull-requests'

const PR = 'https://github.com/acme/app/pull/12'

function readingOf(
  state: 'open' | 'merged' | 'closed',
  extra: Partial<PullRequestReading['entry']> = {},
): PullRequestReading {
  return {
    entry: {
      url: PR,
      repoKey: 'github.com/acme/app',
      repoName: 'app',
      number: 12,
      title: 'feat: cards',
      state,
      isDraft: false,
      openedAt: 1,
      stateAt: 100,
      openedByWorkspaceId: 'ws-1',
      openedByAgentId: 'agent-1',
      ...(state === 'merged' ? { endedAt: 90 } : {}),
      ...extra,
    },
    checks: { passed: 4, failed: 0, pending: 0 },
  }
}

function fakeRecord(reading: PullRequestReading | null) {
  // Each hold's listener, as the record keeps them, by the URL it holds.
  const listeners = new Set<{ url: string; hear: (reading: PullRequestReading) => void }>()
  const holds: string[] = []
  const released: string[] = []
  const readers: Array<string | undefined> = []
  return {
    holds,
    released,
    readers,
    tell(next: PullRequestReading) {
      for (const listener of [...listeners]) if (listener.url === next.entry.url) listener.hear(next)
    },
    record: {
      async read(url: string, reader?: string): Promise<PullRequestReadOutcome> {
        readers.push(reader)
        if (!url.includes('/pull/')) return { ok: false, code: 'not_a_pull_request', message: 'no' }
        if (url.endsWith('/pull/99')) return { ok: false, code: 'limit_reached', message: 'too many' }
        return reading ? { ok: true, reading } : { ok: false, code: 'unreadable', message: 'gh is not signed in' }
      },
      follow(url: string, holder: string, hear?: (reading: PullRequestReading) => void): PullRequestFollowOutcome {
        if (url.includes('gitlab')) return { ok: false, code: 'not_github', message: 'GitHub only' }
        if (url.endsWith('/pull/99')) return { ok: false, code: 'limit_reached', message: 'too many' }
        holds.push(holder)
        const listener = { url: PR, hear: hear ?? (() => {}) }
        listeners.add(listener)
        // The record tells a new hold where the pull request stands, once the stored rows are read.
        if (reading) void Promise.resolve().then(() => listener.hear(reading))
        return {
          ok: true,
          url: PR,
          release: () => {
            listeners.delete(listener)
            released.push(holder)
          },
        }
      },
    },
  }
}

test('get answers the record’s reading without the chat that opened it', async () => {
  const registry = createModulePullRequestRegistry(fakeRecord(readingOf('merged')))
  assert.deepEqual(await registry.get('ext.board', { url: PR }), {
    ok: true,
    pullRequest: {
      url: PR,
      number: 12,
      title: 'feat: cards',
      state: 'merged',
      isDraft: false,
      checks: { passed: 4, failed: 0, pending: 0 },
      mergedAt: 90,
      readAt: 100,
    },
  })
  const refused = await registry.get('ext.board', { url: 'https://example.com/x' })
  assert.equal(!refused.ok && refused.code, 'invalid_input')
  const unread = await createModulePullRequestRegistry(fakeRecord(null)).get('ext.board', { url: PR })
  assert.equal(!unread.ok && unread.code, 'unavailable')
})

test('watch holds the pull request for the extension, hears it move once, and lets go', async () => {
  const fake = fakeRecord(readingOf('open'))
  const registry = createModulePullRequestRegistry(fake)
  const heard: ModulePullRequest[] = []
  const stop = registry.watch('ext.board', { url: PR }, (pullRequest) => heard.push(pullRequest))
  assert.deepEqual(fake.holds, ['ext.board'])
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(heard.length, 1, 'it starts from where the pull request stands')
  fake.tell(readingOf('open'))
  assert.equal(heard.length, 1, 'the same reading is told once')
  fake.tell(readingOf('merged'))
  assert.equal(heard[1]?.state, 'merged')
  fake.tell(readingOf('merged', { url: 'https://github.com/acme/app/pull/13' }))
  assert.equal(heard.length, 2, 'another pull request is not this watch’s')
  stop()
  stop()
  assert.deepEqual(fake.released, ['ext.board'])
  fake.tell(readingOf('closed'))
  assert.equal(heard.length, 2)
  assert.throws(
    () => registry.watch('ext.board', { url: 'https://gitlab.com/acme/app/-/merge_requests/3' }, () => {}),
    (error: { code?: string }) => error.code === 'not_github',
  )
})

test('a limit the record reaches is limit_reached, and a get is read for the extension that asked', async () => {
  const fake = fakeRecord(readingOf('open'))
  const registry = createModulePullRequestRegistry(fake)
  assert.throws(
    () => registry.watch('ext.board', { url: 'https://github.com/acme/app/pull/99' }, () => {}),
    (error: { code?: string }) => error.code === 'limit_reached',
  )
  const refused = await registry.get('ext.board', { url: 'https://github.com/acme/app/pull/99' })
  assert.equal(!refused.ok && refused.code, 'limit_reached')
  assert.deepEqual(fake.readers, ['ext.board'], 'the read is held to that extension’s budget')
})
