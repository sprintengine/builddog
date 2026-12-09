import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import {
  bootstrapInterval,
  compareFiles,
  compareMetric,
  compareSamples,
  floorFor,
  formatTable,
  metricsFileFromSamples,
  readMetricsFile,
  writeMetricsFile,
} from './compare.mjs'

const BOOT = [812, 798, 841, 805, 822, 790, 830]

test('A against A reports the same for every metric', () => {
  const samples = { 'startup.time_to_app_ms': BOOT, 'typeable.box_ms': [210, 205, 220, 199, 214] }
  const results = compareSamples(samples, samples)
  assert.deepEqual(
    results.map((result) => result.verdict),
    ['same', 'same'],
  )
  assert.equal(results[0].difference, 0)
})

test('a clear shift on every sample reports slower', () => {
  const later = BOOT.map((value) => value + 200)
  const [result] = compareSamples({ 'startup.time_to_app_ms': BOOT }, { 'startup.time_to_app_ms': later })
  assert.equal(result.verdict, 'slower')
  assert.equal(result.difference, 200)
  assert.ok(result.interval[0] > 0, `the interval ${result.interval} should exclude zero`)
})

test('the same shift the other way reports faster', () => {
  const earlier = BOOT.map((value) => value - 200)
  assert.equal(compareMetric('startup.time_to_app_ms', BOOT, earlier).verdict, 'faster')
})

test('a shift that clears the interval but not the relative threshold is the same', () => {
  // 60 ms on 800 is past the floor but only 7.5 percent.
  const later = BOOT.map((value) => value + 60)
  const result = compareMetric('startup.time_to_app_ms', BOOT, later)
  assert.ok(result.interval[0] > 0)
  assert.equal(result.verdict, 'same')
})

test('a shift that clears the relative threshold but not the floor is the same', () => {
  // 20 ms on 100 is 20 percent, but under the 40 ms floor for startup phases.
  const fast = [100, 102, 98, 101, 99]
  const result = compareMetric(
    'startup.paint_ms',
    fast,
    fast.map((value) => value + 20),
  )
  assert.ok(result.interval[0] > 0)
  assert.equal(result.verdict, 'same')
  assert.equal(
    compareMetric(
      'startup.paint_ms',
      fast,
      fast.map((value) => value + 20),
      { floors: { 'startup.': 10 } },
    ).verdict,
    'slower',
  )
})

test('noise that overlaps zero is the same even when the medians differ', () => {
  const result = compareMetric('typeable.box_ms', [200, 400, 210, 390], [250, 450, 205, 395])
  assert.ok(result.interval[0] < 0 && result.interval[1] > 0)
  assert.equal(result.verdict, 'same')
})

test('fewer than two samples a side shows the change and says not enough runs', () => {
  const result = compareMetric('startup.time_to_app_ms', [800], [1200, 1210])
  assert.equal(result.verdict, 'not enough runs')
  assert.equal(result.difference, 405)
  assert.equal(result.interval, null)
  const [missing] = compareSamples({}, { 'typeable.box_ms': [1, 2] })
  assert.equal(missing.verdict, 'not enough runs')
  assert.equal(missing.medianA, null)
})

test('the bootstrap is seeded, so the same samples give the same interval', () => {
  const later = BOOT.map((value, index) => value + 30 + index)
  assert.deepEqual(bootstrapInterval(BOOT, later, { seed: 7 }), bootstrapInterval(BOOT, later, { seed: 7 }))
})

test('the longest matching prefix sets the floor, and other names take the default', () => {
  const floors = { 'startup.': 40, 'startup.paint': 5 }
  assert.equal(floorFor('startup.paint_ms', floors, 1), 5)
  assert.equal(floorFor('startup.reveal_ms', floors, 1), 40)
  assert.equal(floorFor('memory.server_mb', floors, 1), 1)
})

test('a metrics file round-trips, and its samples are what compare', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perf-compare-'))
  const units = { 'startup.time_to_app_ms': 'ms' }
  const a = metricsFileFromSamples({ commit: 'a'.repeat(40), samples: { 'startup.time_to_app_ms': BOOT }, units })
  const b = metricsFileFromSamples({
    commit: null,
    samples: { 'startup.time_to_app_ms': BOOT.map((value) => value + 200) },
    units,
    extra: { ab: { suite: ['startup'], rounds: 7 } },
  })
  assert.deepEqual(a.metrics, { 'startup.time_to_app_ms': { value: 812, unit: 'ms' } })
  writeMetricsFile(join(dir, 'a.json'), a)
  writeMetricsFile(join(dir, 'b.json'), b)
  const readBack = readMetricsFile(join(dir, 'b.json'))
  assert.deepEqual(readBack, b)
  const [result] = compareFiles(readMetricsFile(join(dir, 'a.json')), readBack)
  assert.equal(result.verdict, 'slower')
  assert.equal(result.unit, 'ms')
  assert.match(formatTable([result]), /startup\.time_to_app_ms\s+ms\s+812\s+1012\s+\+200\s+\+24\.6%.*slower/)
})

test('a file without samples compares as one run on each side', () => {
  const single = { schema: 1, commit: null, metrics: { 'typeable.box_ms': { value: 210, unit: 'ms' } } }
  const [result] = compareFiles(single, single)
  assert.equal(result.verdict, 'not enough runs')
})

test('a file that breaks the shared shape is refused with the reason', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perf-compare-'))
  const bad = (data) => {
    const path = join(dir, 'bad.json')
    writeFileSync(path, JSON.stringify(data))
    return () => readMetricsFile(path)
  }
  assert.throws(bad({ schema: 2, commit: null, metrics: {} }), /"schema": 1/)
  assert.throws(bad({ schema: 1, commit: null, metrics: { x: { value: 1, unit: 's' } } }), /unit/)
  assert.throws(bad({ schema: 1, commit: null, metrics: { x: { value: '1', unit: 'ms' } } }), /numeric/)
  assert.throws(bad({ schema: 1, commit: null, metrics: {}, samples: { x: [1, 'two'] } }), /not numbers/)
})
