// The figures of the memory suite (scripts/measure-memory.mjs), read out of
// Electron's `app.getAppMetrics()`. Kept apart from the script that launches
// the app, so that the shaping can be tested without a launch.
//
// Each figure is the resident memory of one kind of process, in megabytes:
//   memory.main_mb      the main process (Electron's `Browser`)
//   memory.server_mb    the Studio server's utility process
//   memory.renderer_mb  every renderer (`Tab`) added together, because a hidden
//                       window costs memory as much as the one on screen does
//   memory.gpu_mb       the GPU process, when there is one
// Electron reports `workingSetSize` in kilobytes, and it is the resident set.

import { metricsFileFromSamples } from './compare.mjs'

// The server forks with the service name `<product> Server`
// (src/main/server-supervisor/utility-launcher.ts). Only the ending is matched,
// so that a checkout with another product name is still measured. None of
// Electron's own utility services has a name that ends this way.
const SERVER_NAME = / Server$/

export const MEMORY_METRICS = ['main', 'server', 'renderer', 'gpu']
const REQUIRED = ['main', 'server', 'renderer']

function kilobytes(entry) {
  const value = entry?.memory?.workingSetSize
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function megabytes(kb) {
  return Math.round((kb / 1024) * 10) / 10
}

function isServer(entry) {
  return entry.type === 'Utility' && [entry.name, entry.serviceName].some((name) => SERVER_NAME.test(name ?? ''))
}

/**
 * The figures of one reading of `app.getAppMetrics()`, by process kind, in
 * megabytes. Throws an error that names what is missing when the main
 * process, the server or a renderer is not in the list, because a figure
 * without them would read as a saving.
 */
export function memoryFigures(processes) {
  const groups = {
    main: processes.filter((entry) => entry.type === 'Browser'),
    server: processes.filter(isServer),
    renderer: processes.filter((entry) => entry.type === 'Tab'),
    gpu: processes.filter((entry) => entry.type === 'GPU'),
  }
  const figures = {}
  for (const [kind, members] of Object.entries(groups)) {
    const sizes = members.map(kilobytes).filter((size) => size !== null)
    if (sizes.length > 0) figures[kind] = megabytes(sizes.reduce((sum, size) => sum + size, 0))
  }
  const missing = REQUIRED.filter((kind) => figures[kind] === undefined)
  if (missing.length > 0) {
    const seen = processes.map((entry) => `${entry.type}${entry.name ? ` (${entry.name})` : ''}`).join(', ')
    throw new Error(
      `the app's metrics have no ${missing.join(', ')} process with a memory size; it listed ${seen || 'nothing'}`,
    )
  }
  return figures
}

/**
 * The metrics file of one or more readings, in the shape that the perf scripts
 * share, with every reading kept as a sample so that two files compare with
 * `node scripts/perf/ab.mjs compare`.
 */
export function memoryMetricsFile(readings, { commit = null, idleSeconds } = {}) {
  const samples = {}
  const units = {}
  for (const figures of readings) {
    for (const kind of MEMORY_METRICS) {
      if (figures[kind] === undefined) continue
      const name = `memory.${kind}_mb`
      ;(samples[name] ??= []).push(figures[kind])
      units[name] = 'mb'
    }
  }
  return metricsFileFromSamples({ commit, samples, units, extra: { memory: { idleSeconds, runs: readings.length } } })
}

/** Waits for a promise, or rejects with the message given once `ms` has passed. */
export function withDeadline(promise, ms, message) {
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}

export function parseMemoryArgs(argv) {
  const parsed = { runs: 1, idleSeconds: 90, json: null, root: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--runs') parsed.runs = Number(argv[++i])
    else if (arg === '--idle') parsed.idleSeconds = Number(argv[++i])
    else if (arg === '--json') parsed.json = argv[++i]
    else if (arg === '--root') parsed.root = argv[++i]
    else throw new Error(`unknown argument: ${arg}`)
  }
  if (!Number.isInteger(parsed.runs) || parsed.runs < 1) throw new Error('--runs must be a positive integer')
  if (!Number.isFinite(parsed.idleSeconds) || parsed.idleSeconds < 0) {
    throw new Error('--idle must be a number of seconds, zero or more')
  }
  return parsed
}
