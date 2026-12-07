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
  EXTENSION_READ_WINDOW_MS,
  EXTENSION_READS_PER_WINDOW,
  MAX_HOLD_COUNT_PER_HOLDER,
  MAX_HOLDS_PER_HOLDER,
  MAX_QUEUED_EXTENSION_READS,
  UNREADABLE_HOLD_MS,
  WATCH_MAX_AGE_MS,
  type PullRequestReading,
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
  return {
    record,
    reads,
    askedChecks,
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
  const { record, reads } = await setUp()
  const heard: PullRequestReading[] = []
  const hold = record.follow(`${PR}/files`, 'ext.board', (reading) => heard.push(reading))
  assert.ok(hold.ok)
  assert.equal(hold.url, PR)
  await record.flush()
  assert.deepEqual(reads, [PR])
  assert.deepEqual(record.watchedUrls(), [PR], 'held, it is on the watch though it was opened long ago')
  assert.equal(heard.length, 1, 'the hold hears its first read')
  assert.deepEqual(heard[0]!.checks, { passed: 1, failed: 0, pending: 2 })
  assert.deepEqual(record.forWorkspace(CHAT.workspaceId), [], 'it is no chat’s and no workspace’s')

  hold.release()
  assert.deepEqual(record.watchedUrls(), [], 'let go, nothing reads it')
  hold.release()
})

test('a hold hears a reading that moves, and not one that does not', async () => {
  const { record, answer } = await setUp()
  const heard: PullRequestReading[] = []
  const hold = record.follow(PR, 'ext.board', (reading) => heard.push(reading))
  assert.ok(hold.ok)
  await record.flush()
  await record.refresh(PR)
  assert.equal(heard.length, 1, 'the same reading again is no change')

  answer({ checkCounts: { passed: 3, failed: 0, pending: 0 } })
  await record.refresh(PR)
  assert.equal(heard.length, 2, 'checks that moved are a change')

  answer({ state: 'merged', endedAt: NOW + 5_000 })
  await record.refresh(PR)
  assert.equal(heard.length, 3)
  assert.equal(heard[2]!.entry.state, 'merged')
  assert.equal(heard[2]!.entry.endedAt, NOW + 5_000)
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
  const { record, advance } = await setUp()
  const holds = []
  // Each new pull request's first read is paid for, so the holds are taken
  // across two of the budget's windows.
  for (let n = 1; n <= MAX_HOLDS_PER_HOLDER; n += 1) {
    if (n === EXTENSION_READS_PER_WINDOW) advance(EXTENSION_READ_WINDOW_MS)
    holds.push(record.follow(pr(n), 'ext.board'))
  }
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

test('with every pull request that no chat opened held, a watch of a new one is refused, before and after the stored rows are read', async () => {
  const { record, reads } = await setUp({ limits: { unowned: 2 } })
  assert.ok(record.follow(pr(1), 'ext.a').ok)
  assert.ok(record.follow(pr(2), 'ext.a').ok)
  const early = record.follow(pr(3), 'ext.b')
  assert.equal(!early.ok && early.code, 'limit_reached', 'the holds still waiting for the stored rows are counted')
  await record.flush()
  const before = reads.length
  const late = record.follow(pr(3), 'ext.b')
  assert.equal(!late.ok && late.code, 'limit_reached')
  assert.ok(record.follow(pr(1), 'ext.b').ok, 'one that is kept already can still be held')
  await record.flush()
  assert.equal(reads.length, before, 'and nothing more is read')
  assert.ok(!record.watchedUrls().includes(pr(3)))
  const refused = await record.read(pr(4), 'ext.b')
  assert.equal(!refused.ok && refused.code, 'limit_reached')
})

test('a watch’s first read is paid from the read budget, so watching and letting go in a loop is refused', async () => {
  const { record, reads } = await setUp()
  await record.whenLoaded()
  for (let n = 1; n <= EXTENSION_READS_PER_WINDOW; n += 1) {
    const hold = record.follow(pr(n), 'ext.board')
    assert.ok(hold.ok)
    hold.release()
  }
  const spent = record.follow(pr(500), 'ext.board')
  assert.equal(!spent.ok && spent.code, 'limit_reached')
  const read = await record.read(pr(501), 'ext.board')
  assert.equal(!read.ok && read.code, 'limit_reached', '`get` pays from the same budget')
  const again = record.follow(pr(1), 'ext.board')
  assert.ok(again.ok, 'one read already costs nothing')
  await record.flush()
  assert.ok(reads.length <= EXTENSION_READS_PER_WINDOW)
  again.release()
})

test('a second hold on a pull request whose first read is under way pays nothing', async () => {
  const { record, reads } = await setUp()
  await record.whenLoaded()
  const holds = Array.from({ length: EXTENSION_READS_PER_WINDOW + 5 }, () => record.follow(pr(1), 'ext.board'))
  assert.ok(holds.every((hold) => hold.ok))
  await record.flush()
  assert.deepEqual(reads, [pr(1)])
  assert.ok(record.follow(pr(2), 'ext.board').ok, 'the budget is still there')
})

test('a chat’s held pull request that leaves the table makes room among the ones no chat opened, under their cap', async () => {
  const { record, answer, advance } = await setUp({ limits: { pullRequests: 1, unowned: 1 } })
  answer({ openedAt: NOW - 60_000 })
  const kept = await record.read(pr(9), 'ext.board')
  assert.ok(kept.ok)
  const first = 'https://github.com/acme/app/pull/1'
  await record.noteOpened(CHAT, { url: first })
  const hold = record.follow(first, 'ext.board')
  assert.ok(hold.ok)
  await record.flush()
  advance(1_000)
  await record.noteOpened(CHAT, { url: 'https://github.com/acme/app/pull/2' })
  await record.flush()
  assert.ok(record.watchedUrls().includes(first), 'the hold still reads it')
  // The unheld one was dropped to make room. It is not kept, and with the held
  // one filling the cap, there is no room to read it again.
  const gone = await record.read(pr(9))
  assert.equal(!gone.ok && gone.code, 'limit_reached')
  hold.release()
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
