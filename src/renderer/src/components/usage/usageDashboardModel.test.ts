import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { UsageReport, UsageReportMachine } from '../../../../shared/usage-report'
import {
  monotonePath,
  niceScale,
  periodIndex,
  usageCostParts,
  usageMachineLine,
  usagePeriodCosts,
  usagePeriodRows,
  usageSeries,
  usageShortcut,
  usageWindow,
  type UsageKeyPress,
} from './usageDashboardModel'

const HOUR = 3_600_000

test('the past 24h is the 24 whole hours up to this one', () => {
  const now = Date.parse('2026-10-10T15:42:00Z')
  const window = usageWindow('24h', now)
  assert.equal(window.unit, 'hour')
  assert.equal(window.periods.length, 24)
  assert.equal(window.periods.at(-1), Date.parse('2026-10-10T15:00:00Z'))
  assert.equal(window.from, Date.parse('2026-10-09T16:00:00Z'))
  assert.equal(window.to, now)
})

test('a range of days is that many local calendar days, today included, each starting at midnight', () => {
  const now = new Date(2026, 9, 10, 15, 42).getTime()
  const window = usageWindow('7d', now)
  assert.equal(window.unit, 'day')
  assert.equal(window.periods.length, 7)
  assert.equal(window.from, new Date(2026, 9, 4).getTime())
  for (const start of window.periods) {
    const date = new Date(start)
    assert.equal(date.getHours() + date.getMinutes(), 0)
  }
  assert.equal(usageWindow('90d', now).periods.length, 90)
})

test('periodIndex finds the period an instant falls in', () => {
  const periods = [0, 10, 20]
  assert.equal(periodIndex(periods, -1), -1)
  assert.equal(periodIndex(periods, 0), 0)
  assert.equal(periodIndex(periods, 19), 1)
  assert.equal(periodIndex(periods, 500), 2)
})

const report = (points: UsageReport['points']): UsageReport => ({
  from: 0,
  to: 0,
  scannedAt: null,
  pricing: { source: 'bundled', fetchedAt: null },
  totals: {
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    costUsd: 0,
    cacheSavingsUsd: 0,
    sessions: 0,
    requests: 0,
    unpricedTokens: 0,
  },
  agents: [
    {
      id: 'claude-code',
      sessions: 1,
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      costUsd: 0,
      unpricedTokens: 0,
    },
  ],
  models: [],
  points,
  sources: [],
  machines: [],
  sharedSessions: 0,
})

test('hourly points fold into the periods they fall in, per agent', () => {
  const window = { from: 0, to: 3 * HOUR, unit: 'hour' as const, periods: [0, HOUR, 2 * HOUR] }
  const data = report([
    { hour: 0, agent: 'claude-code', tokens: 10, costUsd: 1 },
    { hour: 2 * HOUR, agent: 'claude-code', tokens: 5, costUsd: 2 },
    { hour: 2 * HOUR, agent: 'codex', tokens: 7, costUsd: 0.5 },
  ])
  const cost = usageSeries(data, window, 'cost')
  assert.deepEqual(
    cost.map((entry) => [entry.agent, entry.values, entry.total]),
    [
      ['claude-code', [1, 0, 2], 3],
      ['codex', [0, 0, 0.5], 0.5],
    ],
  )
  assert.deepEqual(usageSeries(data, window, 'tokens')[0]!.values, [10, 0, 5])
  const rows = usagePeriodRows(data, window)
  assert.deepEqual(
    rows.map((row) => [row.start, row.costUsd, row.tokens, row.byAgent.length]),
    [
      [2 * HOUR, 2.5, 12, 2],
      [0, 1, 10, 1],
    ],
    'newest first, empty periods left out',
  )
})

test('each period’s cost, every agent together, oldest first, with empty periods kept', () => {
  const window = { from: 0, to: 3 * HOUR, unit: 'hour' as const, periods: [0, HOUR, 2 * HOUR] }
  const data = report([
    { hour: -HOUR, agent: 'claude-code', tokens: 1, costUsd: 99 },
    { hour: 0, agent: 'claude-code', tokens: 10, costUsd: 1 },
    { hour: 2 * HOUR, agent: 'claude-code', tokens: 5, costUsd: 2 },
    { hour: 2 * HOUR, agent: 'codex', tokens: 7, costUsd: 0.5 },
  ])
  assert.deepEqual(usagePeriodCosts(data, window), [1, 0, 2.5], 'a point before the window is not counted')
})

test('niceScale tops the axis at a round number at or above the max', () => {
  assert.deepEqual(niceScale(912, 2), { top: 1000, step: 500 })
  assert.deepEqual(niceScale(1100, 2), { top: 1200, step: 600 })
  assert.deepEqual(niceScale(2.9e9, 3), { top: 3e9, step: 1e9 })
  assert.deepEqual(niceScale(0, 2), { top: 1, step: 0.5 })
  assert.ok(niceScale(0.03, 2).top >= 0.03)
})

test('the curve passes through every point and never dips below a zero baseline', () => {
  const points: Array<[number, number]> = [
    [0, 100],
    [10, 100],
    [20, 0],
    [30, 100],
    [40, 100],
  ]
  const d = monotonePath(points)
  assert.ok(d.startsWith('M0,100'))
  for (const [x, y] of points.slice(1)) assert.ok(d.includes(` ${x},${y}`), `passes through ${x},${y}`)
  // Every control point stays within the y range of the points (y=0 top … 100 baseline).
  const numbers = d.match(/-?\d+(\.\d+)?/g)!.map(Number)
  const ys = numbers.filter((_, index) => index % 2 === 1)
  assert.ok(Math.max(...ys) <= 100 && Math.min(...ys) >= 0)
  assert.equal(monotonePath([]), '')
  assert.equal(monotonePath([[5, 5]]), 'M5,5')
})

test('each machine says where its figures came from, and why one is not counted', () => {
  const machine = (partial: Partial<UsageReportMachine>): UsageReportMachine => ({
    id: 'mini',
    label: 'mac-mini',
    kind: 'mini',
    color: 'teal',
    status: 'ok',
    scanning: false,
    scannedAt: 1,
    fetchedAt: 2,
    detail: null,
    costUsd: 0,
    tokens: 0,
    sessions: 0,
    ...partial,
  })
  const at = (value: number) => `t${value}`
  const line = (partial: Partial<UsageReportMachine>, asking = false) => {
    const said = usageMachineLine(machine(partial), asking, at)
    return [said.text, said.tone, said.pending]
  }
  assert.deepEqual(line({ status: 'local' }), ['This machine', 'muted', false])
  assert.deepEqual(line({}), ['Logs read t1', 'muted', false])
  assert.deepEqual(line({ scanning: true }), ['Reading its logs…', 'muted', true])
  assert.deepEqual(line({ status: 'cached' }), ['Offline, figures from t2', 'warn', false])
  assert.deepEqual(line({ status: 'cached' }, true), ['Asking… (figures from t2)', 'muted', true])
  assert.deepEqual(line({ status: 'offline', fetchedAt: null }), ['Offline, no figures yet', 'warn', false])
  assert.deepEqual(line({ status: 'offline' }, true), ['Asking…', 'muted', true])
  assert.deepEqual(line({ status: 'unsupported' }), ['Update BuildDog on mac-mini to include its usage', 'warn', false])
  assert.deepEqual(line({ status: 'unauthorized' }), ['This device isn’t allowed to see its usage', 'warn', false])
  assert.deepEqual(line({ status: 'cached', notAllowed: true, detail: 'Acme has turned it off.' }, true), [
    'Acme has turned it off.',
    'warn',
    false,
  ])
  assert.deepEqual(line({ status: 'error' }), ['Couldn’t load its usage', 'warn', false])
})

test('the cost splits by kind, dearest first, and by speed only when more than one was used', () => {
  const report = (costBySpeed: { standard: number; fast: number; ultrafast: number }) =>
    ({
      totals: { costByKind: { input: 1, output: 30, cacheRead: 12, cacheWrite: 0 }, costBySpeed },
    }) as unknown as UsageReport
  const mixed = usageCostParts(report({ standard: 40, fast: 3, ultrafast: 0 }))
  assert.deepEqual(
    mixed.kinds.map((part) => [part.label, part.costUsd]),
    [
      ['Output', 30],
      ['Cached input', 12],
      ['Uncached input', 1],
    ],
  )
  assert.deepEqual(
    mixed.speeds.map((part) => part.label),
    ['Standard', 'Fast'],
  )
  assert.deepEqual(usageCostParts(report({ standard: 43, fast: 0, ultrafast: 0 })).speeds, [])
  // A report from a BuildDog that does not split its cost.
  assert.deepEqual(usageCostParts({ totals: {} } as unknown as UsageReport), { kinds: [], speeds: [] })
})

const press = (key: string, code: string, mods: Partial<Omit<UsageKeyPress, 'key' | 'code'>> = {}): UsageKeyPress => ({
  key,
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
})

test('C, T and L alone pick the views, and any modifier leaves them to the rest of the app', () => {
  assert.deepEqual(usageShortcut(press('c', 'KeyC'), true), { view: 'cost' })
  assert.deepEqual(usageShortcut(press('t', 'KeyT'), false), { view: 'tokens' })
  assert.deepEqual(usageShortcut(press('L', 'KeyL'), true), { view: 'limits' })
  assert.equal(usageShortcut(press('c', 'KeyC', { metaKey: true }), true), null)
  assert.equal(usageShortcut(press('x', 'KeyX'), true), null)
})

test('Primary+Shift with 1 and 2 picks the two shorter ranges on every platform', () => {
  assert.deepEqual(usageShortcut(press('!', 'Digit1', { metaKey: true, shiftKey: true }), true), { range: '24h' })
  assert.deepEqual(usageShortcut(press('@', 'Digit2', { ctrlKey: true, shiftKey: true }), false), { range: '7d' })
  assert.equal(usageShortcut(press('!', 'Digit1', { ctrlKey: true, shiftKey: true }), true), null)
})

test('the two longer ranges are on Primary+Shift off a Mac and on Cmd+Option on a Mac', () => {
  assert.deepEqual(usageShortcut(press('#', 'Digit3', { ctrlKey: true, shiftKey: true }), false), { range: '30d' })
  assert.deepEqual(usageShortcut(press('$', 'Digit4', { ctrlKey: true, shiftKey: true }), false), { range: '90d' })
  assert.deepEqual(usageShortcut(press('£', 'Digit3', { metaKey: true, altKey: true }), true), { range: '30d' })
  assert.deepEqual(usageShortcut(press('¢', 'Digit4', { metaKey: true, altKey: true }), true), { range: '90d' })
  // Cmd+Shift+3 and 4 stay the system's screenshot keys.
  assert.equal(usageShortcut(press('#', 'Digit3', { metaKey: true, shiftKey: true }), true), null)
  assert.equal(usageShortcut(press('2', 'Digit2', { metaKey: true }), true), null)
})
