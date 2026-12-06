import assert from 'node:assert/strict'

import { test } from 'vitest'

import type {
  PullRequestFollowOutcome,
  PullRequestReadOutcome,
  PullRequestReading,
  PullRequestReadingChange,
} from '../../server/pull-requests/pull-request-record'
import { createExtensionEvents } from '../../server/extensions/events/extension-events'
import { followPullRequestEvents } from '../../server/extensions/events/studio-events'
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
  const listeners = new Set<(change: PullRequestReadingChange) => void>()
  const holds: string[] = []
  const released: string[] = []
  return {
    holds,
    released,
    tell(change: PullRequestReadingChange) {
      for (const listener of listeners) listener(change)
    },
    record: {
      async read(url: string): Promise<PullRequestReadOutcome> {
        if (!url.includes('/pull/')) return { ok: false, code: 'not_a_pull_request', message: 'no' }
        return reading ? { ok: true, reading } : { ok: false, code: 'unreadable', message: 'gh is not signed in' }
      },
      follow(url: string, holder: string): PullRequestFollowOutcome {
        if (url.includes('gitlab')) return { ok: false, code: 'not_github', message: 'GitHub only' }
        holds.push(holder)
        return { ok: true, url: PR, release: () => void released.push(holder) }
      },
      onReading(listener: (change: PullRequestReadingChange) => void) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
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
  fake.tell({ reading: readingOf('open'), previous: null })
  assert.equal(heard.length, 1, 'the same reading is told once')
  fake.tell({ reading: readingOf('merged'), previous: readingOf('open') })
  assert.equal(heard[1]?.state, 'merged')
  fake.tell({ reading: readingOf('merged', { url: 'https://github.com/acme/app/pull/13' }), previous: null })
  assert.equal(heard.length, 2, 'another pull request is not this watch’s')
  stop()
  stop()
  assert.deepEqual(fake.released, ['ext.board'])
  fake.tell({ reading: readingOf('closed'), previous: readingOf('merged') })
  assert.equal(heard.length, 2)
  assert.throws(
    () => registry.watch('ext.board', { url: 'https://gitlab.com/acme/app/-/merge_requests/3' }, () => {}),
    (error: { code?: string }) => error.code === 'not_github',
  )
})

test('a state that moved between two readings is the pullRequest.state.changed event', () => {
  const fake = fakeRecord(null)
  const events = createExtensionEvents()
  const heard: unknown[] = []
  const stopListening = events.listen('pullRequest.state.changed', (payload) => heard.push(payload))
  const stop = followPullRequestEvents(events, fake.record)
  fake.tell({ reading: readingOf('open'), previous: null })
  fake.tell({ reading: readingOf('open', { title: 'renamed' }), previous: readingOf('open') })
  assert.deepEqual(heard, [], 'a first read and a rename are no change of state')
  fake.tell({ reading: readingOf('merged'), previous: readingOf('open') })
  assert.equal(heard.length, 1)
  assert.deepEqual(heard[0], {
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
    previousState: 'open',
  })
  stop()
  stopListening()
})
