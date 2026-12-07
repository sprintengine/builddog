// The record's holds and reads for extensions: a pull request no chat opened
// is read on the record's watch while something holds it, kept out of the
// table, and dropped from the watch when let go; a reading that moves is told
// once; a chat claiming a held pull request keeps what was read of it.
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import { testDatabaseAt } from '../../../tests/studio-database'

import type { PullRequestStateRead } from '../../main/github/branch-pull-request'
import {
  createPullRequestRecord,
  EXTENSION_READS_PER_WINDOW,
  MAX_HOLD_COUNT_PER_HOLDER,
  MAX_HOLDS_PER_HOLDER,
  MAX_QUEUED_EXTENSION_READS,
  UNREADABLE_HOLD_MS,
  WATCH_MAX_AGE_MS,
  type PullRequestReadingChange,
  type PullRequestRecordOptions,
} from './pull-request-record'

const NOW = Date.parse('2026-12-01T10:00:00.000Z')
const PR = 'https://github.com/acme/app/pull/77'
const CHAT = { workspaceId: 'ws-1', agentId: 'agent-1' }

type StateRead = Extract<PullRequestStateRead, { settled: true }>

async function setUp(extra: Partial<PullRequestRecordOptions> = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'sprintengine-pr-follow-'))
  let nowMs = NOW
  const timers = new Map<number, () => void>()
  const delays = new Map<number, number>()
  let seq = 1
  // While set, every read waits for it: a test that fills a queue.
  let gate: Promise<void> | null = null
  let openGate: () => void = () => {}
  const reads: string[] = []
  /** Whether each read asked for the checks, in order. */
  const askedChecks: boolean[] = []
  let answer: StateRead | PullRequestStateRead = {
    settled: true,
    state: 'open',
    isDraft: false,
    stateAt: NOW,
    headRefName: 'feat/board',
    title: 'feat: a board',
    openedAt: NOW - WATCH_MAX_AGE_MS * 2,
    number: 77,
    checkCounts: { passed: 1, failed: 0, pending: 2 },
  }
  const database = testDatabaseAt(dataDir)
  const options: PullRequestRecordOptions = {
    database,
    reads: {
      readPullRequestState: async (url, _deps, ask) => {
        reads.push(url)
        askedChecks.push(ask?.checks === true)
        if (gate) await gate
        return answer.settled ? { ...answer, stateAt: nowMs } : answer
      },
      readPullRequestWatch: async () => ({ settled: false, reason: 'gh-failed' }),
      readRateLimitReset: async () => null,
    },
    now: () => nowMs,
    timers: {
      setTimeout: (handler, ms) => {
        const id = seq++
        timers.set(id, handler)
        delays.set(id, ms)
        return id
      },
      clearTimeout: (handle) => void timers.delete(handle as number),
    },
    random: () => 0.5,
    logWarning: () => undefined,
    ...extra,
  }
  const record = createPullRequestRecord(options)
  const changes: PullRequestReadingChange[] = []
  record.onReading((change) => changes.push(change))
  return {
    record,
    reads,
    askedChecks,
    changes,
    database,
    dataDir,
    options,
    answer: (next: Partial<StateRead> | PullRequestStateRead) => {
      answer = 'settled' in next && next.settled === false ? next : { ...(answer as StateRead), ...next }
    },
    advance: (ms: number) => void (nowMs += ms),
    /** Run the timers that were set for exactly `ms`. */
    fireTimersOf: (ms: number) => {
      for (const [id, handler] of [...timers])
        if (delays.get(id) === ms) {
          timers.delete(id)
          handler()
        }
    },
    holdReads: () => {
      gate = new Promise<void>((resolve) => (openGate = resolve))
    },
    letReadsGo: () => {
      gate = null
      openGate()
    },
  }
}

test('a held pull request no chat opened is read, watched however old it is, and let go', async () => {
  const { record, reads, changes } = await setUp()
  const hold = record.follow(`${PR}/files`, 'ext.board')
  assert.ok(hold.ok)
  assert.equal(hold.url, PR)
  await record.flush()
  assert.deepEqual(reads, [PR])
  assert.deepEqual(record.watchedUrls(), [PR], 'held, it is on the watch though it was opened long ago')
  assert.equal(changes.length, 1)
  assert.equal(changes[0]!.previous, null, 'its first read is no change from anything')
  assert.deepEqual(changes[0]!.reading.checks, { passed: 1, failed: 0, pending: 2 })
  assert.deepEqual(record.forWorkspace(CHAT.workspaceId), [], 'it is no chat’s and no workspace’s')

  hold.release()
  assert.deepEqual(record.watchedUrls(), [], 'let go, nothing reads it')
  hold.release()
})

test('a reading that moves is told with what it was, and one that does not is not', async () => {
  const { record, changes, answer } = await setUp()
  const hold = record.follow(PR, 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  await record.refresh(PR)
  assert.equal(changes.length, 1, 'the same reading again is no change')

  answer({ checkCounts: { passed: 3, failed: 0, pending: 0 } })
  await record.refresh(PR)
  assert.equal(changes.length, 2, 'checks that moved are a change')
  assert.equal(changes[1]!.previous?.entry.state, 'open')

  answer({ state: 'merged', endedAt: NOW + 5_000 })
  await record.refresh(PR)
  assert.equal(changes.length, 3)
  assert.equal(changes[2]!.previous?.entry.state, 'open')
  assert.equal(changes[2]!.reading.entry.state, 'merged')
  assert.equal(changes[2]!.reading.entry.endedAt, NOW + 5_000)
  assert.deepEqual(record.watchedUrls(), [], 'merged, it leaves the watch though it is still held')
  hold.release()
})

test('a pull request held for an extension is not written to the table', async () => {
  const { record, options } = await setUp()
  const hold = record.follow(PR, 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  await record.noteOpened(CHAT, { url: 'https://github.com/acme/app/pull/78' })
  await record.flush()
  record.dispose()

  const reopened = createPullRequestRecord({ ...options, reads: { ...options.reads } })
  await reopened.whenLoaded()
  const read = await reopened.read(PR)
  assert.ok(read.ok, 'it can be read again')
  assert.deepEqual(
    reopened.forWorkspace(CHAT.workspaceId).map((entry) => entry.url),
    ['https://github.com/acme/app/pull/78'],
  )
  reopened.dispose()
})

test('a chat that says it opened a held pull request claims it, keeping what was read', async () => {
  const { record } = await setUp()
  const hold = record.follow(PR, 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  const claimed = await record.noteOpened(CHAT, { url: PR })
  assert.ok(claimed.ok)
  assert.equal(claimed.recorded, true)
  assert.equal(claimed.pullRequest.title, 'feat: a board')
  assert.ok(claimed.pullRequest.stateAt > 0)
  assert.deepEqual(
    record.forConversation(CHAT).map((entry) => entry.url),
    [PR],
  )
})

test('read answers what the record holds, reads what it never read, and refuses what it cannot read', async () => {
  const { record, reads, answer, advance } = await setUp()
  assert.deepEqual(await record.read('https://example.com/not-a-pull-request'), {
    ok: false,
    code: 'not_a_pull_request',
    message: 'That is not a pull request URL this app can read.',
  })
  const gitlab = await record.read('https://gitlab.com/acme/app/-/merge_requests/3')
  assert.equal(gitlab.ok, false)
  assert.equal(!gitlab.ok && gitlab.code, 'not_github')

  const first = await record.read(PR)
  assert.ok(first.ok)
  assert.equal(first.reading.entry.title, 'feat: a board')
  assert.deepEqual(record.watchedUrls(), [], 'a read alone puts nothing on the watch')
  await record.read(PR)
  assert.equal(reads.length, 1, 'read again inside a minute, it answers what it holds')
  advance(61_000)
  await record.read(PR)
  assert.equal(reads.length, 2, 'stale and on no watch, it is read again')

  answer({ settled: false, reason: 'gh-missing' })
  const unreadable = await record.read('https://github.com/acme/app/pull/90')
  assert.equal(unreadable.ok, false)
  assert.equal(!unreadable.ok && unreadable.code, 'unreadable')
})

test('a hold made before the stored record is read waits for it, so a chat’s stored pull request is not hidden', async () => {
  const first = await setUp()
  first.answer({ openedAt: NOW - 60_000 })
  await first.record.noteOpened(CHAT, { url: PR })
  await first.record.flush()
  first.record.dispose()

  const record = createPullRequestRecord({ ...first.options, reads: { ...first.options.reads } })
  const hold = record.follow(PR, 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  assert.deepEqual(
    record.forConversation(CHAT).map((entry) => entry.url),
    [PR],
  )
  hold.release()
  assert.deepEqual(record.watchedUrls(), [PR], 'the chat’s own pull request stays on the watch')
  record.dispose()
})

test('a chat’s own pull request is read without its checks, and one an extension reads or holds with them', async () => {
  const { record, askedChecks, answer } = await setUp()
  answer({ openedAt: NOW - 60_000 })
  await record.noteOpened(CHAT, { url: PR })
  await record.flush()
  assert.deepEqual(askedChecks, [false], 'the sidebar’s read does not list the runs')
  const other = 'https://github.com/acme/app/pull/78'
  await record.read(other)
  const hold = record.follow('https://github.com/acme/app/pull/79', 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  assert.deepEqual(askedChecks, [false, true, true])
  hold.release()
})

test('the pull requests that no chat opened never push a chat’s pull request out of the table', async () => {
  const { record, answer, advance } = await setUp({ limits: { pullRequests: 2, unowned: 3 } })
  answer({ openedAt: NOW - 60_000 })
  await record.noteOpened(CHAT, { url: 'https://github.com/acme/app/pull/1' })
  advance(1_000)
  await record.noteOpened(CHAT, { url: 'https://github.com/acme/app/pull/2' })
  const holds = [10, 11, 12].map((n) => record.follow(`https://github.com/acme/app/pull/${n}`, 'ext.board'))
  await record.flush()
  assert.deepEqual(
    record
      .forConversation(CHAT)
      .map((entry) => entry.url)
      .sort(),
    ['https://github.com/acme/app/pull/1', 'https://github.com/acme/app/pull/2'],
    'held pull requests are not counted against the chats’ allowance',
  )
  for (const hold of holds) if (hold.ok) hold.release()
})

test('a chat’s pull request that an extension holds when its turn to go comes stays held, as no chat’s', async () => {
  const { record, answer, advance } = await setUp({ limits: { pullRequests: 1 } })
  answer({ openedAt: NOW - 60_000 })
  const first = 'https://github.com/acme/app/pull/1'
  await record.noteOpened(CHAT, { url: first })
  await record.flush()
  const hold = record.follow(first, 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  advance(1_000)
  await record.noteOpened(CHAT, { url: 'https://github.com/acme/app/pull/2' })
  await record.flush()
  assert.deepEqual(
    record.forConversation(CHAT).map((entry) => entry.url),
    ['https://github.com/acme/app/pull/2'],
  )
  assert.ok(record.watchedUrls().includes(first), 'the hold still reads it')
  const read = await record.read(first)
  assert.ok(read.ok)
  assert.equal(read.reading.entry.openedByAgentId, undefined)
  hold.release()
})

const pr = (n: number) => `https://github.com/acme/app/pull/${n}`

test('one extension holds at most so many pull requests, a repeated watch counted, and is refused past it', async () => {
  const { record } = await setUp()
  const holds = []
  for (let n = 1; n <= MAX_HOLDS_PER_HOLDER; n += 1) holds.push(record.follow(pr(n), 'ext.board'))
  assert.ok(holds.every((hold) => hold.ok))
  const over = record.follow(pr(1000), 'ext.board')
  assert.equal(!over.ok && over.code, 'limit_reached')
  assert.ok(record.follow(pr(1000), 'ext.other').ok, 'another extension has its own allowance')
  // The same pull requests again are counted too, up to the total.
  let again = 0
  while (record.follow(pr(1), 'ext.board').ok) again += 1
  assert.equal(again, MAX_HOLD_COUNT_PER_HOLDER - MAX_HOLDS_PER_HOLDER)
  const first = holds[1]!
  assert.ok(first.ok)
  first.release()
  assert.ok(record.follow(pr(1000), 'ext.board').ok, 'a hold let go makes room')
  await record.flush()
})

test('with every pull request that no chat opened held, a new one is neither held nor read', async () => {
  const { record, reads } = await setUp({ limits: { unowned: 2 } })
  record.follow(pr(1), 'ext.a')
  record.follow(pr(2), 'ext.a')
  await record.flush()
  const before = reads.length
  record.follow(pr(3), 'ext.b')
  await record.flush()
  assert.equal(reads.length, before, 'nothing is read for a hold that found no room')
  assert.ok(!record.watchedUrls().includes(pr(3)))
  const refused = await record.read(pr(4), 'ext.b')
  assert.equal(!refused.ok && refused.code, 'limit_reached')
})

test('an extension’s reads of GitHub are held to a budget, and a reading kept answers past it', async () => {
  const { record, reads, advance } = await setUp()
  for (let n = 1; n <= EXTENSION_READS_PER_WINDOW; n += 1) assert.ok((await record.read(pr(n), 'ext.board')).ok)
  assert.equal(reads.length, EXTENSION_READS_PER_WINDOW)
  const spent = await record.read(pr(500), 'ext.board')
  assert.equal(!spent.ok && spent.code, 'limit_reached')
  advance(2 * 60_000)
  const kept = await record.read(pr(1), 'ext.board')
  assert.ok(kept.ok, 'a stale reading is answered as it stands')
  assert.equal(reads.length, EXTENSION_READS_PER_WINDOW, 'and nothing more is asked')
  assert.ok((await record.read(pr(500), 'ext.other')).ok, 'another extension has its own budget')
  advance(10 * 60_000)
  assert.ok((await record.read(pr(500), 'ext.board')).ok, 'the budget comes back')
})

test('an extension’s reads wait in a short queue, one at a time, and are refused when it is full', async () => {
  const { record, reads, holdReads, letReadsGo } = await setUp()
  await record.whenLoaded()
  holdReads()
  const pending = Array.from({ length: MAX_QUEUED_EXTENSION_READS }, (_, n) => record.read(pr(n + 1), 'ext.board'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(reads.length, 1, 'one extension read at a time, so the chats keep the other slots')
  const full = await record.read(pr(100), 'ext.board')
  assert.equal(!full.ok && full.code, 'limit_reached')
  letReadsGo()
  const answered = await Promise.all(pending)
  assert.ok(answered.every((outcome) => outcome.ok))
})

test('a pull request that cannot be read is remembered, and a hold on it leaves the sweeps for a while', async () => {
  const { record, reads, answer, fireTimersOf } = await setUp()
  answer({ settled: false, reason: 'bad-output' })
  const first = await record.read(pr(404), 'ext.board')
  assert.equal(!first.ok && first.code, 'unreadable')
  const again = await record.read(pr(404), 'ext.board')
  assert.equal(!again.ok && again.code, 'unreadable')
  assert.equal(reads.length, 1, 'remembered, not asked again')

  const hold = record.follow(pr(405), 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  assert.ok(!record.watchedUrls().includes(pr(405)), 'a made-up URL is not read on every sweep')
  answer({
    settled: true,
    state: 'open',
    isDraft: false,
    stateAt: NOW,
    headRefName: 'feat/board',
    title: 'feat: a board',
    openedAt: NOW,
    number: 405,
  })
  fireTimersOf(UNREADABLE_HOLD_MS)
  assert.ok(record.watchedUrls().includes(pr(405)), 'after a while it is tried again')
  hold.release()
})

test('releaseHolder lets go of every hold an extension has and drops its listeners, and a late release does nothing', async () => {
  const { record, answer } = await setUp()
  const heard: string[] = []
  const first = record.follow(pr(1), 'ext.board', (reading) => heard.push(reading.entry.state))
  const second = record.follow(pr(2), 'ext.board')
  const theirs = record.follow(pr(2), 'ext.other')
  assert.ok(first.ok && second.ok && theirs.ok)
  await record.flush()
  assert.deepEqual(heard, ['open'], 'a hold hears where its pull request stands')
  assert.deepEqual(record.watchedUrls().sort(), [pr(1), pr(2)])

  record.releaseHolder('ext.board')
  assert.deepEqual(record.watchedUrls(), [pr(2)], 'another extension’s hold stays')
  answer({ state: 'merged', endedAt: NOW })
  await record.refresh(pr(1))
  assert.deepEqual(heard, ['open'], 'a released listener hears nothing')
  // The worker's own stop, refused or late, finds nothing to let go.
  first.release()
  answer({ state: 'open' })
  const fresh = record.follow(pr(3), 'ext.board')
  assert.ok(fresh.ok)
  second.release()
  await record.flush()
  assert.ok(record.watchedUrls().includes(pr(3)), 'a late release of an old hold does not let go of a new one')
  fresh.release()
  theirs.release()
})
