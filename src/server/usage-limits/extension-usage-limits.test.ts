import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'

import { createUsageLimitsStore } from '../../main/usage-limits/store'
import { alive, startWorkerHarness, type WorkerHarness } from '../../../tests/extension-workers'
import { setUsageReading, usageLimitsProviderFixture } from '../../../tests/usage-limits-provider'
import { createExtensionUsageLimits } from './extension-usage-limits'

// Usage limits through a real worker process: the fixture provider is
// installed and approved, BuildDog calls its `read` method, and what it
// answers is the store's reading of each runtime that it covers. Its timers
// run on a clock that the test moves.

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const T0 = Date.UTC(2026, 11, 18, 9, 0, 0)

let harness: WorkerHarness | null = null
afterEach(async () => {
  await harness?.close()
  harness = null
})

function manualClock() {
  let now = T0
  const timers = new Map<number, { at: number; run: () => void }>()
  let next = 0
  return {
    now: () => now,
    setTimeout: (run: () => void, ms: number) => {
      next += 1
      timers.set(next, { at: now + ms, run })
      return next
    },
    clearTimeout: (handle: unknown) => {
      timers.delete(handle as number)
    },
    /** Move time on, and run every timer that comes due. */
    advance(ms: number) {
      now += ms
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue
        timers.delete(id)
        timer.run()
      }
    },
    /** How long until the next timer, or null when none is set. */
    nextIn: () => (timers.size === 0 ? null : Math.min(...[...timers.values()].map((timer) => timer.at)) - now),
  }
}

async function until(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const reading = (claudeUsed: number) => ({
  result: {
    limits: [
      {
        runtime: 'claude-code',
        plan: 'Team budget',
        windows: [
          { id: 'daily', label: 'Daily tokens', usedPercent: claudeUsed, resetsAt: T0 + 15 * HOUR, durationMs: DAY },
        ],
      },
    ],
  },
})

function serve(options: { refreshSeconds?: number } = {}) {
  const answerFile = join(realpathSync(mkdtempSync(join(tmpdir(), 'usage-provider-'))), 'answer.json')
  setUsageReading(answerFile, reading(62))
  harness = startWorkerHarness([usageLimitsProviderFixture(answerFile, options)])
  const current = harness
  const store = createUsageLimitsStore({ now: () => clock.now() })
  const clock = manualClock()
  const log: string[] = []
  const limits = createExtensionUsageLimits({
    plan: () => current.plan,
    kernel: () => current.load.kernel,
    running: (extensionId) => current.workers.status(extensionId)?.state !== 'stopped',
    store,
    log: (message) => log.push(message),
    clock,
  })
  const claudeUsed = () =>
    store.state().snapshots.find((snapshot) => snapshot.provider === 'claude')?.windows[0]?.usedPercent
  return { answerFile, store, clock, log, limits, claudeUsed, harness: current }
}

test("the provider's reading is the runtime's usage limits, and a full window holds it back", async () => {
  const { store, limits, claudeUsed } = serve()
  limits.recheck()
  await until(() => claudeUsed() === 62, 'the first reading')
  const claude = store.state().snapshots.find((snapshot) => snapshot.provider === 'claude')!
  expect(claude.plan).toBe('Team budget')
  expect(claude.windows).toEqual([
    expect.objectContaining({
      id: 'daily',
      label: 'Daily tokens',
      usedPercent: 62,
      durationMs: DAY,
      status: 'allowed',
    }),
  ])
  // It covers Codex too, but has no reading of it now.
  expect(store.state().snapshots.map((snapshot) => snapshot.provider)).toEqual(['claude'])
  expect(store.rateLimit('claude').limited).toBe(false)
  limits.stop()
  expect(store.state().snapshots).toEqual([])
})

test('the reading is read again after the refresh, and a failure keeps the last one and tries again sooner', async () => {
  const { answerFile, clock, log, limits, claudeUsed } = serve({ refreshSeconds: 600 })
  limits.recheck()
  await until(() => claudeUsed() === 62, 'the first reading')
  await until(() => clock.nextIn() !== null, 'the next read to be set')
  expect(clock.nextIn()).toBe(600_000)

  setUsageReading(answerFile, { fail: 'The quota service is down.' })
  clock.advance(600_000)
  await until(() => log.length > 0, 'the failure to be logged')
  expect(log[0]).toContain('The quota service is down.')
  expect(claudeUsed()).toBe(62)
  await until(() => clock.nextIn() !== null, 'the retry to be set')
  expect(clock.nextIn()).toBe(60_000)

  // An answer that BuildDog does not take is said in the log, and changes nothing.
  setUsageReading(answerFile, { result: { limits: [{ runtime: 'claude-code', windows: [{ id: 'Daily!' }] }] } })
  clock.advance(60_000)
  await until(() => log.length > 1, 'the refused answer to be logged')
  expect(log[1]).toContain('limits[0].windows[0].id')
  expect(claudeUsed()).toBe(62)

  setUsageReading(answerFile, reading(100))
  await until(() => clock.nextIn() !== null, 'the retry to be set')
  clock.advance(60_000)
  await until(() => claudeUsed() === 100, 'the full reading')
  limits.stop()
})

test('a provider whose permission is taken away gives no reading, and the CLI readings show again', async () => {
  const { store, limits, claudeUsed, harness: current } = serve()
  store.noteWindows('claude', [{ id: 'five_hour', label: 'Session (5h)', usedPercent: 20, resetsAt: T0 + HOUR }])
  limits.recheck()
  await until(() => claudeUsed() === 62, 'the first reading')
  const pid = current.workers.status('local.usage-fixture')?.pid
  expect(pid).toBeDefined()
  current.revoke('local.usage-fixture')
  limits.recheck()
  expect(store.state().snapshots[0]!.windows.map((window) => window.id)).toEqual(['five_hour'])
  limits.stop()
  // A revoked worker is no longer the harness's to close, so the test waits
  // for it to exit: otherwise it writes its log after this file's temp
  // folder is gone, and the run fails for the folder that it leaves.
  await until(() => !alive(pid), 'its process to exit')
})
