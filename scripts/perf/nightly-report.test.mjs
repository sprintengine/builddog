import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

import { metricsFileFromSamples } from './compare.mjs'
import {
  calibrationMarkdown,
  compareLink,
  issuePlan,
  judge,
  normaliseCeilings,
  summaryMarkdown,
} from './nightly-report.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'nightly-report.mjs')
const TONIGHT = 'b'.repeat(40)
const LAST_NIGHT = 'a'.repeat(40)
const CONTEXT = {
  repository: 'acme/app',
  serverUrl: 'https://github.com',
  runUrl: 'https://github.com/acme/app/actions/runs/1',
}

function countsFile(metrics) {
  return { schema: 1, commit: TONIGHT, metrics }
}

function counts({ launchValue = 100, wireValue = 10 } = {}) {
  return {
    launch: {
      file: countsFile({ 'launch.main.eager_bytes': { value: launchValue, unit: 'bytes' } }),
      ceilings: { 'launch.main.eager_bytes': 120 },
    },
    wire: {
      file: countsFile({ 'wire.list_50.calls': { value: wireValue, unit: 'count' } }),
      ceilings: { 'wire.list_50.calls': 10 },
    },
  }
}

const BOOT = [812, 798, 841, 805]

function abFiles({ later = BOOT, suites = ['startup'], bMetrics = true } = {}) {
  const make = (commit, values) =>
    metricsFileFromSamples({
      commit,
      samples: { 'startup.time_to_app_ms': values },
      units: { 'startup.time_to_app_ms': 'ms' },
      extra: { ab: { suite: suites, rounds: values.length, runs: 3 } },
    })
  const b = make(TONIGHT, later)
  if (!bMetrics) {
    b.metrics = {}
    b.samples = {}
  }
  return { a: make(LAST_NIGHT, BOOT), b }
}

test('a night within every ceiling and with no slower timing is clean', () => {
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts(), ab: abFiles() })
  assert.equal(report.status, 'clean')
  assert.deepEqual(report.problems, [])
  assert.match(summaryMarkdown(report, CONTEXT), /Nightly performance: clean/)
  assert.deepEqual(issuePlan(report, null, CONTEXT), { action: 'none' })
  const close = issuePlan(report, 7, CONTEXT)
  assert.equal(close.action, 'close')
  assert.equal(close.issue, 7)
})

test('a count above its ceiling is a regression that names the figure, its ceiling and its value', () => {
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts({ wireValue: 12 }), ab: abFiles() })
  assert.equal(report.status, 'regression')
  const plan = issuePlan(report, null, CONTEXT)
  assert.equal(plan.action, 'open')
  assert.equal(plan.label, 'performance')
  assert.match(plan.body, /wire\.list_50\.calls went above its ceiling of 10 count: it is 12 count tonight/)
  assert.match(plan.body, new RegExp(`https://github.com/acme/app/compare/${LAST_NIGHT}\\.\\.\\.${TONIGHT}`))
})

test('a count without a ceiling is a regression too', () => {
  const night = counts()
  night.launch.ceilings = {}
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: night, ab: abFiles() })
  assert.equal(report.status, 'regression')
  assert.match(issuePlan(report, null, CONTEXT).body, /launch\.main\.eager_bytes is 100 bytes and has no ceiling/)
})

test('with timings switched off, a possibly slower timing goes to the summary and never to the issue', () => {
  const ab = abFiles({ later: BOOT.map((value) => value + 400) })
  const withCount = judge({
    tonight: TONIGHT,
    lastNight: LAST_NIGHT,
    counts: counts({ wireValue: 12 }),
    ab,
    timingsCalibrated: false,
  })
  assert.equal(withCount.status, 'regression')
  assert.match(summaryMarkdown(withCount, CONTEXT), /\| possibly slower \|/)
  const plan = issuePlan(withCount, 3, CONTEXT)
  assert.equal(plan.action, 'comment')
  assert.match(plan.body, /Counts above their ceilings\. These are certain[^]*wire\.list_50\.calls went above/)
  assert.doesNotMatch(plan.body, /time_to_app_ms/)

  const timingsOnly = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts(), ab, timingsCalibrated: false })
  assert.equal(timingsOnly.status, 'possible regression')
  assert.match(summaryMarkdown(timingsOnly, CONTEXT), /POSSIBLE REGRESSION in the timings/)
  assert.deepEqual(issuePlan(timingsOnly, null, CONTEXT), { action: 'none' })
  const close = issuePlan(timingsOnly, 5, CONTEXT)
  assert.equal(close.action, 'close')
  assert.equal(close.issue, 5)
  assert.match(close.body, /found nothing certain/)
})

test('a timing that last night measured and tonight lacks makes the night incomplete, naming it', () => {
  const ab = abFiles()
  ab.a.metrics['startup.reveal_ms'] = { value: 30, unit: 'ms' }
  ab.a.samples['startup.reveal_ms'] = [30, 31, 29, 30]
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts(), ab })
  assert.equal(report.status, 'incomplete')
  assert.match(report.problems.join(' '), /startup\.reveal_ms was measured on last night's commit but not on tonight's/)
})

test("a failed check on tonight's side is a certain regression that is named in the issue", () => {
  const ab = abFiles()
  ab.b.ab.failures = [
    { round: 2, suite: 'typeable', code: 1, message: 'keystrokes were lost: the composer holds "ref"' },
  ]
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts(), ab })
  assert.equal(report.status, 'regression')
  const plan = issuePlan(report, null, CONTEXT)
  assert.equal(plan.action, 'open')
  assert.match(
    plan.body,
    /Checks that failed\. These are certain:[^]*The typeable suite's check failed on tonight's commit in round 2: keystrokes were lost/,
  )
  assert.match(summaryMarkdown(report, CONTEXT), /Checks that failed/)
})

test('a slower timing is a regression', () => {
  const ab = abFiles({ later: BOOT.map((value) => value + 400) })
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts(), ab, timingsCalibrated: true })
  assert.equal(report.status, 'regression')
  assert.match(issuePlan(report, null, CONTEXT).body, /startup\.time_to_app_ms is slower:/)
})

test('a calibration shows the spread of a commit against itself and counts its misfires', () => {
  const same = calibrationMarkdown(abFiles())
  assert.equal(same.complete, true)
  assert.deepEqual(same.misfires, [])
  assert.match(same.markdown, /0 of 1 metrics were called slower or faster/)
  assert.match(
    same.markdown,
    /\| startup\.time_to_app_ms \| 808\.5 ms \| 808\.5 ms \| 0 ms[^|]*\|[^|]*\| 798 to 841 \|/,
  )

  const misfire = calibrationMarkdown(abFiles({ later: BOOT.map((value) => value + 400) }))
  assert.equal(misfire.misfires.length, 1)

  assert.equal(calibrationMarkdown({ error: 'a.json was not written' }).complete, false)
  assert.equal(calibrationMarkdown(abFiles({ bMetrics: false })).complete, false)
})

test('a missing metrics file makes the night incomplete, and the issue says so', () => {
  const night = counts()
  night.wire = { error: '/tmp/wire.json was not written' }
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: night, ab: abFiles() })
  assert.equal(report.status, 'incomplete')
  assert.match(report.problems[0], /wire figures are missing: \/tmp\/wire\.json was not written/)
  assert.match(summaryMarkdown(report, CONTEXT), /Nightly performance: INCOMPLETE/)
  const plan = issuePlan(report, null, CONTEXT)
  assert.equal(plan.action, 'open')
  assert.match(plan.body, /is INCOMPLETE/)
})

test('an incomplete night is never clean, even when everything that it did measure passed', () => {
  const report = judge({
    tonight: TONIGHT,
    lastNight: LAST_NIGHT,
    counts: counts(),
    ab: { error: 'a.json was not written' },
  })
  assert.equal(report.status, 'incomplete')
  assert.notEqual(issuePlan(report, 4, CONTEXT).action, 'close')
})

test('a suite with no timings on one side makes the night incomplete', () => {
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts(), ab: abFiles({ bMetrics: false }) })
  assert.equal(report.status, 'incomplete')
  assert.match(report.problems.join(' '), /startup suite produced no timings on side B/)
})

test('a figures file with no figures makes the night incomplete', () => {
  const night = counts()
  night.launch.file = countsFile({})
  const report = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: night, ab: abFiles() })
  assert.equal(report.status, 'incomplete')
})

test('timings skipped on purpose are not a problem, and the summary says why', () => {
  const report = judge({
    tonight: TONIGHT,
    lastNight: TONIGHT,
    counts: counts(),
    ab: null,
    skipTimings: 'last night measured the same commit.',
  })
  assert.equal(report.status, 'clean')
  assert.match(summaryMarkdown(report, CONTEXT), /The timings were not compared: last night measured the same commit\./)
})

function memoryFile(metrics = { 'memory.main_mb': { value: 212.5, unit: 'mb' } }) {
  return { schema: 1, commit: TONIGHT, metrics, memory: { idleSeconds: 90, runs: 1 } }
}

test('the memory figures are reported in the summary and never make a regression', () => {
  const report = judge({
    tonight: TONIGHT,
    lastNight: LAST_NIGHT,
    counts: counts(),
    memory: { file: memoryFile() },
    ab: abFiles(),
  })
  assert.equal(report.status, 'clean')
  assert.deepEqual(report.memory, { idleSeconds: 90, rows: [{ name: 'memory.main_mb', value: 212.5, unit: 'mb' }] })
  const summary = summaryMarkdown(report, CONTEXT)
  assert.match(summary, /\| Memory after 90 idle seconds \| Tonight \|/)
  assert.match(summary, /\| memory\.main_mb \| 212\.5 mb \|/)
})

test('a missing or empty memory file makes the night incomplete, and a run without memory is unchanged', () => {
  const missing = judge({
    tonight: TONIGHT,
    lastNight: LAST_NIGHT,
    counts: counts(),
    memory: { error: '/tmp/memory.json was not written' },
    ab: abFiles(),
  })
  assert.equal(missing.status, 'incomplete')
  assert.match(missing.problems.join(' '), /memory figures are missing: \/tmp\/memory\.json was not written/)

  const empty = judge({
    tonight: TONIGHT,
    lastNight: LAST_NIGHT,
    counts: counts(),
    memory: { file: memoryFile({}) },
    ab: abFiles(),
  })
  assert.equal(empty.status, 'incomplete')

  const without = judge({ tonight: TONIGHT, lastNight: LAST_NIGHT, counts: counts(), ab: abFiles() })
  assert.equal(without.status, 'clean')
  assert.equal(without.memory, null)
})

test('both shapes of ceilings file read the same', () => {
  assert.deepEqual(normaliseCeilings({ 'launch.x': 5 }), { 'launch.x': 5 })
  assert.deepEqual(normaliseCeilings({ schema: 1, ceilings: { 'wire.x': { value: 5, unit: 'count' } } }), {
    'wire.x': 5,
  })
})

test('the compare link is built from the repository that it is given', () => {
  assert.equal(
    compareLink({ repository: 'acme/app', lastNight: 'abc', tonight: 'def' }),
    'https://github.com/acme/app/compare/abc...def',
  )
  assert.equal(compareLink({ repository: 'acme/app', lastNight: null, tonight: 'def' }), null)
})

test('a dry run prints what it would post, calls nothing, and exits 1 when the night is incomplete', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightly-report-'))
  const launchCeilings = join(dir, 'launch-ceilings.json')
  writeFileSync(launchCeilings, JSON.stringify({ 'launch.main.eager_bytes': 120 }))
  const launch = join(dir, 'launch.json')
  writeFileSync(launch, JSON.stringify(countsFile({ 'launch.main.eager_bytes': { value: 100, unit: 'bytes' } })))
  const abDir = join(dir, 'ab')
  mkdirSync(abDir)
  const { a, b } = abFiles()
  writeFileSync(join(abDir, 'a.json'), JSON.stringify(a))
  writeFileSync(join(abDir, 'b.json'), JSON.stringify(b))

  const run = spawnSync(
    process.execPath,
    [
      SCRIPT,
      '--dry-run',
      '--tonight',
      TONIGHT,
      '--last-night',
      LAST_NIGHT,
      '--repository',
      'acme/app',
      '--launch-size',
      launch,
      '--launch-size-ceilings',
      launchCeilings,
      '--wire',
      join(dir, 'wire.json'),
      '--ab',
      abDir,
      '--out',
      join(dir, 'nightly.json'),
    ],
    // No `gh` on the PATH: a dry run that tried to call it would fail.
    { encoding: 'utf8', env: { PATH: dirname(process.execPath) } },
  )
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stdout, /Nightly performance: INCOMPLETE/)
  assert.match(
    run.stdout,
    /Would open an issue titled "Nightly performance check found a problem", labelled performance/,
  )
  assert.match(run.stdout, /wire figures are missing/)
  // The workflow always names a memory file, so a run that is not given one is missing it.
  assert.match(run.stdout, /memory figures are missing: no file was given/)
})
