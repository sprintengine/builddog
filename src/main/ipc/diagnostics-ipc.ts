import { app, type IpcMain } from 'electron'
import type {
  DiagnosticLogEntry,
  DiagnosticLogInput,
  ProcessMetricSample,
  ProcessMetricsSnapshot,
  SystemMemorySample,
  WorkspaceMemorySample,
} from '../../shared/electron-api'
import { CHILD_PROCESS_SAMPLE_THROTTLE_MS, sampleChildProcessMetrics } from '../child-process-metrics'
import { collectProcessMetrics, type RawProcessMetric } from '../process-metrics'
import { sampleSystemMemory, SYSTEM_MEMORY_SAMPLE_THROTTLE_MS } from '../system-memory'
import { sampleThreadCounts, THREAD_SAMPLE_THROTTLE_MS } from '../thread-counts'
import { listRecentReapEvents } from '../terminal-reap-log'
import { sampleWorkspaceMemory, WORKSPACE_MEMORY_SAMPLE_THROTTLE_MS, type TerminalRootInfo } from '../workspace-memory'

/**
 * A sample that costs a process spawn (`ps` on macOS), kept off the panel's 1 s
 * poll: `latest` is attached as it stands, and `refresh` takes another at most
 * once per `throttleMs`, never awaited. A failed sample keeps the last good one.
 */
function throttledSample<T, Args extends unknown[]>(
  initial: T,
  throttleMs: number,
  sample: (...args: Args) => Promise<T>,
): { readonly latest: T; refresh(...args: Args): void } {
  let latest = initial
  let sampledAt = 0
  let inFlight = false
  return {
    get latest() {
      return latest
    },
    refresh(...args) {
      if (inFlight || Date.now() - sampledAt < throttleMs) return
      inFlight = true
      void sample(...args)
        .then((next) => {
          latest = next
          sampledAt = Date.now()
        })
        .catch(() => undefined)
        .finally(() => {
          inFlight = false
        })
    },
  }
}

type DiagnosticsIpcDependencies = {
  writeDiagnosticLog(input: DiagnosticLogInput): Promise<DiagnosticLogEntry>
  openDiagnosticsLogsFolder(): Promise<{ opened: true; path: string }>
  openDiagnosticsWindow(): void
  // The server's terminals and headless conversation child processes (Claude
  // SDK sessions), shaped alike, for the per-workspace memory attribution.
  listProcessRoots: () => TerminalRootInfo[]
}

export function registerDiagnosticsIpc(ipcMain: IpcMain, deps: DiagnosticsIpcDependencies): void {
  const threadCounts = throttledSample<ReadonlyMap<number, number>, [readonly number[]]>(
    new Map(),
    THREAD_SAMPLE_THROTTLE_MS,
    sampleThreadCounts,
  )
  const childProcesses = throttledSample<readonly ProcessMetricSample[], [readonly number[]]>(
    [],
    CHILD_PROCESS_SAMPLE_THROTTLE_MS,
    (pids) => sampleChildProcessMetrics(process.pid, pids),
  )
  const systemMemory = throttledSample<SystemMemorySample | undefined, []>(
    undefined,
    SYSTEM_MEMORY_SAMPLE_THROTTLE_MS,
    sampleSystemMemory,
  )
  // Per-workspace memory reads the live roots at each sample, so it follows spawns and suspends.
  const workspaceMemory = throttledSample<WorkspaceMemorySample[], []>([], WORKSPACE_MEMORY_SAMPLE_THROTTLE_MS, () =>
    sampleWorkspaceMemory(deps.listProcessRoots()),
  )

  ipcMain.handle('diagnostics:log', async (_, input: DiagnosticLogInput) => {
    return deps.writeDiagnosticLog(input)
  })

  ipcMain.handle('diagnostics:open-logs-folder', async () => {
    return deps.openDiagnosticsLogsFolder()
  })

  // Request-only (no broadcast loop): the performance panel polls this ~once a
  // second while open and stops when it closes, so there is no main-process
  // cost while the panel is closed.
  ipcMain.handle('diagnostics:get-process-metrics', (): ProcessMetricsSnapshot => {
    // Attach the main process's V8 heap detail (getAppMetrics only carries the OS
    // working set). process.pid here is the Browser process, matching that entry's
    // pid so the collector merges it onto the right row.
    const heap = process.memoryUsage()
    // collectProcessMetrics owns the (safely guarded) getAppMetrics call; attach
    // the current OS-derived caches, then refresh them off the hot path for the
    // next poll using the Electron pids it actually returned.
    const snapshot = collectProcessMetrics(
      () => app.getAppMetrics() as unknown as RawProcessMetric[],
      Date.now(),
      { pid: process.pid, heapUsedBytes: heap.heapUsed, heapTotalBytes: heap.heapTotal },
      threadCounts.latest,
      childProcesses.latest,
    )
    const electronPids = snapshot.processes
      .filter((metric) => metric.type !== 'Child')
      .map((metric) => metric.pid)
      .filter((pid) => Number.isInteger(pid))
    threadCounts.refresh(electronPids)
    childProcesses.refresh(electronPids)
    systemMemory.refresh()
    workspaceMemory.refresh()
    const reapEvents = listRecentReapEvents()
    return {
      ...snapshot,
      systemMemory: systemMemory.latest,
      workspaceMemory: workspaceMemory.latest,
      ...(reapEvents.length > 0 ? { reapEvents } : {}),
    }
  })

  ipcMain.handle('diagnostics:open-window', () => {
    deps.openDiagnosticsWindow()
  })
}
