#!/usr/bin/env node
// Startup measurement harness. Launches the built app N times with the
// boot timeline switched on, parses the read-out each launch prints, and reports
// the median per phase — so a change to what boot loads can be judged by what it
// costs on the wall clock rather than by how many kilobytes it adds.
//
//   node scripts/measure-startup.mjs                     # 5 runs, fresh profile each
//   node scripts/measure-startup.mjs --runs 3 --profile reuse
//   node scripts/measure-startup.mjs --json reports/startup.json
//   node scripts/measure-startup.mjs --compile-cache      # V8 code-cache verdict
//   node scripts/measure-startup.mjs --root ../other-checkout --metrics startup-metrics.json
//
// `--root` measures another checkout's build with this copy of the harness, so
// that an older commit that lacks this script can still be measured; it runs
// that checkout's own Electron where it has one. `--metrics` writes the medians
// of the phases in the metrics file shape that the perf scripts share
// (scripts/perf/compare.mjs), as `startup.<phase>_ms`; `--json` keeps its own
// fuller shape for the readers that already use it.
//
// Requires a build (`npx electron-vite build`): this measures the shipped
// bundle, not the dev server.
//
// Profiles: `fresh` gives every run its own empty userData directory (the
// first-launch path); `reuse` shares one across runs (the returning-user path).
// Neither can purge the OS page cache, so run 1 of a `fresh` series after a
// build is the closest thing to a cold start this harness can produce — the
// numbers say which is which rather than pretending.
//
// The `server-start` span runs from the fork of the server's utility process to
// its ready message. The server keeps a V8 compile cache in the profile, so a
// `fresh` profile times every server start with a cold cache, which is what the
// A/B runner and the nightly measure. A `reuse` profile times run 1 cold and
// the later runs with the cache that the earlier runs left, so its median is
// the warm case once there are three runs or more. The output says which case
// it measured.

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { rendererLaunch } from './perf/launch-size.mjs'
import { gitCommit, writeMetricsFile } from './perf/compare.mjs'
import { electronBinary, launchEnv, MOCK_KEYCHAIN } from './perf/launch-env.mjs'

// The app can still be writing to its profile for a moment after it has
// closed, which made a single attempt fail now and then with ENOTEMPTY.
const REMOVE_PROFILE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const RUN_TIMEOUT_MS = 60_000

const args = parseArgs(process.argv.slice(2))
// The checkout whose build is measured; this script's own unless --root names another.
const APP_ROOT = args.root ? resolve(args.root) : ROOT

function parseArgs(argv) {
  const parsed = { runs: 5, profile: 'fresh', json: null, metrics: null, root: null, compileCache: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--compile-cache') parsed.compileCache = true
    else if (arg === '--runs') parsed.runs = Number(argv[++i])
    else if (arg === '--profile') parsed.profile = argv[++i]
    else if (arg === '--json') parsed.json = argv[++i]
    else if (arg === '--metrics') parsed.metrics = argv[++i]
    else if (arg === '--root') parsed.root = argv[++i]
    else fail(`unknown argument: ${arg}`)
  }
  if (!Number.isInteger(parsed.runs) || parsed.runs < 1) fail('--runs must be a positive integer')
  if (parsed.profile !== 'fresh' && parsed.profile !== 'reuse') fail('--profile must be fresh or reuse')
  return parsed
}

function fail(message) {
  console.error(`[measure-startup] ${message}`)
  process.exit(1)
}

/**
 * The renderer's entry chunk and the size of its whole boot graph, as
 * scripts/perf/launch-size.mjs reads them out of `out/renderer/index.html`.
 * `eagerTotalKb` is that whole set, reported beside the timings for context;
 * the compile timing below stays on the entry alone, because that is the one
 * file it makes sense to compile in isolation.
 */
function eagerChunk() {
  try {
    const launch = rendererLaunch(join(APP_ROOT, 'out/renderer'))
    return { ...launch.entry, eagerTotalKb: Math.round(launch.eagerBytes / 1024) }
  } catch (error) {
    fail(error.message)
  }
}

async function reportStartup() {
  const chunk = eagerChunk()
  console.log(
    `[measure-startup] ${args.runs} run(s), ${args.profile} profile — eager chunk ${chunk.file} ` +
      `(${Math.round(chunk.size / 1024)} KB of a ${chunk.eagerTotalKb} KB boot graph)`,
  )
  console.log(`[measure-startup] ${serverCacheCase(args.profile, args.runs)}`)

  const sharedProfile = args.profile === 'reuse' ? mkdtempSync(join(tmpdir(), 'sprintengine-startup-')) : null
  const runs = []
  try {
    for (let index = 0; index < args.runs; index += 1) {
      const profileDir = sharedProfile ?? mkdtempSync(join(tmpdir(), 'sprintengine-startup-'))
      try {
        const report = await launchOnce(profileDir)
        runs.push(report)
        const revealMs = span(report, 'time-to-app')
        const serverMs = span(report, 'server-start')
        console.log(
          `  run ${index + 1}: ${revealMs === null ? '—' : `${revealMs} ms`} to app on screen` +
            `${serverMs === null ? '' : `, server ready ${serverMs} ms after its fork`}` +
            `${report.complete ? '' : ` (incomplete: ${report.missing.join(', ')})`}`,
        )
      } finally {
        if (!sharedProfile) rmSync(profileDir, REMOVE_PROFILE)
      }
    }
  } finally {
    if (sharedProfile) rmSync(sharedProfile, REMOVE_PROFILE)
  }

  const summary = summarize(runs, chunk)
  printSummary(summary)
  if (args.json) {
    // `resolve`, not `join`: an absolute --json path must land where it says.
    const target = resolve(ROOT, args.json)
    writeFileSync(target, `${JSON.stringify({ summary, runs }, null, 2)}\n`)
    console.log(`[measure-startup] wrote ${target}`)
  }
  if (args.metrics) {
    const target = resolve(ROOT, args.metrics)
    writeMetricsFile(target, metricsFile(summary))
    console.log(`[measure-startup] wrote ${target}`)
  }
}

// The median of each span, named `startup.<phase>_ms`. The spans are the
// phases; the marks are offsets that the spans are made from, so they would
// only count the same time twice.
function metricsFile(summary) {
  const metrics = {}
  for (const entry of summary.spans) {
    if (typeof entry.medianMs !== 'number') continue
    metrics[`startup.${entry.id.replaceAll('-', '_')}_ms`] = { value: entry.medianMs, unit: 'ms' }
  }
  return { schema: 1, commit: gitCommit(APP_ROOT), metrics }
}

function launchOnce(profileDir) {
  const electron = electronBinary(APP_ROOT)

  return new Promise((resolve, reject) => {
    const child = spawn(electron, [MOCK_KEYCHAIN, APP_ROOT], {
      env: launchEnv(profileDir),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let settled = false
    let closed = false
    let buffer = ''
    child.on('close', () => {
      closed = true
    })

    const finish = (error, report) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (closed) {
        if (error) reject(error)
        else resolve(report)
        return
      }
      // The measured boot is over; the app has nothing else to tell us. SIGTERM
      // lets `before-quit` drain, SIGKILL is the backstop for a wedged shutdown.
      // Resolve only once the process is gone: the profile directory is deleted
      // next, and a still-running app writes into it.
      child.kill('SIGTERM')
      const killTimer = setTimeout(() => child.kill('SIGKILL'), 5_000)
      child.on('close', () => {
        clearTimeout(killTimer)
        if (error) reject(error)
        else resolve(report)
      })
    }

    const timer = setTimeout(
      () => finish(new Error(`no timeline within ${RUN_TIMEOUT_MS} ms — is this build instrumented?`)),
      RUN_TIMEOUT_MS,
    )

    const onChunk = (data) => {
      buffer += data.toString()
      const match = buffer.match(/\[startup-timeline-json\] (\{.*\})/)
      if (!match) return
      try {
        finish(null, JSON.parse(match[1]))
      } catch (error) {
        finish(error)
      }
    }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.on('error', (error) => finish(error))
    child.on('exit', (code) => {
      if (!settled) finish(new Error(`app exited (code ${code}) before reporting a timeline`))
    })
  })
}

// Which state of the server's compile cache the `server-start` span measured.
function serverCacheCase(profile, runs) {
  if (profile === 'fresh') return 'server start is timed with a cold compile cache on every run (fresh profile).'
  if (runs < 3) {
    return 'server start: run 1 has a cold compile cache and later runs a warm one, so a median of fewer than three runs mixes the two.'
  }
  return 'server start: run 1 has a cold compile cache and later runs a warm one, so the median is the warm case.'
}

function span(report, id) {
  return report.spans.find((entry) => entry.id === id)?.ms ?? null
}

function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
  return Math.round(value * 10) / 10
}

function summarize(runs, chunk) {
  const rowIds = [...new Set(runs.flatMap((run) => run.rows.map((row) => row.id)))]
  const spanIds = [...new Set(runs.flatMap((run) => run.spans.map((entry) => entry.id)))]
  const label = (id) => runs.flatMap((run) => [...run.rows, ...run.spans]).find((entry) => entry.id === id)?.label ?? id
  const pick = (id, key, source) =>
    runs.map((run) => run[source].find((entry) => entry.id === id)?.[key]).filter((value) => typeof value === 'number')

  return {
    runs: runs.length,
    profile: args.profile,
    // Carried into the summary (and the --json file) rather than left on the
    // per-run lines: a median over runs that never finished a phase must not
    // read as a clean series to someone skimming the table.
    incompleteRuns: runs.filter((run) => !run.complete).length,
    missingMarks: [...new Set(runs.flatMap((run) => run.missing))],
    eagerChunk: { file: chunk.file, kb: Math.round(chunk.size / 1024), eagerTotalKb: chunk.eagerTotalKb },
    marks: rowIds.map((id) => {
      const offsets = pick(id, 'offsetMs', 'rows')
      return {
        id,
        label: label(id),
        medianMs: median(offsets),
        minMs: Math.min(...offsets),
        maxMs: Math.max(...offsets),
      }
    }),
    spans: spanIds.map((id) => {
      const values = pick(id, 'ms', 'spans')
      return { id, label: label(id), medianMs: median(values), minMs: Math.min(...values), maxMs: Math.max(...values) }
    }),
  }
}

function printSummary(summary) {
  const width = (rows) => rows.reduce((max, row) => Math.max(max, `${row.medianMs}`.length), 0)
  console.log(`\n  phase offsets from process start (median of ${summary.runs}, min–max)`)
  const markWidth = width(summary.marks)
  for (const mark of summary.marks) {
    console.log(`  ${`${mark.medianMs}`.padStart(markWidth)} ms  ${mark.label}  [${mark.minMs}–${mark.maxMs}]`)
  }
  console.log('\n  spans')
  const spanWidth = width(summary.spans)
  for (const entry of summary.spans) {
    console.log(`  ${`${entry.medianMs}`.padStart(spanWidth)} ms  ${entry.label}  [${entry.minMs}–${entry.maxMs}]`)
  }
  if (summary.incompleteRuns > 0) {
    console.log(
      `\n  WARNING: ${summary.incompleteRuns} of ${summary.runs} run(s) never reported ` +
        `${summary.missingMarks.join(', ')} — the medians above are over partial data.`,
    )
  }
}

// --- V8 code cache -----------------------------------------------------------
// What a code cache buys is COMPILE time, not fetch and not execution. This
// compiles the real eager chunk twice — cold, then with V8's cached data — so
// the "should we adopt a V8 code cache" question has a number attached.
//
// The chunk is an ES module (it carries `import.meta`), so it is compiled
// through `vm.SourceTextModule`, which needs a flag. Run it under Electron's own
// V8, which is the engine that will actually pay this cost:
//
//   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron --experimental-vm-modules \
//     scripts/measure-startup.mjs --compile-cache
function reportCompileCache() {
  if (typeof vm.SourceTextModule !== 'function') {
    fail(
      'vm.SourceTextModule is unavailable — re-run with --experimental-vm-modules, e.g.\n' +
        '  ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron --experimental-vm-modules ' +
        'scripts/measure-startup.mjs --compile-cache',
    )
  }
  const chunk = eagerChunk()
  const code = readFileSync(chunk.path, 'utf8')
  const iterations = 5

  const cachedData = new vm.SourceTextModule(code).createCachedData()
  if (!cachedData || cachedData.length === 0) fail('V8 produced no cached data for the eager chunk.')

  const cold = []
  const warm = []
  for (let index = 0; index < iterations; index += 1) {
    let started = process.hrtime.bigint()
    new vm.SourceTextModule(code)
    cold.push(Number(process.hrtime.bigint() - started) / 1e6)

    started = process.hrtime.bigint()
    const cached = new vm.SourceTextModule(code, { cachedData })
    warm.push(Number(process.hrtime.bigint() - started) / 1e6)
    if (cached.cachedDataRejected) fail('V8 rejected the cached data — the measurement would be a lie.')
  }

  const coldMs = median(cold)
  const warmMs = median(warm)
  console.log(
    `[measure-startup] eager chunk ${chunk.file} (${Math.round(chunk.size / 1024)} KB), ${iterations} iterations`,
  )
  console.log(`  ${coldMs} ms  compile, no code cache`)
  console.log(`  ${warmMs} ms  compile, with V8 cached data (${Math.round(cachedData.length / 1024)} KB of cache)`)
  console.log(`  ${Math.round((coldMs - warmMs) * 10) / 10} ms  is the most a renderer code cache could remove`)
  console.log(
    '  (compile only — V8 still lazily compiles function bodies on first call, which a\n' +
      '   real Chromium code cache also covers; compare against the measured\n' +
      '   "document start → entry script running" span for the whole fetch+compile+eval.)',
  )
}

// Dispatch last: everything above is a declaration, so the entry point cannot
// run before the constants it reads exist.
if (args.compileCache) {
  reportCompileCache()
} else {
  await reportStartup()
}
