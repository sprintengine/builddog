// In-memory ring buffer of recent perf events emitted by `logPerfEvent`. Renderer
// -local (no IPC): every perf event already fires in the renderer, and the panel
// runs in the same process. Bounded so a long session cannot grow it without
// limit. The aggregator turns raw samples into per scope·event p50/p95/max/count
// so bursty costs (e.g. a folder scan's elapsedMs) become visible instead of
// scrolling past in the console.
const PERF_EVENT_HISTORY_LIMIT = 1000

export type PerfEventSample = {
  scope: string
  event: string
  // Duration carried on the event's `elapsedMs` payload field, when present.
  // Events without a duration still count toward `count`.
  elapsedMs: number | null
  recordedAt: number
}

export type PerfEventRollupRow = {
  scope: string
  event: string
  count: number
  // Percentiles/max over the durations seen in the window; null when no sample
  // in the group carried an elapsedMs.
  p50Ms: number | null
  p95Ms: number | null
  maxMs: number | null
  // Most recent sample's duration and timestamp.
  lastMs: number | null
  lastAt: number
}

const samples: PerfEventSample[] = []
const listeners = new Set<() => void>()

export function recordPerfEvent(scope: string, event: string, elapsedMs: number | null, recordedAt = Date.now()): void {
  samples.push({ scope, event, elapsedMs, recordedAt })
  if (samples.length > PERF_EVENT_HISTORY_LIMIT) {
    samples.splice(0, samples.length - PERF_EVENT_HISTORY_LIMIT)
  }
  for (const listener of listeners) listener()
}

export function getPerfEventSamples(): PerfEventSample[] {
  return [...samples]
}

// Nearest-rank percentile over an ascending-sorted array. Returns null for an
// empty input so callers can render "—" rather than a misleading 0.
export function percentile(sortedAsc: readonly number[], p: number): number | null {
  if (sortedAsc.length === 0) return null
  const rank = Math.ceil((p / 100) * sortedAsc.length)
  const index = Math.min(sortedAsc.length - 1, Math.max(0, rank - 1))
  return sortedAsc[index]
}

export function aggregatePerfEvents(
  input: readonly PerfEventSample[],
  options: { windowMs?: number; now?: number } = {},
): PerfEventRollupRow[] {
  const now = options.now ?? Date.now()
  const windowMs = options.windowMs
  const scoped = windowMs === undefined ? input : input.filter((sample) => now - sample.recordedAt <= windowMs)

  type Group = {
    scope: string
    event: string
    durations: number[]
    count: number
    lastMs: number | null
    lastAt: number
  }
  const byKey = new Map<string, Group>()
  for (const sample of scoped) {
    const key = `${sample.scope}\0${sample.event}`
    let group = byKey.get(key)
    if (!group) {
      group = { scope: sample.scope, event: sample.event, durations: [], count: 0, lastMs: null, lastAt: 0 }
      byKey.set(key, group)
    }
    group.count += 1
    if (sample.elapsedMs !== null && Number.isFinite(sample.elapsedMs)) group.durations.push(sample.elapsedMs)
    if (sample.recordedAt >= group.lastAt) {
      group.lastAt = sample.recordedAt
      group.lastMs = sample.elapsedMs
    }
  }

  const rows = [...byKey.values()].map((group) => {
    const sorted = [...group.durations].sort((a, b) => a - b)
    return {
      scope: group.scope,
      event: group.event,
      count: group.count,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      maxMs: sorted.length > 0 ? sorted[sorted.length - 1] : null,
      lastMs: group.lastMs,
      lastAt: group.lastAt,
    }
  })

  // Worst p95 first (the spikes operators chase), then by call volume; rows with
  // no duration sort last but stay visible for their counts.
  rows.sort((a, b) => (b.p95Ms ?? -1) - (a.p95Ms ?? -1) || b.count - a.count)
  return rows
}
