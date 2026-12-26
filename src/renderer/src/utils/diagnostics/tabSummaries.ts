import type { ProcessMetricSample } from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'
import { formatBytes } from './formatDiagnosticsReport'
import type { FrameStatsSummary } from './frameStatsStore'
import type { LongTaskSummary } from './longTaskStore'

// What each Diagnostics tab says before its figures: whether anything is wrong,
// and what to do. The first page's own findings are in healthSummary.ts.

export type TabSummary = { state: 'fine' | 'attention' | 'measuring'; title: string; detail: string }

const words = copy.diagnostics.tabSummaries

/** Under this the picture is seen to stutter. */
const SMOOTH_FPS = 50
/** A second or so of frames, before the rate says anything. */
const FRAMES_TO_JUDGE = 60
/** A pause this long is felt as the window not answering; a shorter one goes by. */
const FELT_PAUSE_MS = 200

/** How far back the pauses are counted, which is only as far as they were watched for. */
export const PAUSES_WINDOW_MS = 60_000

/** `watchedMs`: how long pauses have been watched for. One from before then is not known of, so it is not denied. */
export function speedSummary(frames: FrameStatsSummary, pauses: LongTaskSummary, watchedMs: number): TabSummary {
  const since = pausesSince(watchedMs)
  const longest = Math.round(pauses.maxMs ?? 0)
  if (longest >= FELT_PAUSE_MS)
    return { state: 'attention', title: words.windowStopped(seconds(longest)), detail: words.whatToDoWhenSlow }
  if (frames.fps === null || frames.frameCount < FRAMES_TO_JUDGE)
    return { state: 'measuring', title: words.measuringSpeed, detail: words.takesASecond }
  if (frames.fps < SMOOTH_FPS) return { state: 'attention', title: words.notSmooth, detail: words.whatToDoWhenSlow }
  return {
    state: 'fine',
    title: words.smooth,
    detail: pauses.count > 0 ? words.shortPauses(pauses.count, since) : words.noPauses(since),
  }
}

/** "in the last minute", once a whole minute has been watched. */
function pausesSince(watchedMs: number): string {
  return watchedMs >= PAUSES_WINDOW_MS ? words.inTheLastMinute : words.sinceYouOpenedThis
}

/** "0.3 seconds": a pause as a person counts it. */
export function seconds(ms: number): string {
  return words.seconds((ms / 1000).toFixed(ms < 10_000 ? 1 : 0))
}

export function chatsSummary(chats: number, memoryBytes: number): TabSummary {
  return {
    state: 'fine',
    title: words.chatsRunning(chats),
    detail: memoryBytes > 0 ? words.chatsUse(formatBytes(memoryBytes)) : words.chatsRunAgents,
  }
}

export type ProcessGroup = { label: string; count: number; cpuPercent: number; memoryBytes: number }

/**
 * BuildDog's processes by the job they do, heaviest first. A computer runs a
 * dozen for one window, named by the system for its own use ("Utility", "GPU"),
 * so the ones with one job are one row; each is on the Internals tab.
 */
export function processGroups(processes: readonly ProcessMetricSample[]): ProcessGroup[] {
  const groups = new Map<string, ProcessGroup>()
  for (const process of processes) {
    const label = jobOf(process)
    const group = groups.get(label) ?? { label, count: 0, cpuPercent: 0, memoryBytes: 0 }
    group.count += 1
    group.cpuPercent += process.cpuPercent
    group.memoryBytes += process.memoryBytes
    groups.set(label, group)
  }
  return [...groups.values()].sort((a, b) => b.memoryBytes - a.memoryBytes)
}

function jobOf(process: ProcessMetricSample): string {
  const name = process.name ?? ''
  switch (process.kind) {
    case 'main':
      return words.jobs.app
    case 'renderer':
      return words.jobs.windows
    case 'gpu':
      return words.jobs.drawing
    case 'utility':
      if (/server/iu.test(name)) return words.jobs.server
      if (/network/iu.test(name)) return words.jobs.network
      return words.jobs.helpers
    case 'agent':
      return name || words.jobs.agents
    case 'terminal':
      return words.jobs.terminals
    case 'helper':
      return words.jobs.agentTools
    case 'other':
      if (/^git(-|$)/iu.test(name)) return words.jobs.git
      if (/^(electron|builddog|chrome|zygote)/iu.test(name)) return words.jobs.helpers
      return words.jobs.otherPrograms
  }
}
