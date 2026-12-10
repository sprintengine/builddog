#!/usr/bin/env node
// Says whether checkout B is slower than checkout A by measuring both in
// alternating rounds on this machine.
//
//   node scripts/perf/ab.mjs <checkoutA> <checkoutB> [--rounds 4] [--runs 3]
//        [--suite startup,typeable] [--out <dir>] [--fail-on-slower]
//   node scripts/perf/ab.mjs compare <fileA> <fileB> [--fail-on-slower]
//
// Each checkout must already be built (`npx electron-vite build` inside it).
// The measuring is done by this checkout's own copy of measure-startup.mjs and
// measure-time-to-typeable.mjs, pointed at the other checkout with `--root`, so
// that an older commit that lacks these scripts can still be side A. The two
// scripts take different options for the metrics file that they share:
// measure-startup.mjs writes it with `--metrics`, because its `--json` keeps an
// older and fuller shape, and measure-time-to-typeable.mjs writes it with
// `--json`. The runner passes each script its own option.
//
// Before the measured rounds, every suite runs once on each side with a single
// launch, and that result is thrown away. The first launches after a build pay
// costs that later ones do not, such as a cold disk cache, and without the
// warm-up those costs fell on whichever side went first: on a busy machine the
// first side came out faster in four runs out of four, and twice a commit was
// called slower than itself.
//
// One round runs every suite once on each side, and each of those runs gives
// one sample: the median of its `--runs` launches. The order flips every round
// (A then B, then B then A), so a machine that slowly warms up or gets busier
// spreads that drift over both sides instead of loading it onto one. The
// 1-minute load average is recorded before every run, and a side that started
// runs on a busy machine is named in a warning under the table.
//
// The samples for each side go to `a.json` and `b.json` in `--out` (a new
// temporary folder by default), in the metrics file shape that the perf
// scripts share, with the samples kept beside the medians. `compare` reads two
// such files again later, and refuses a pair that ran different suites or a
// different number of rounds, because their verdicts would not mean the same.
//
// The exit code is 0 unless `--fail-on-slower` is given and a metric is slower,
// or the measuring itself fails.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { cpus, loadavg, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  compareFiles,
  formatTable,
  gitCommit,
  median,
  metricsFileFromSamples,
  readMetricsFile,
  writeMetricsFile,
} from './compare.mjs'

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BUILD_COMMAND = 'npx electron-vite build'
// The 1-minute load average for each core above which a run counts as having
// started on a busy machine.
const BUSY_LOAD_PER_CORE = 0.7

const USAGE = `usage:
  node scripts/perf/ab.mjs <checkoutA> <checkoutB> [--rounds 4] [--runs 3] [--suite startup,typeable] [--out <dir>] [--fail-on-slower]
  node scripts/perf/ab.mjs compare <fileA> <fileB> [--fail-on-slower]

Each round measures every suite once on each side, after one launch of each
side that is not counted. The startup suite writes its metrics file with
measure-startup.mjs --metrics, and the typeable suite with
measure-time-to-typeable.mjs --json.`

export const SUITES = {
  startup: {
    script: join(HARNESS, 'scripts/measure-startup.mjs'),
    args: (runs, file) => ['--runs', String(runs), '--metrics', file],
  },
  typeable: {
    script: join(HARNESS, 'scripts/measure-time-to-typeable.mjs'),
    args: (runs, file) => ['--runs', String(runs), '--json', file],
  },
}

function fail(message) {
  console.error(`[measure-ab] ${message}`)
  process.exit(1)
}

export function parseArgs(argv) {
  const parsed = { positional: [], rounds: 4, runs: 3, suite: ['startup', 'typeable'], out: null, failOnSlower: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--rounds') parsed.rounds = Number(argv[++i])
    else if (arg === '--runs') parsed.runs = Number(argv[++i])
    else if (arg === '--suite')
      parsed.suite = String(argv[++i] ?? '')
        .split(',')
        .filter(Boolean)
    else if (arg === '--out') parsed.out = argv[++i]
    else if (arg === '--fail-on-slower') parsed.failOnSlower = true
    else if (arg.startsWith('--')) fail(`unknown argument: ${arg}`)
    else parsed.positional.push(arg)
  }
  if (!Number.isInteger(parsed.rounds) || parsed.rounds < 1) fail('--rounds must be a positive integer')
  if (!Number.isInteger(parsed.runs) || parsed.runs < 1) fail('--runs must be a positive integer')
  if (parsed.suite.length === 0) fail(`--suite takes one or more of ${Object.keys(SUITES).join(', ')}`)
  for (const name of parsed.suite) {
    if (!SUITES[name]) fail(`unknown suite ${name}; the suites are ${Object.keys(SUITES).join(', ')}`)
  }
  return parsed
}

function checkBuilt(label, checkout) {
  if (!existsSync(checkout)) fail(`checkout ${label} (${checkout}) does not exist.`)
  for (const file of ['out/main/index.js', 'out/renderer/index.html']) {
    if (!existsSync(join(checkout, file))) {
      fail(`checkout ${label} (${checkout}) has no build: ${file} is missing. Run \`${BUILD_COMMAND}\` in it first.`)
    }
  }
}

// One run of one suite against one checkout. Its output is kept back and shown
// only when the run fails, so the progress lines stay readable. The rounds
// take it as a parameter, so that their tests can stand in for the launches.
export function runSuite(suite, checkout, runs, file) {
  const { script, args } = SUITES[suite]
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [script, '--root', checkout, ...args(runs, file)], {
      cwd: HARNESS,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (data) => (output += data.toString()))
    child.stderr.on('data', (data) => (output += data.toString()))
    child.on('close', (code) => resolvePromise({ code, output }))
    child.on('error', (error) => resolvePromise({ code: -1, output: String(error) }))
  })
}

function busyWarning(label, loads) {
  const cores = cpus().length || 1
  const busy = loads.filter((load) => load / cores > BUSY_LOAD_PER_CORE)
  if (busy.length === 0) return null
  return (
    `WARNING: side ${label} started ${busy.length} of ${loads.length} run(s) on a busy machine ` +
    `(1-minute load median ${median(loads).toFixed(1)} on ${cores} cores). Its timings may be inflated; ` +
    'run it again on a quieter machine before trusting a verdict.'
  )
}

function report(results, failOnSlower) {
  console.log(`\n${formatTable(results)}`)
  const slower = results.filter((result) => result.verdict === 'slower')
  if (slower.length > 0) console.log(`\n${slower.length} metric(s) slower: ${slower.map((r) => r.name).join(', ')}`)
  if (failOnSlower && slower.length > 0) process.exitCode = 1
}

async function runAb(args) {
  const [checkoutA, checkoutB] = args.positional.map((path) => resolve(path))
  checkBuilt('A', checkoutA)
  checkBuilt('B', checkoutB)
  const outDir = args.out ? resolve(args.out) : mkdtempSync(join(tmpdir(), 'builddog-ab-'))
  mkdirSync(outDir, { recursive: true })
  const scratch = mkdtempSync(join(tmpdir(), 'builddog-ab-run-'))

  const sides = {
    A: { checkout: checkoutA, samples: {}, units: {}, loads: [], failures: [] },
    B: { checkout: checkoutB, samples: {}, units: {}, loads: [], failures: [] },
  }
  console.log(
    `[measure-ab] ${args.rounds} round(s) of ${args.suite.join(', ')}, ${args.runs} launch(es) for each sample, ` +
      `samples to ${outDir}`,
  )
  try {
    await warmUp(args, sides, scratch)
    await measureRounds(args, sides, scratch)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }

  const files = {}
  for (const [label, side] of Object.entries(sides)) {
    files[label] = metricsFileFromSamples({
      commit: gitCommit(side.checkout),
      samples: side.samples,
      units: side.units,
      extra: {
        ab: {
          side: label,
          suite: args.suite,
          rounds: args.rounds,
          runs: args.runs,
          loads: side.loads,
          failures: side.failures,
        },
      },
    })
    writeMetricsFile(join(outDir, `${label.toLowerCase()}.json`), files[label])
  }
  console.log(`[measure-ab] wrote ${join(outDir, 'a.json')} and ${join(outDir, 'b.json')}`)

  report(compareFiles(files.A, files.B), args.failOnSlower)
  for (const [label, side] of Object.entries(sides)) {
    const warning = busyWarning(label, side.loads)
    if (warning) console.log(`\n${warning}`)
  }
}

// One launch of every suite on each side, in the order of the first round,
// whose results are discarded. A side that cannot even do this stops the run
// here, before the measured rounds spend their time.
export async function warmUp(args, sides, scratch, run = runSuite) {
  for (const label of ['A', 'B']) {
    for (const suite of args.suite) {
      const file = join(scratch, `warm-up-${label}-${suite}.json`)
      const started = Date.now()
      const { code, output } = await run(suite, sides[label].checkout, 1, file)
      if (!existsSync(file)) {
        console.error(output.trimEnd().split('\n').slice(-20).join('\n'))
        fail(`the warm-up of side ${label}, ${suite} wrote no metrics (exit code ${code}).`)
      }
      recordFailure(sides[label], 'warm-up', suite, code, output)
      rmSync(file, { force: true })
      console.log(`  warm-up ${label} ${suite}: ${((Date.now() - started) / 1000).toFixed(0)} s, not counted`)
    }
  }
}

export async function measureRounds(args, sides, scratch, run = runSuite) {
  let step = 0
  for (let round = 0; round < args.rounds; round += 1) {
    const order = round % 2 === 0 ? ['A', 'B'] : ['B', 'A']
    for (const label of order) {
      const side = sides[label]
      for (const suite of args.suite) {
        step += 1
        const file = join(scratch, `${step}-${label}-${suite}.json`)
        const load = loadavg()[0]
        side.loads.push(load)
        const started = Date.now()
        const { code, output } = await run(suite, side.checkout, args.runs, file)
        const seconds = ((Date.now() - started) / 1000).toFixed(0)
        if (!existsSync(file)) {
          console.error(output.trimEnd().split('\n').slice(-20).join('\n'))
          fail(`round ${round + 1}, side ${label}, ${suite} wrote no metrics (exit code ${code}).`)
        }
        const measured = readMetricsFile(file)
        for (const [name, metric] of Object.entries(measured.metrics)) {
          ;(side.samples[name] ??= []).push(metric.value)
          side.units[name] ??= metric.unit
        }
        // The typeable script writes its timings before its handoff check, so a
        // failed check still gives a sample; it is reported rather than dropped.
        recordFailure(side, round + 1, suite, code, output)
        const note = code === 0 ? '' : ` (exited ${code} after writing its timings: ${failureMessage(output)})`
        console.log(`  round ${round + 1} ${label} ${suite}: ${seconds} s, load ${load.toFixed(1)}${note}`)
      }
    }
  }
}

// A run that wrote its timings and then exited with an error failed a check of
// its own: the typeable suite's handoff check, which fails on a lost keystroke
// or on a box and a panel that do not match. The timings are kept as a sample,
// and the failure goes into the side's output file with the check's own words,
// so that the nightly report can name it rather than leave it in a log. The
// end of the run's output goes in with it, because a check that threw says
// where it threw only there, and the scratch folder that held it is removed.
function recordFailure(side, round, suite, code, output) {
  if (code === 0) return
  ;(side.failures ??= []).push({
    round,
    suite,
    code,
    message: failureMessage(output),
    log: failureLog(output),
  })
}

const FAILURE_LOG_LINES = 60

// The part of a failed run's output that says where it failed: from a thrown
// error's first line on, since the stack follows it, or else the end.
export function failureLog(output) {
  const lines = output.trimEnd().split('\n')
  const thrown = lines.findIndex((line) => /^\w*(Error|Exception)\b.*:/.test(line.trim()))
  return (thrown >= 0 ? lines.slice(thrown, thrown + FAILURE_LOG_LINES) : lines.slice(-FAILURE_LOG_LINES)).join('\n')
}

// The words that say why a run failed. A script that threw ends its output
// with Node's version line, and the reason is the error's own first line
// further up, such as `TimeoutError: page.waitForSelector: ...`. A check that
// failed prints its reason last, on a line under the script's name.
export function failureMessage(output) {
  const lines = output
    .trimEnd()
    .split('\n')
    .map((line) => line.trim())
  if (/^Node\.js v\d/.test(lines.at(-1) ?? '')) {
    const thrown = lines.find((line) => /^\w*(Error|Exception)\b.*:/.test(line))
    if (thrown) return thrown
  }
  const last = lines.findLast((line) => line && !/^Node\.js v\d/.test(line)) ?? ''
  return last.replace(/^\[[\w-]+\]\s*/, '')
}

function runCompare(args) {
  if (args.positional.length !== 3) fail(USAGE)
  const [, pathA, pathB] = args.positional
  let fileA
  let fileB
  try {
    fileA = readMetricsFile(pathA)
    fileB = readMetricsFile(pathB)
  } catch (error) {
    fail(error.message)
  }
  const shape = (file) => JSON.stringify({ suite: [...(file.ab?.suite ?? [])].sort(), rounds: file.ab?.rounds ?? null })
  if (shape(fileA) !== shape(fileB)) {
    fail(
      `the files did not run the same comparison: ${pathA} ran ${shape(fileA)} and ${pathB} ran ${shape(fileB)}. ` +
        'Compare files that ran the same suites for the same number of rounds.',
    )
  }
  report(compareFiles(fileA, fileB), args.failOnSlower)
}

async function main(argv) {
  if (argv.length === 0 || argv.includes('--help')) {
    console.log(USAGE)
    process.exit(argv.length === 0 ? 1 : 0)
  }
  const args = parseArgs(argv)
  if (args.positional[0] === 'compare') runCompare(args)
  else if (args.positional.length === 2) await runAb(args)
  else fail(`give two checkouts to measure, or compare two files.\n${USAGE}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2))
