import { expect, test, vi } from 'vitest'

import { setMachinePolicyForTests } from '../../server/policy/machine-policy'
import { USAGE_LIMITS_READ_EVERY_MS, claudeUsageUpdates, createUsageLimitsRefresher, usageLimitReads } from './refresh'
import { createUsageLimitsStore } from './store'

const MINUTE = 60_000

function setup() {
  let now = 1_000 * MINUTE
  const store = createUsageLimitsStore({ now: () => now })
  const codex = vi.fn(async () => [{ id: 'codex:primary', usedPercent: 60 }])
  const claude = vi.fn(async () => [{ id: 'five_hour', usedPercent: 10 }])
  const look = createUsageLimitsRefresher({ store, read: { codex, claude }, now: () => now })
  return { store, codex, claude, look, pass: (ms: number) => (now += ms) }
}

test('an old reading is read again when somebody looks, once however often they look', async () => {
  const f = setup()
  f.store.noteWindows('codex', [{ id: 'codex:primary', usedPercent: 20 }])
  f.look()
  await Promise.resolve()
  expect(f.codex).not.toHaveBeenCalled()
  f.pass(USAGE_LIMITS_READ_EVERY_MS + 1)
  for (let i = 0; i < 5; i += 1) f.look()
  await vi.waitFor(() => expect(f.store.state().snapshots[0]?.windows[0]?.usedPercent).toBe(60))
  f.look()
  expect(f.codex).toHaveBeenCalledTimes(1)
  // Claude never reported here, so its CLI is not started.
  expect(f.claude).not.toHaveBeenCalled()
})

test('a CLI that does not answer leaves the old reading, and is not asked again at once', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const f = setup()
  f.store.noteWindows('claude', [{ id: 'five_hour', usedPercent: 20 }])
  f.claude.mockRejectedValue(new Error('no answer'))
  f.pass(USAGE_LIMITS_READ_EVERY_MS + 1)
  f.look()
  await vi.waitFor(() => expect(warn).toHaveBeenCalled())
  f.pass(MINUTE)
  f.look()
  expect(f.claude).toHaveBeenCalledTimes(1)
  expect(f.store.state().snapshots[0]?.windows[0]?.usedPercent).toBe(20)
  warn.mockRestore()
})

test('an account on a key, and a reading that an extension gives, are never asked for', () => {
  const f = setup()
  f.store.noteBilling('codex', 'api')
  f.store.noteProvided('claude', { source: 'acme/budget', windows: [{ id: 'month', usedPercent: 5 }] })
  f.pass(USAGE_LIMITS_READ_EVERY_MS + 1)
  expect(f.store.readableBefore('codex', Infinity)).toBe(false)
  expect(f.store.readableBefore('claude', Infinity)).toBe(false)
})

test('Claude Code’s answer is read as percents and reset times, and an unknown shape as nothing', () => {
  const resets = '2030-01-01T10:00:00.000Z'
  expect(
    claudeUsageUpdates({
      rate_limits: {
        five_hour: { utilization: 42, resets_at: resets },
        seven_day: { utilization: 7.5, resets_at: null },
        seven_day_opus: null,
        something_new: { utilization: 3 },
      },
    }),
  ).toMatchObject([
    { id: 'five_hour', usedPercent: 42, resetsAt: Date.parse(resets) },
    { id: 'seven_day', usedPercent: 7.5 },
  ])
  expect(claudeUsageUpdates(undefined)).toEqual([])
})

test('a CLI that the managed policy refuses is not started to say where the limits stand', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['cursor'] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    // A reading looks these up before it finds and starts the CLI.
    const runtimes = vi.fn(() => ({}))
    const read = usageLimitReads(runtimes)
    expect(await read.claude()).toEqual([])
    expect(await read.codex()).toEqual([])
    expect(runtimes).not.toHaveBeenCalled()
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})
