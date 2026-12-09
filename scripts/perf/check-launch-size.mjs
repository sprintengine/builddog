#!/usr/bin/env node
// How much JavaScript a launch loads: the renderer's boot graph, and the chunks
// that the main process and the server process load before their entries run
// (scripts/perf/launch-size.mjs says what is and is not counted). It is meant
// for the nightly run, not for the gates that every pull request runs.
//
//   node scripts/perf/check-launch-size.mjs                    # print the figures
//   node scripts/perf/check-launch-size.mjs --json reports/launch-size.json
//   node scripts/perf/check-launch-size.mjs --check            # fail above a ceiling
//   node scripts/perf/check-launch-size.mjs --write-ceilings   # record the figures
//
// Requires a build (`npx electron-vite build`). The ceilings live in
// scripts/perf/launch-size-ceilings.json, and `--write-ceilings` sets each one
// about 2 percent above the current size in bytes, so that a build which only
// moves within that margin still passes. A count of chunks is held exactly.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { measureLaunch } from './launch-size.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const CEILINGS_PATH = join(ROOT, 'scripts/perf/launch-size-ceilings.json')
const MARGIN = 0.02

function fail(message) {
  console.error(`[launch-size] ${message}`)
  process.exit(1)
}

function parseArgs(argv) {
  const parsed = { json: null, check: false, writeCeilings: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--check') parsed.check = true
    else if (arg === '--write-ceilings') parsed.writeCeilings = true
    else if (arg === '--json') {
      parsed.json = argv[++i]
      if (!parsed.json) fail('--json needs a path')
    } else fail(`unknown argument: ${arg}`)
  }
  return parsed
}

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

function readCeilings() {
  if (!existsSync(CEILINGS_PATH)) return {}
  return JSON.parse(readFileSync(CEILINGS_PATH, 'utf8'))
}

function format(value, unit) {
  return unit === 'bytes' ? `${(value / 1024).toFixed(1)} KB` : `${value}`
}

const args = parseArgs(process.argv.slice(2))

let metrics
try {
  metrics = measureLaunch(join(ROOT, 'out'))
} catch (error) {
  fail(error.message)
}

const ceilings = readCeilings()
const nameWidth = Math.max(...Object.keys(metrics).map((name) => name.length))
for (const [name, { value, unit }] of Object.entries(metrics)) {
  const ceiling = ceilings[name]
  const limit = typeof ceiling === 'number' ? `  (ceiling ${format(ceiling, unit)})` : ''
  console.log(`  ${name.padEnd(nameWidth)}  ${format(value, unit).padStart(10)}${limit}`)
}

if (args.json) {
  // `resolve`, not `join`: an absolute --json path must land where it says.
  const target = resolve(ROOT, args.json)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, `${JSON.stringify({ schema: 1, commit: gitCommit(), metrics }, null, 2)}\n`)
  console.log(`[launch-size] wrote ${target}`)
}

if (args.writeCeilings) {
  const next = {}
  // A count gets no margin: one more chunk at boot is the change worth seeing.
  for (const [name, { value, unit }] of Object.entries(metrics)) {
    next[name] = unit === 'bytes' ? Math.ceil(value * (1 + MARGIN)) : value
  }
  writeFileSync(CEILINGS_PATH, `${JSON.stringify(next, null, 2)}\n`)
  console.log(`[launch-size] wrote the ceilings to ${CEILINGS_PATH}`)
}

if (args.check) {
  const over = []
  for (const [name, { value, unit }] of Object.entries(metrics)) {
    const ceiling = ceilings[name]
    if (typeof ceiling !== 'number') {
      over.push(`${name} has no ceiling in scripts/perf/launch-size-ceilings.json.`)
    } else if (value > ceiling) {
      over.push(`${name} is ${value} ${unit}, which is above its ceiling of ${ceiling} ${unit}.`)
    }
  }
  if (over.length > 0) {
    for (const line of over) console.error(`[launch-size] ${line}`)
    console.error(
      '[launch-size] If the change is intended, record the new figures with `npm run measure:launch-size -- --write-ceilings`.',
    )
    process.exit(1)
  }
  console.log('[launch-size] every figure is within its ceiling.')
}
