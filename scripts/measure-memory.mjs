#!/usr/bin/env node
// The memory of an idle app. Launches the built app, waits for its boot to
// finish and then for a while with nothing to do, and reads the resident
// memory of its processes from Electron's `app.getAppMetrics()`: the main
// process, the Studio server, the renderers and the GPU process.
//
//   node scripts/measure-memory.mjs                      # one launch, 90 idle seconds
//   node scripts/measure-memory.mjs --runs 3 --idle 30
//   node scripts/measure-memory.mjs --root ../other-checkout --json memory.json
//
// `--json` writes the figures in the metrics file shape that the perf scripts
// share (scripts/perf/compare.mjs), as `memory.<process>_mb`, with each
// launch kept as a sample. Two such files compare with
// `node scripts/perf/ab.mjs compare a.json b.json`, which needs two runs or
// more on each side for a verdict. `--root` measures another checkout's build
// with this copy of the script, on that checkout's own Electron where it has
// one.
//
// Requires a build (`npx electron-vite build`). Every launch gets a fresh
// profile, as measure-startup.mjs gives it, so the app is idle on the screen
// that a first launch shows. The launch goes through Playwright's Electron
// driver, which is how the main process can be asked for its metrics; the
// driver's debugging connection is open for the whole run, and it costs the
// main process a little memory of its own.
//
// A launch that never reports its boot, or a list of processes without the
// server in it, ends the script with a message that says so, and no file.

import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { gitCommit, writeMetricsFile } from './perf/compare.mjs'
import { electronBinary, launchEnv, MOCK_KEYCHAIN } from './perf/launch-env.mjs'
import { MEMORY_METRICS, memoryFigures, memoryMetricsFile, parseMemoryArgs, withDeadline } from './perf/memory.mjs'

const REMOVE_PROFILE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// The boot timeline gives up and reports what it has 20 seconds after launch
// (src/shared/startup-timeline.ts), so a minute is ample for its line to arrive.
const BOOT_TIMEOUT_MS = 60_000
const CLOSE_TIMEOUT_MS = 15_000

function fail(message) {
  console.error(`[measure-memory] ${message}`)
  process.exit(1)
}

let args
try {
  args = parseMemoryArgs(process.argv.slice(2))
} catch (error) {
  fail(error.message)
}
const APP_ROOT = args.root ? resolve(args.root) : ROOT

let electronDriver
try {
  ;({ _electron: electronDriver } = createRequire(import.meta.url)('playwright-core'))
} catch {
  fail('playwright-core is not installed (npm ci).')
}

// Resolves with the boot timeline's report when the app prints it. The line
// is read only once it has ended, so that a report that arrives in two chunks
// is not parsed by halves.
function bootTimeline(app) {
  return new Promise((resolvePromise, rejectPromise) => {
    let output = ''
    const onData = (data) => {
      output += data.toString()
      const match = output.match(/\[startup-timeline-json\] (\{.*\})\r?\n/)
      if (!match) return
      try {
        resolvePromise(JSON.parse(match[1]))
      } catch (error) {
        rejectPromise(new Error(`the boot timeline could not be read: ${error.message}`))
      }
    }
    app.process().stdout?.on('data', onData)
    app.process().stderr?.on('data', onData)
  })
}

async function measureOnce(index) {
  const profileDir = mkdtempSync(join(tmpdir(), 'sprintengine-memory-'))
  let app = null
  try {
    app = await electronDriver.launch({
      executablePath: electronBinary(APP_ROOT),
      args: [MOCK_KEYCHAIN, APP_ROOT],
      env: launchEnv(profileDir),
      cwd: APP_ROOT,
      timeout: BOOT_TIMEOUT_MS,
    })
    const timeline = await withDeadline(
      bootTimeline(app),
      BOOT_TIMEOUT_MS,
      `run ${index + 1}: the app reported no boot timeline within ${BOOT_TIMEOUT_MS / 1000} s. Is this build instrumented?`,
    )
    if (!timeline.complete) {
      console.log(`  run ${index + 1}: the boot never reported ${timeline.missing.join(', ')}; measuring anyway`)
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, args.idleSeconds * 1000))
    const processes = await withDeadline(
      app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics()),
      CLOSE_TIMEOUT_MS,
      `run ${index + 1}: the main process did not answer for its metrics within ${CLOSE_TIMEOUT_MS / 1000} s`,
    )
    const figures = memoryFigures(processes)
    console.log(
      `  run ${index + 1}: ${MEMORY_METRICS.filter((kind) => figures[kind] !== undefined)
        .map((kind) => `${kind} ${figures[kind]} MB`)
        .join(', ')}`,
    )
    return figures
  } finally {
    if (app) await closeApp(app)
    rmSync(profileDir, REMOVE_PROFILE)
  }
}

// The profile is deleted next, so the app has to be gone first. A shutdown
// that hangs is ended rather than waited for.
async function closeApp(app) {
  try {
    await withDeadline(app.close(), CLOSE_TIMEOUT_MS, 'the app did not close')
  } catch {
    const child = app.process()
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolvePromise) => child.once('exit', resolvePromise))
      child.kill('SIGKILL')
      await exited
    }
  }
}

async function main() {
  console.log(
    `[measure-memory] ${args.runs} launch(es) of ${APP_ROOT}, each read after its boot and ${args.idleSeconds} idle seconds`,
  )
  const readings = []
  for (let index = 0; index < args.runs; index += 1) {
    try {
      readings.push(await measureOnce(index))
    } catch (error) {
      fail(error.message)
    }
  }
  const file = memoryMetricsFile(readings, { commit: gitCommit(APP_ROOT), idleSeconds: args.idleSeconds })
  for (const [name, metric] of Object.entries(file.metrics)) console.log(`  ${metric.value} MB  ${name} (median)`)
  if (args.json) {
    // `resolve`, not `join`: an absolute --json path must land where it says.
    const target = resolve(ROOT, args.json)
    mkdirSync(dirname(target), { recursive: true })
    writeMetricsFile(target, file)
    console.log(`[measure-memory] wrote ${target}`)
  }
}

await main()
