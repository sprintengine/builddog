#!/usr/bin/env node
// The wire measurement: the bytes and calls a chat costs as a paired desktop
// and the phone receive it, over the real protocol code
// (tests/measure/wire.measure.ts, run by its own Vitest config). Every figure
// is a count, so it is the same on every run, and each one has a ceiling in
// tests/measure/wire-ceilings.json. It runs nightly, never in `npm test`.
//
//   npm run measure:wire                          # print the figures
//   npm run measure:wire -- --json reports/wire.json
//   npm run measure:wire -- --check               # fail on any figure over its ceiling
//   npm run measure:wire -- --write-ceilings      # record the figures as the ceilings
//
// A count's ceiling is the count itself. A byte figure's has 5 percent of
// room, and never less than 512 bytes, so that a field added to a frame or a
// change to its wording does not fail the check while a real growth does. With
// 2 percent, the 2.7 KB that a streamed turn costs compressed had 54 bytes of
// room, and one new field used it up.

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const CEILINGS = join(ROOT, 'tests', 'measure', 'wire-ceilings.json')
const BYTES_MARGIN = 0.05
const BYTES_MIN_ROOM = 512

function fail(message) {
  console.error(`[measure-wire] ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const parsed = { json: null, check: false, writeCeilings: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--json') {
      parsed.json = argv[++i]
      if (!parsed.json) fail('--json needs a path')
    } else if (arg === '--check') parsed.check = true
    else if (arg === '--write-ceilings') parsed.writeCeilings = true
    else fail(`unknown argument: ${arg}`)
  }
  return parsed
}

function commitSha() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

/** Run the measurement and return its metrics. */
function measure() {
  const scratch = mkdtempSync(join(tmpdir(), 'measure-wire-'))
  const out = join(scratch, 'metrics.json')
  try {
    const run = spawnSync(
      process.execPath,
      [join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '--config', 'vitest.measure.config.ts'],
      { cwd: ROOT, stdio: 'inherit', env: { ...process.env, MEASURE_WIRE_OUT: out } },
    )
    if (run.status !== 0) fail(`the measurement failed (exit ${run.status ?? run.signal})`)
    return JSON.parse(readFileSync(out, 'utf8')).metrics
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function ceilingOf({ value, unit }) {
  return unit === 'bytes' ? Math.max(Math.ceil(value * (1 + BYTES_MARGIN)), value + BYTES_MIN_ROOM) : value
}

/** Every figure over its ceiling, and every figure or ceiling that has no partner, in words. */
function overCeilings(metrics, ceilings) {
  const problems = []
  for (const [name, metric] of Object.entries(metrics)) {
    const ceiling = ceilings[name]
    if (!ceiling) problems.push(`${name} is ${metric.value} ${metric.unit} and has no ceiling`)
    else if (metric.value > ceiling.value)
      problems.push(`${name} is ${metric.value} ${metric.unit}, over its ceiling of ${ceiling.value}`)
  }
  for (const name of Object.keys(ceilings))
    if (!metrics[name]) problems.push(`${name} has a ceiling but was not measured`)
  return problems
}

const args = parseArgs(process.argv.slice(2))
const metrics = measure()

const width = Math.max(...Object.keys(metrics).map((name) => name.length))
for (const [name, { value, unit }] of Object.entries(metrics)) console.log(`${name.padEnd(width)}  ${value} ${unit}`)

if (args.json) {
  // `resolve`, not `join`: an absolute --json path must land where it says.
  const target = resolve(ROOT, args.json)
  writeFileSync(target, `${JSON.stringify({ schema: 1, commit: commitSha(), metrics }, null, 2)}\n`)
  console.log(`[measure-wire] wrote ${target}`)
}

if (args.writeCeilings) {
  const ceilings = Object.fromEntries(
    Object.entries(metrics).map(([name, metric]) => [name, { value: ceilingOf(metric), unit: metric.unit }]),
  )
  writeFileSync(CEILINGS, `${JSON.stringify({ schema: 1, ceilings }, null, 2)}\n`)
  console.log(`[measure-wire] wrote the ceilings to ${CEILINGS}`)
}

if (args.check) {
  const { ceilings } = JSON.parse(readFileSync(CEILINGS, 'utf8'))
  const problems = overCeilings(metrics, ceilings)
  if (problems.length > 0) {
    for (const problem of problems) console.error(`[measure-wire] ${problem}`)
    process.exit(1)
  }
  console.log('[measure-wire] every figure is within its ceiling')
}
