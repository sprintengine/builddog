import assert from 'node:assert/strict'
import { test } from 'vitest'

import { healthSummary } from './healthSummary'
import type { MetricsSample } from './metricsHistoryStore'

const MB = 1024 * 1024
const sample = (second: number, over: Partial<MetricsSample> = {}): MetricsSample => ({
  sampledAt: second * 1000,
  rendererCpuPercent: 4,
  rendererRssBytes: 0,
  mainCpuPercent: 1,
  mainRssBytes: 0,
  gpuRssBytes: 0,
  childRssBytes: 0,
  totalRssBytes: 900 * MB,
  rendererHeapUsedBytes: null,
  rendererHeapTotalBytes: null,
  systemMemory: null,
  ...over,
})
const over = (seconds: number, make: (second: number) => Partial<MetricsSample>) =>
  Array.from({ length: seconds + 1 }, (_, second) => sample(second, make(second)))
const state = (history: MetricsSample[], id: string, forgottenTerminals = 0) =>
  healthSummary({ history, runningTerminals: 2, forgottenTerminals }).find((finding) => finding.id === id)?.state

test('growth is not judged before a minute has been watched', () => {
  // Hundreds of megabytes in three seconds: what opening the page itself does.
  assert.equal(
    state(
      over(3, (second) => ({ totalRssBytes: (900 + second * 200) * MB })),
      'growth',
    ),
    'measuring',
  )
})

test('memory that keeps rising is said, one jump and a slow drift are not', () => {
  assert.equal(
    state(
      over(61, (second) => ({ totalRssBytes: (900 + second * 5) * MB })),
      'growth',
    ),
    'attention',
  )
  assert.equal(
    state(
      over(61, (second) => ({ totalRssBytes: (second < 5 ? 900 : 1400) * MB })),
      'growth',
    ),
    'fine',
  )
  assert.equal(
    state(
      over(61, (second) => ({ totalRssBytes: (900 + second * 0.2) * MB })),
      'growth',
    ),
    'fine',
  )
})

test('a busy processor has to last', () => {
  assert.equal(
    state(
      over(20, (second) => ({ rendererCpuPercent: second === 20 ? 150 : 5 })),
      'processor',
    ),
    'fine',
  )
  assert.equal(
    state(
      over(20, () => ({ rendererCpuPercent: 150 })),
      'processor',
    ),
    'attention',
  )
})

test('forgotten terminals are worth a look', () => {
  assert.equal(state([sample(0)], 'terminals'), 'fine')
  assert.equal(state([sample(0)], 'terminals', 1), 'attention')
})
