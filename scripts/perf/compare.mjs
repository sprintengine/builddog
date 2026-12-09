// Says whether one checkout is slower than another from repeated samples of
// each metric. A sample is the median of one measuring run; the runner
// (scripts/perf/ab.mjs) collects several for each side, in alternating order,
// so that drift on the machine lands on both sides.
//
// A single timing on a loaded machine says nothing, so a change counts only
// when three things hold at once: a bootstrap interval of the difference in
// medians excludes zero, the difference is at least a share of side A's median
// (`threshold`), and it is at least an absolute floor for that metric. The
// floors are what keeps a jump of a few milliseconds on a fast phase from
// being called a regression however tight its interval is.
//
// The comparison itself is pure and seeded, so the same samples always give
// the same verdict. The file helpers at the end read and write the metrics
// file that every measuring piece shares:
//
//   { "schema": 1, "commit": "<git sha or null>",
//     "metrics": { "<name>": { "value": <number>, "unit": "ms" | "bytes" | "count" | "mb" } } }
//
// A run file from an A/B comparison may add `"samples": { "<name>": [numbers] }`.

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

export const METRICS_SCHEMA = 1
export const UNITS = ['ms', 'bytes', 'count', 'mb']

// The smallest change that counts, by metric-name prefix. The longest prefix
// that matches a name wins, and a name that matches none takes DEFAULT_FLOOR.
// The startup floor comes from A against A runs of one build on a busy
// ten-core laptop: the two sides' medians of the time to app on screen were up
// to 28 ms apart, and the smaller phases up to 14 ms. The floor for the time to
// typeable has not been measured that way yet and only copies the startup one.
export const DEFAULT_FLOORS = {
  'startup.': 40,
  'typeable.': 40,
}
export const DEFAULT_FLOOR = 0
export const DEFAULT_THRESHOLD = 0.1
export const MIN_SAMPLES = 2

const DEFAULTS = {
  threshold: DEFAULT_THRESHOLD,
  floors: DEFAULT_FLOORS,
  defaultFloor: DEFAULT_FLOOR,
  iterations: 2000,
  level: 0.95,
  seed: 1,
}

export function median(values) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

// A small seeded generator (mulberry32), so that a bootstrap over the same
// samples draws the same resamples every time it runs.
export function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function resample(values, random) {
  const drawn = new Array(values.length)
  for (let i = 0; i < values.length; i += 1) drawn[i] = values[Math.floor(random() * values.length)]
  return drawn
}

function quantile(sorted, p) {
  const position = (sorted.length - 1) * p
  const below = Math.floor(position)
  const above = Math.ceil(position)
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below)
}

/**
 * A percentile bootstrap interval of median(b) minus median(a). Each side is
 * resampled with replacement on its own, because the two sides are separate
 * runs rather than pairs.
 */
export function bootstrapInterval(a, b, { iterations = 2000, level = 0.95, seed = 1 } = {}) {
  const random = seededRandom(seed)
  const differences = new Array(iterations)
  for (let i = 0; i < iterations; i += 1) {
    differences[i] = median(resample(b, random)) - median(resample(a, random))
  }
  differences.sort((x, y) => x - y)
  const tail = (1 - level) / 2
  return [quantile(differences, tail), quantile(differences, 1 - tail)]
}

export function floorFor(name, floors = DEFAULT_FLOORS, defaultFloor = DEFAULT_FLOOR) {
  let best = null
  for (const prefix of Object.keys(floors)) {
    if (name.startsWith(prefix) && (best === null || prefix.length > best.length)) best = prefix
  }
  return best === null ? defaultFloor : floors[best]
}

/**
 * Compares the samples of one metric. Larger is worse for every unit that the
 * metrics file allows (time, bytes, counts and megabytes), so a difference
 * above zero is `slower`.
 */
export function compareMetric(name, a, b, options = {}) {
  const { threshold, floors, defaultFloor, iterations, level, seed } = { ...DEFAULTS, ...options }
  const medianA = median(a)
  const medianB = median(b)
  const difference = medianA === null || medianB === null ? null : medianB - medianA
  const relative = difference === null || medianA === 0 ? null : difference / medianA
  const floor = floorFor(name, floors, defaultFloor)
  const result = {
    name,
    unit: options.unit ?? null,
    samplesA: a.length,
    samplesB: b.length,
    medianA,
    medianB,
    difference,
    relative,
    interval: null,
    floor,
    verdict: 'not enough runs',
  }
  if (a.length < MIN_SAMPLES || b.length < MIN_SAMPLES) return result

  const [low, high] = bootstrapInterval(a, b, { iterations, level, seed })
  result.interval = [low, high]
  const large = Math.abs(difference) >= floor && (relative === null || Math.abs(relative) >= threshold)
  if (large && low > 0 && difference > 0) result.verdict = 'slower'
  else if (large && high < 0 && difference < 0) result.verdict = 'faster'
  else result.verdict = 'same'
  return result
}

/**
 * Compares every metric that either side has samples for, in name order. A
 * metric that only one side measured has no samples on the other, so it reads
 * `not enough runs` rather than disappearing from the table.
 */
export function compareSamples(samplesA, samplesB, options = {}) {
  const units = options.units ?? {}
  const names = [...new Set([...Object.keys(samplesA), ...Object.keys(samplesB)])].sort()
  return names.map((name) =>
    compareMetric(name, samplesA[name] ?? [], samplesB[name] ?? [], { ...options, unit: units[name] ?? null }),
  )
}

/**
 * The samples in a metrics file. A file without samples is one run, so its
 * values stand in as a single sample each and compare as `not enough runs`.
 */
export function samplesOf(file) {
  const samples = {}
  for (const [name, metric] of Object.entries(file.metrics)) samples[name] = file.samples?.[name] ?? [metric.value]
  for (const [name, values] of Object.entries(file.samples ?? {})) samples[name] ??= values
  return samples
}

export function unitsOf(...files) {
  const units = {}
  for (const file of files) for (const [name, metric] of Object.entries(file.metrics)) units[name] ??= metric.unit
  return units
}

export function compareFiles(fileA, fileB, options = {}) {
  return compareSamples(samplesOf(fileA), samplesOf(fileB), { ...options, units: unitsOf(fileA, fileB) })
}

function formatNumber(value) {
  if (value === null || value === undefined) return '-'
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

function formatSigned(value) {
  if (value === null || value === undefined) return '-'
  return `${value > 0 ? '+' : ''}${formatNumber(value)}`
}

export function formatTable(results) {
  const header = ['metric', 'unit', 'A', 'B', 'B minus A', 'change', '95% interval', 'verdict']
  const rows = results.map((result) => [
    result.name,
    result.unit ?? '',
    formatNumber(result.medianA),
    formatNumber(result.medianB),
    formatSigned(result.difference),
    result.relative === null ? '-' : `${formatSigned(result.relative * 100)}%`,
    result.interval ? `${formatSigned(result.interval[0])} to ${formatSigned(result.interval[1])}` : '-',
    result.verdict,
  ])
  const widths = header.map((cell, column) => Math.max(cell.length, ...rows.map((row) => row[column].length)))
  const line = (row) =>
    row
      .map((cell, column) =>
        column === 0 || column === 1 || column === 7 ? cell.padEnd(widths[column]) : cell.padStart(widths[column]),
      )
      .join('  ')
      .trimEnd()
  return [line(header), ...rows.map(line)].join('\n')
}

// --- The shared metrics file -------------------------------------------------

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Throws an error that names the first thing wrong with a metrics file. */
export function validateMetricsFile(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('a metrics file is a JSON object')
  if (data.schema !== METRICS_SCHEMA) throw new Error(`a metrics file has "schema": ${METRICS_SCHEMA}`)
  if (data.commit !== null && typeof data.commit !== 'string') throw new Error('"commit" is a git sha or null')
  if (!data.metrics || typeof data.metrics !== 'object' || Array.isArray(data.metrics)) {
    throw new Error('"metrics" is an object of named metrics')
  }
  for (const [name, metric] of Object.entries(data.metrics)) {
    if (!metric || !isFiniteNumber(metric.value)) throw new Error(`metric ${name} has no numeric "value"`)
    if (!UNITS.includes(metric.unit))
      throw new Error(`metric ${name} has a unit that is not one of ${UNITS.join(', ')}`)
  }
  if (data.samples !== undefined) {
    if (!data.samples || typeof data.samples !== 'object' || Array.isArray(data.samples)) {
      throw new Error('"samples" is an object of named lists of numbers')
    }
    for (const [name, values] of Object.entries(data.samples)) {
      if (!Array.isArray(values) || !values.every(isFiniteNumber)) throw new Error(`samples of ${name} are not numbers`)
    }
  }
  return data
}

export function readMetricsFile(path) {
  let data
  try {
    data = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`${path} is not a readable JSON file: ${error.message}`, { cause: error })
  }
  try {
    return validateMetricsFile(data)
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error })
  }
}

export function writeMetricsFile(path, data) {
  validateMetricsFile(data)
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`)
}

/**
 * A metrics file whose values are the medians of the samples given, with the
 * samples kept beside them. `extra` holds any other top-level fields that the
 * writer needs, such as the A/B runner's record of its suite and rounds.
 */
export function metricsFileFromSamples({ commit = null, samples, units, extra = {} }) {
  const metrics = {}
  const kept = {}
  for (const name of Object.keys(samples).sort()) {
    if (samples[name].length === 0) continue
    metrics[name] = { value: median(samples[name]), unit: units[name] }
    kept[name] = samples[name]
  }
  return { schema: METRICS_SCHEMA, commit, metrics, samples: kept, ...extra }
}

/** The commit that a checkout has out, or null when it is not a git checkout. */
export function gitCommit(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}
