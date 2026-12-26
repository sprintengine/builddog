import { copy } from '../../../../shared/copy'
import { formatBytes } from './formatDiagnosticsReport'
import type { MetricsSample } from './metricsHistoryStore'

// Diagnostics' first page: is anything slow, short of memory or left running,
// in a sentence each, with what to do about it. The figures behind these are on
// the other tabs. A warning here has to be worth acting on, so each one asks for
// a condition that lasted: a single high sample is only a program doing its work.

export type HealthFinding = {
  id: 'memory' | 'growth' | 'processor' | 'terminals'
  state: 'fine' | 'attention' | 'measuring'
  title: string
  detail: string
}

const COMPUTER_MEMORY_FULL = 0.92
export const GROWTH_WATCH_MS = 60_000
const GROWTH_WARN_BYTES_PER_MIN = 100 * 1024 * 1024
const BUSY_SAMPLES = 10
const BUSY_CPU_PERCENT = 80

const words = copy.diagnostics.healthSummary
/** An amount of memory as a person says it: in the units that a computer's own is shown in. */
export const memorySize = (bytes: number) => formatBytes(bytes).replace('iB', 'B')

export function healthSummary(input: {
  /** Oldest first, about one a second. */
  history: readonly MetricsSample[]
  runningTerminals: number
  /** Terminals that have run, and done nothing, for over six hours. */
  forgottenTerminals: number
}): HealthFinding[] {
  const { history, runningTerminals, forgottenTerminals } = input
  const last = history.at(-1)
  if (!last) return []
  return [
    memory(last),
    growth(history, last),
    processor(history, last),
    {
      id: 'terminals',
      state: forgottenTerminals > 0 ? 'attention' : 'fine',
      title: forgottenTerminals > 0 ? words.forgottenTerminals(forgottenTerminals) : words.terminals(runningTerminals),
      detail: forgottenTerminals > 0 ? words.closeTheOnes : words.theyStopOnTheirOwn,
    },
  ]
}

function memory(last: MetricsSample): HealthFinding {
  const used = words.uses(memorySize(last.totalRssBytes))
  const computer = last.systemMemory
  if (!computer) return { id: 'memory', state: 'fine', title: used, detail: words.allItsPrograms }
  const percent = Math.round(computer.utilizationRatio * 100)
  const full = computer.utilizationRatio >= COMPUTER_MEMORY_FULL
  return {
    id: 'memory',
    state: full ? 'attention' : 'fine',
    title: full ? words.computerIsNearlyFull(percent) : used,
    detail: full ? words.freeSomeMemory(memorySize(last.totalRssBytes)) : words.computerUses(percent),
  }
}

function growth(history: readonly MetricsSample[], last: MetricsSample): HealthFinding {
  const watched = history.filter((sample) => last.sampledAt - sample.sampledAt <= GROWTH_WATCH_MS + 5_000)
  const first = watched[0] ?? last
  const middle = watched[Math.floor(watched.length / 2)] ?? last
  const span = last.sampledAt - first.sampledAt
  if (span < GROWTH_WATCH_MS)
    return { id: 'growth', state: 'measuring', title: words.measuringGrowth, detail: words.takesAMinute }
  const perMinute = ((last.totalRssBytes - first.totalRssBytes) / span) * 60_000
  // Risen in both halves: one jump, such as a chat being opened, is not growth.
  const half = perMinute / 4
  const keepsRising =
    perMinute > GROWTH_WARN_BYTES_PER_MIN &&
    middle.totalRssBytes - first.totalRssBytes > half &&
    last.totalRssBytes - middle.totalRssBytes > half
  return keepsRising
    ? { id: 'growth', state: 'attention', title: words.growing(memorySize(perMinute)), detail: words.ifItGoesOn }
    : { id: 'growth', state: 'fine', title: words.steady, detail: words.overTheLastMinute }
}

function processor(history: readonly MetricsSample[], last: MetricsSample): HealthFinding {
  const cpuOf = (sample: MetricsSample) => sample.rendererCpuPercent + sample.mainCpuPercent
  const recent = history.slice(-BUSY_SAMPLES)
  const busy = recent.length === BUSY_SAMPLES && recent.every((sample) => cpuOf(sample) > BUSY_CPU_PERCENT)
  return {
    id: 'processor',
    state: busy ? 'attention' : 'fine',
    title: busy ? words.busy : words.notBusy,
    detail: busy ? words.whyBusy : words.processorShare(Math.round(cpuOf(last))),
  }
}
