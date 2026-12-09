import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { UsageRow } from '../../shared/modules/activity-service'
import type { UsageSpeedRow } from './usage-aggregate'
import { createPricing } from './usage-pricing'
import { buildUsageReport } from './usage-report'

const HOUR = 3_600_000
const T0 = Date.parse('2026-10-08T09:00:00.000Z')

const row = (partial: Partial<UsageRow> & Pick<UsageRow, 'tokens'>): UsageRow => ({
  day: String(T0),
  providerId: 'claude-agent',
  model: 'm-priced',
  sessionId: 's1',
  requests: 1,
  reportedCostUsd: null,
  ...partial,
})

const pricing = createPricing(
  new Map([['m-priced', { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25, cacheWrite1h: 2 }]]),
  {
    source: 'live',
    fetchedAt: 5,
  },
)

test('rows are priced by model, a reported cost is kept, and an unknown model is unpriced', () => {
  const report = buildUsageReport({
    from: T0,
    to: T0 + 24 * HOUR,
    scannedAt: 9,
    sources: [{ id: 'claude-code', found: 2, error: null }],
    pricing,
    rows: [
      row({ tokens: { input: 2, output: 1, cacheRead: 10, cacheWrite: 4 } }),
      row({ sessionId: 's2', day: String(T0 + HOUR), tokens: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }),
      // OpenCode priced this turn itself.
      row({
        providerId: 'opencode-agent',
        model: 'free-model',
        sessionId: 'o1',
        reportedCostUsd: 0.5,
        tokens: { input: 100, output: 0, cacheRead: 0, cacheWrite: 0 },
      }),
      row({
        providerId: 'codex-agent',
        model: 'gpt-mystery',
        sessionId: 'c1',
        tokens: { input: 7, output: 3, cacheRead: 0, cacheWrite: 0 },
      }),
    ],
  })

  // 2*1 + 1*10 + 10*0.1 + 4*1.25 = 18, plus 1 for the second row.
  const claude = report.agents.find((agent) => agent.id === 'claude-code')!
  assert.equal(claude.costUsd, 19)
  assert.equal(claude.sessions, 2)
  assert.equal(report.agents.find((agent) => agent.id === 'opencode')!.costUsd, 0.5)
  const codex = report.agents.find((agent) => agent.id === 'codex')!
  assert.equal(codex.costUsd, 0)
  assert.equal(codex.unpricedTokens, 10)

  assert.equal(report.totals.costUsd, 19.5)
  assert.equal(report.totals.sessions, 4)
  assert.equal(report.totals.unpricedTokens, 10)
  // Ten cache reads at 0.1 instead of 1.
  assert.ok(Math.abs(report.totals.cacheSavingsUsd - 9) < 1e-9)
  assert.deepEqual(report.totals.tokens, { input: 110, output: 4, cacheRead: 10, cacheWrite: 4 })

  assert.equal(report.models.find((model) => model.model === 'gpt-mystery')!.costUsd, null)
  assert.equal(report.models[0]!.model, 'm-priced', 'the costliest model first')
  assert.deepEqual(report.pricing, { source: 'live', fetchedAt: 5 })

  const claudePoints = report.points.filter((point) => point.agent === 'claude-code')
  assert.deepEqual(
    claudePoints.map((point) => [point.hour, point.costUsd, point.tokens]),
    [
      [T0, 18, 17],
      [T0 + HOUR, 1, 1],
    ],
  )
})

test('a row at a premium speed is priced at that speed, and at the list price where none is listed', () => {
  const tiered = createPricing(
    new Map([
      [
        'm-tiered',
        {
          input: 1,
          output: 10,
          cacheRead: 0.1,
          cacheWrite: 1.25,
          cacheWrite1h: 2,
          fast: { input: 2, output: 20, cacheRead: 0.2, cacheWrite: 2.5, cacheWrite1h: 4 },
        },
      ],
    ]),
    { source: 'live', fetchedAt: 5 },
  )
  const tokens = { input: 1, output: 1, cacheRead: 10, cacheWrite: 0 }
  const report = buildUsageReport({
    from: T0,
    to: T0 + 24 * HOUR,
    scannedAt: 9,
    sources: [],
    pricing: tiered,
    rows: [
      { ...row({ model: 'm-tiered', tokens }) },
      { ...row({ model: 'm-tiered', tokens }), speed: 'fast' },
      // No ultrafast price listed: the list price.
      { ...row({ model: 'm-tiered', tokens }), speed: 'ultrafast' },
    ],
  })
  // 1 + 10 + 1 at the list price, 2 + 20 + 2 fast, and 12 again for ultrafast.
  assert.ok(Math.abs(report.totals.costUsd - 48) < 1e-9, String(report.totals.costUsd))
  assert.equal(report.models.length, 1, 'one row per model, whatever speed it ran at')
  assert.ok(Math.abs(report.models[0]!.costUsd! - 48) < 1e-9)
  // Savings at each speed's own rates: 10*(1-0.1) twice and 10*(2-0.2) once.
  assert.ok(Math.abs(report.totals.cacheSavingsUsd - 36) < 1e-9)
})

test('one-hour cache writes cost their own rate, and a long prompt the price the list charges past its size', () => {
  const base = { input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25, cacheWrite1h: 2 }
  const long = { input: 2, output: 15, cacheRead: 0.2, cacheWrite: 2.5, cacheWrite1h: 4 }
  const pricing = createPricing(new Map([['m-long', { ...base, above: [{ ...long, over: 272 }] }]]), {
    source: 'live',
    fetchedAt: 5,
  })
  const tokens = { input: 1, output: 1, cacheRead: 0, cacheWrite: 4 }
  const cost = (partial: Partial<UsageSpeedRow>): number =>
    buildUsageReport({
      from: T0,
      to: T0 + 24 * HOUR,
      scannedAt: 9,
      sources: [],
      pricing,
      rows: [row({ model: 'm-long', tokens, ...partial })],
    }).totals.costUsd
  // 1 + 10 + 4 writes at 1.25.
  assert.equal(cost({}), 16)
  // Three of the four writes went to the one-hour cache: 1 + 10 + 1.25 + 3 at 2.
  assert.equal(cost({ cacheWrite1h: 3 }), 18.25)
  // A prompt past 200k is not past this model's 272k; one past 272k, or any larger step, is.
  assert.equal(cost({ over: 200 }), 16)
  assert.equal(cost({ over: 272 }), 2 + 15 + 4 * 2.5)
  assert.equal(cost({ over: 512, cacheWrite1h: 4 }), 2 + 15 + 4 * 4)
})

test('the cost is split by the kind of token and by speed, and a reported cost as its list price would split it', () => {
  const pricing = createPricing(
    new Map([
      [
        'm',
        {
          input: 1,
          output: 10,
          cacheRead: 0.1,
          cacheWrite: 1.25,
          cacheWrite1h: 2,
          fast: { input: 2, output: 20, cacheRead: 0.2, cacheWrite: 2.5, cacheWrite1h: 4 },
        },
      ],
    ]),
    { source: 'live', fetchedAt: 5 },
  )
  const report = buildUsageReport({
    from: T0,
    to: T0 + 24 * HOUR,
    scannedAt: 9,
    sources: [],
    pricing,
    rows: [
      // 2 + 10 + 1 + 5 at the list price.
      row({ model: 'm', tokens: { input: 2, output: 1, cacheRead: 10, cacheWrite: 4 } }),
      // 2 input at the fast price.
      { ...row({ model: 'm', tokens: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 } }), speed: 'fast' },
      // The agent's own price, twice what the list would say: 1 input and 10 output become 2 and 20.
      row({ model: 'm', reportedCostUsd: 22, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }),
      // Priced by its agent, with no list price to say how it splits.
      row({ model: 'unlisted', reportedCostUsd: 3, tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }),
    ] as UsageSpeedRow[],
  })
  assert.equal(report.totals.costUsd, 18 + 2 + 22 + 3)
  assert.deepEqual(report.totals.costBySpeed, { standard: 43, fast: 2, ultrafast: 0 })
  assert.deepEqual(report.totals.costByKind, { input: 2 + 2 + 2, output: 10 + 20, cacheRead: 1, cacheWrite: 5 })
})
