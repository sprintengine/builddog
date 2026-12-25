import assert from 'node:assert/strict'
import { test } from 'vitest'

import { createCheckoutSummaryShare } from '../../main/workspace-change-summary'
import type { WorkspaceChangeSummary } from '../../shared/ipc/git'
import { createListedChangeCounts } from './listed-change-counts'

const HOLD_MS = 22_500
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Checkouts whose counts the test sets, the real shared reading over them, and a client that lists on every push. */
function harness(options: { listsOnPush?: boolean } = {}) {
  let clock = 1_000
  const updated = new Map<string, number>()
  const branches = new Map<string, string>()
  const reads: string[] = []
  let pushes = 0
  let gate: Promise<void> = Promise.resolve()
  let failing = false
  const share = createCheckoutSummaryShare(
    async (path): Promise<WorkspaceChangeSummary> => {
      reads.push(path)
      await gate
      if (failing) throw new Error('git did not answer')
      const count = updated.get(path) ?? 0
      return {
        branch: branches.get(path) ?? 'agent/one',
        additions: 0,
        deletions: 0,
        changedFiles: count,
        scope: 'worktree',
        files: { added: 0, updated: count, removed: 0 },
      }
    },
    { now: () => clock },
  )
  const counts = createListedChangeCounts({
    lastKnown: share.lastKnown,
    read: share.read,
    resolve: async (path) => ({ branch: branches.get(path) ?? 'agent/one' }),
    now: () => clock,
  })
  const list = async (paths: string[]): Promise<Array<number | null>> => {
    const found = await Promise.all(paths.map(counts.known))
    counts.readBehind()
    return found.map((summary) => summary?.files?.updated ?? null)
  }
  let shown: Array<number | null> = []
  counts.onMoved(() => {
    pushes += 1
    if (options.listsOnPush) void list([...updated.keys()]).then((found) => (shown = found))
  })
  return {
    share,
    counts,
    list,
    updated,
    branches,
    reads,
    pushes: () => pushes,
    shown: () => shown,
    pass: (ms: number) => void (clock += ms),
    fail: (on: boolean) => void (failing = on),
    /** Hold every read until the returned function is called. */
    hold(): () => void {
      let release = () => {}
      gate = new Promise((resolve) => (release = resolve))
      return release
    },
  }
}

test('the list answers while git is still reading, first with no count and then with the last one known', async () => {
  const h = harness()
  h.updated.set('/a', 3)
  let release = h.hold()
  assert.deepEqual(await h.list(['/a']), [null], 'not known yet, and never a zero')
  assert.equal(h.pushes(), 0)
  release()
  await settle()
  assert.equal(h.pushes(), 1, 'the count is known now')
  assert.deepEqual(await h.list(['/a']), [3])

  h.pass(HOLD_MS)
  h.counts.listMoved()
  h.updated.set('/a', 4)
  release = h.hold()
  assert.deepEqual(await h.list(['/a']), [3], 'the last count known')
  release()
  await settle()
  assert.equal(h.pushes(), 2)
  assert.deepEqual(await h.list(['/a']), [4])
  assert.equal(h.reads.length, 2)
})

test('a round of reads that finds nothing new tells nobody, and one that finds several tells once', async () => {
  const h = harness()
  for (const path of ['/a', '/b', '/c']) h.updated.set(path, 1)
  await h.list(['/a', '/b', '/c'])
  await settle()
  assert.equal(h.pushes(), 1, 'three counts, one push')
  h.pass(HOLD_MS)
  h.counts.listMoved()
  await h.list(['/a', '/b', '/c'])
  await settle()
  assert.equal(h.reads.length, 6, 'read again')
  assert.equal(h.pushes(), 1, 'and none moved')
})

test('the list that a push brings starts no reads, however old the other counts are', async () => {
  const h = harness({ listsOnPush: true })
  h.updated.set('/a', 1)
  h.updated.set('/b', 1)
  await h.list(['/a'])
  await settle()
  await settle()
  // Both are known, and `/b` was read last. Every count moves all the time,
  // as it does while agents work, and is past its hold whenever it is asked for.
  const before = h.reads.length
  h.pass(HOLD_MS)
  h.counts.listMoved()
  h.updated.set('/a', 2)
  await h.list(['/a'])
  h.pass(1_000)
  h.updated.set('/b', 2)
  for (let turn = 0; turn < 10; turn++) await settle()
  assert.deepEqual(h.reads.slice(before), ['/a'], 'the push made the client list both, and `/b` was left alone')
  assert.deepEqual(h.shown(), [2, 1])

  // Something else moves the list, such as a turn that ends: old counts are read again.
  h.counts.listMoved()
  await h.list(['/a', '/b'])
  for (let turn = 0; turn < 10; turn++) await settle()
  assert.deepEqual(h.reads.slice(before), ['/a', '/b'])
  assert.deepEqual(h.shown(), [2, 2])
})

test('a checkout that git says has moved is read again even right after a push', async () => {
  const h = harness()
  h.updated.set('/a', 1)
  await h.list(['/a'])
  await settle()
  h.share.invalidate('/a')
  h.updated.set('/a', 2)
  assert.deepEqual(await h.list(['/a']), [1])
  await settle()
  assert.deepEqual(await h.list(['/a']), [2])
  assert.equal(h.pushes(), 2)
})

test('a worktree that went to another chat never lists the counts of the branch it was on before', async () => {
  const h = harness()
  h.updated.set('/pool-1', 30)
  await h.list(['/pool-1'])
  await settle()
  h.pass(HOLD_MS)
  h.branches.set('/pool-1', 'agent/two')
  h.updated.set('/pool-1', 0)
  assert.deepEqual(await h.list(['/pool-1']), [null])
  await settle()
  assert.deepEqual(await h.list(['/pool-1']), [0], 'read as nothing changed, so it is a fact now')
})

test('a reading that fails leaves the last count standing, tells nobody and is tried again', async () => {
  const h = harness()
  h.updated.set('/a', 5)
  await h.list(['/a'])
  await settle()
  h.pass(HOLD_MS)
  h.counts.listMoved()
  h.fail(true)
  await h.list(['/a'])
  await settle()
  assert.deepEqual(await h.list(['/a']), [5])
  await settle()
  assert.equal(h.pushes(), 1)
  assert.equal(h.reads.length, 3)
})
