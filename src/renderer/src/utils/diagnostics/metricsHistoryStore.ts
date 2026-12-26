import type { ProcessMetricsSnapshot, SystemMemorySample } from '../../../../shared/electron-api'

// Renderer-local rolling history of process metrics, appended once per poll. Two
// things the point-in-time snapshot can't give: a short time-series (sparklines)
// and a "mark baseline → diff" so a change's before/after is measurable in-app
// instead of eyeballing two copied reports. Bounded so an open panel can't grow
// it without limit (300 samples ≈ 5 min at the 1s poll).
const METRICS_HISTORY_LIMIT = 300
const GROWTH_WINDOW_MS = 120_000

// JS heap snapshot read from the renderer's non-standard `performance.memory`
// (Chromium-only). Read at the callsite and passed in so this module stays pure.
export type RendererHeap = { usedBytes: number; totalBytes: number }

export type MetricsSample = {
  sampledAt: number
  rendererCpuPercent: number
  rendererRssBytes: number
  mainCpuPercent: number
  mainRssBytes: number
  gpuRssBytes: number
  childRssBytes: number
  totalRssBytes: number
  rendererHeapUsedBytes: number | null
  rendererHeapTotalBytes: number | null
  // OS-wide memory at sample time (the real OOM predictor on a shared machine).
  // Null until the first out-of-band system-memory sample lands in the snapshot.
  systemMemory: SystemMemorySample | null
}

export type MetricsDiff = {
  elapsedMs: number
  rendererCpuPercent: number
  rendererRssBytes: number
  totalRssBytes: number
  rendererHeapUsedBytes: number | null
}

// Running maxima since the panel opened, updated on
// every appended sample and never bounded by the rolling-history window. This is
// the "catch the spike that already got reclaimed" signal: a point-in-time RSS
// can read low while a recent peak is what actually triggered an OOM.
export type MetricsPeaks = {
  totalRssBytes: number
  childRssBytes: number
  // Null until a sample carrying system memory is seen.
  systemUsedBytes: number | null
  systemUtilizationRatio: number | null
  // When the total-RSS peak was observed (for context).
  totalRssAt: number | null
}

export type GrowthRates = {
  windowMs: number
  sampleCount: number
  // Linear (last − first) / elapsed, scaled to bytes per minute. Null when there
  // are fewer than two samples in the window to draw a slope from.
  rssBytesPerMin: number | null
  heapBytesPerMin: number | null
}

// Sum each process kind across all instances (there can be several renderers /
// utilities). Totals are the headline; per-kind drives the sparklines.
export function deriveMetricsSample(snapshot: ProcessMetricsSnapshot, heap: RendererHeap | null): MetricsSample {
  let rendererCpuPercent = 0
  let rendererRssBytes = 0
  let mainCpuPercent = 0
  let mainRssBytes = 0
  let gpuRssBytes = 0
  let childRssBytes = 0
  let totalRssBytes = 0
  for (const process of snapshot.processes) {
    totalRssBytes += process.memoryBytes
    if (process.kind === 'renderer') {
      rendererCpuPercent += process.cpuPercent
      rendererRssBytes += process.memoryBytes
    } else if (process.kind === 'main') {
      mainCpuPercent += process.cpuPercent
      mainRssBytes += process.memoryBytes
    } else if (process.kind === 'gpu') {
      gpuRssBytes += process.memoryBytes
    } else if (process.kind === 'agent' || process.kind === 'terminal' || process.kind === 'helper') {
      childRssBytes += process.memoryBytes
    }
  }
  return {
    sampledAt: snapshot.sampledAt,
    rendererCpuPercent: Math.round(rendererCpuPercent * 10) / 10,
    rendererRssBytes,
    mainCpuPercent: Math.round(mainCpuPercent * 10) / 10,
    mainRssBytes,
    gpuRssBytes,
    childRssBytes,
    totalRssBytes,
    rendererHeapUsedBytes: heap?.usedBytes ?? null,
    rendererHeapTotalBytes: heap?.totalBytes ?? null,
    systemMemory: snapshot.systemMemory ?? null,
  }
}

export function diffMetricsSamples(baseline: MetricsSample, current: MetricsSample): MetricsDiff {
  return {
    elapsedMs: current.sampledAt - baseline.sampledAt,
    rendererCpuPercent: Math.round((current.rendererCpuPercent - baseline.rendererCpuPercent) * 10) / 10,
    rendererRssBytes: current.rendererRssBytes - baseline.rendererRssBytes,
    totalRssBytes: current.totalRssBytes - baseline.totalRssBytes,
    rendererHeapUsedBytes:
      current.rendererHeapUsedBytes !== null && baseline.rendererHeapUsedBytes !== null
        ? current.rendererHeapUsedBytes - baseline.rendererHeapUsedBytes
        : null,
  }
}

// The page samples every second or so, and a few megabytes between two samples
// reads as gigabytes an hour. No rate is given until the samples span this long.
const GROWTH_MIN_SPAN_MS = 30_000

// Slope over the window as bytes/min — a sustained positive RSS/heap slope under
// steady workload is the leak signal. First-vs-last keeps it cheap and obvious.
export function computeGrowthRates(
  input: readonly MetricsSample[],
  options: { windowMs?: number; now?: number } = {},
): GrowthRates {
  const now = options.now ?? Date.now()
  const windowMs = options.windowMs ?? GROWTH_WINDOW_MS
  const scoped = input.filter((sample) => now - sample.sampledAt <= windowMs)
  if (scoped.length < 2) {
    return { windowMs, sampleCount: scoped.length, rssBytesPerMin: null, heapBytesPerMin: null }
  }
  const first = scoped[0]
  const last = scoped[scoped.length - 1]
  const elapsedMs = last.sampledAt - first.sampledAt
  if (elapsedMs < GROWTH_MIN_SPAN_MS) {
    return { windowMs, sampleCount: scoped.length, rssBytesPerMin: null, heapBytesPerMin: null }
  }
  const elapsedMin = elapsedMs / 60_000
  const rssBytesPerMin = Math.round((last.totalRssBytes - first.totalRssBytes) / elapsedMin)
  const heapBytesPerMin =
    last.rendererHeapUsedBytes !== null && first.rendererHeapUsedBytes !== null
      ? Math.round((last.rendererHeapUsedBytes - first.rendererHeapUsedBytes) / elapsedMin)
      : null
  return { windowMs, sampleCount: scoped.length, rssBytesPerMin, heapBytesPerMin }
}

const samples: MetricsSample[] = []
let baseline: MetricsSample | null = null

const peaks: MetricsPeaks = {
  totalRssBytes: 0,
  childRssBytes: 0,
  systemUsedBytes: null,
  systemUtilizationRatio: null,
  totalRssAt: null,
}

function updatePeaks(sample: MetricsSample): void {
  if (sample.totalRssBytes > peaks.totalRssBytes) {
    peaks.totalRssBytes = sample.totalRssBytes
    peaks.totalRssAt = sample.sampledAt
  }
  if (sample.childRssBytes > peaks.childRssBytes) {
    peaks.childRssBytes = sample.childRssBytes
  }
  const sys = sample.systemMemory
  if (sys) {
    if (peaks.systemUsedBytes === null || sys.usedBytes > peaks.systemUsedBytes) {
      peaks.systemUsedBytes = sys.usedBytes
    }
    if (peaks.systemUtilizationRatio === null || sys.utilizationRatio > peaks.systemUtilizationRatio) {
      peaks.systemUtilizationRatio = sys.utilizationRatio
    }
  }
}

export function appendMetricsSample(sample: MetricsSample): void {
  samples.push(sample)
  if (samples.length > METRICS_HISTORY_LIMIT) {
    samples.splice(0, samples.length - METRICS_HISTORY_LIMIT)
  }
  updatePeaks(sample)
}

export function getMetricsPeaks(): MetricsPeaks {
  return { ...peaks }
}

export function getMetricsHistory(): MetricsSample[] {
  return [...samples]
}

export function setMetricsBaseline(sample: MetricsSample | null): void {
  baseline = sample
}

export function getMetricsBaseline(): MetricsSample | null {
  return baseline
}

// Reads the renderer's non-standard heap counters when present (Chromium). Kept
// here so the component does not repeat the `performance.memory` shape guard.
export function readRendererHeap(): RendererHeap | null {
  const memory = (performance as unknown as { memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number } }).memory
  if (!memory || typeof memory.usedJSHeapSize !== 'number' || typeof memory.totalJSHeapSize !== 'number') return null
  return { usedBytes: memory.usedJSHeapSize, totalBytes: memory.totalJSHeapSize }
}
