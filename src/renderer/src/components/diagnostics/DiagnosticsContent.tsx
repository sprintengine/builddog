import { activeWorkspaceIdOfWindow } from '../../store/windowChatViews'
import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ProcessMetricsSnapshot, TerminalReapEvent, WorkspaceMemorySample } from '../../../../shared/electron-api'
import { Badge, EmptyState, OutlineButton, Heading } from '../ui'
import { Select } from '../ui/Select'
import { Table } from '../ui/Table'
import { Tabs, TabPanel, type TabItem } from '../ui/Tabs'
import {
  getLiveTerminalSessionsSnapshot,
  refreshTerminalSessions,
  useTerminalSessions,
} from '../../hooks/useTerminalSessions'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import {
  aggregateDiagnostics,
  LARGE_REPLAY_WARNING_BYTES,
  sortTerminalDiagnosticsRows,
  type TerminalDiagnosticsRow,
  type TerminalDiagnosticsSortKey,
  type TerminalDiagnosticsWarning,
} from '../../utils/diagnostics/aggregateDiagnostics'
import {
  getReplayProfiles,
  subscribeReplayProfiles,
  type ReplayProfileEntry,
} from '../../utils/diagnostics/replayProfileStore'
import { formatBytes, formatDiagnosticsReport } from '../../utils/diagnostics/formatDiagnosticsReport'
import { aggregatePerfEvents, getPerfEventSamples } from '../../utils/diagnostics/perfEventStore'
import { getLongTaskSamples, startLongTaskObserver, summarizeLongTasks } from '../../utils/diagnostics/longTaskStore'
import { getFrameSamples, startFrameMonitor, summarizeFrameStats } from '../../utils/diagnostics/frameStatsStore'
import { healthSummary } from '../../utils/diagnostics/healthSummary'
import { DiagnosticsOverview } from './DiagnosticsOverview'
import { DiagnosticsChats, type RunningChat } from './DiagnosticsChats'
import { DiagnosticsInternals, shortId } from './DiagnosticsInternals'
import { DiagnosticsMemory } from './DiagnosticsMemory'
import { DiagnosticsSpeed } from './DiagnosticsSpeed'
import { Section, Td, Th, Tile, Tiles, Verdict, WarnMetric } from './diagnosticsParts'
import {
  appendMetricsSample,
  computeGrowthRates,
  deriveMetricsSample,
  getMetricsBaseline,
  getMetricsHistory,
  getMetricsPeaks,
  readRendererHeap,
  setMetricsBaseline,
} from '../../utils/diagnostics/metricsHistoryStore'
import { diffIpcSnapshots, type IpcThroughput } from '../../utils/diagnostics/ipcThroughputStore'
import { getTerminalWriteSamples, summarizeTerminalThroughput } from '../../utils/diagnostics/terminalThroughputStore'
import { collectScrollbackFootprint } from '../../utils/diagnostics/terminalInstanceRegistry'
import type { IpcStatsSnapshot } from '../../../../shared/electron-api'
import { workspaceSyncApi } from '../../studio/workspaceSync'
import { copy as appCopy } from '../../../../shared/copy'

// Poll process metrics once a second while the panel is mounted. Both surfaces
// (overlay + standalone window) mount this only while visible, so this interval
// — and the IPC traffic — exist only while the operator is looking.
const PROCESS_METRICS_POLL_MS = 1000

type Props = {
  // Surface-specific buttons rendered in the header (e.g. Pop-out, Close). The
  // Copy button is owned here so every surface gets it.
  headerActions?: React.ReactNode
  /** Names the dialog that this is the whole of. */
  titleId?: string
}

const WARNING_LABEL: Record<TerminalDiagnosticsWarning, string> = {
  'hidden-but-visible': appCopy.diagnostics.diagnosticsContent.hiddenWorkspaceRuntimeVisible,
  'large-replay': appCopy.diagnostics.diagnosticsContent.replayOver(formatBytes(LARGE_REPLAY_WARNING_BYTES)),
  'long-idle': appCopy.diagnostics.diagnosticsContent.live6hAndIdle,
  stale: appCopy.diagnostics.diagnosticsContent.notSeen24h,
}

const WARNING_SHORT: Record<TerminalDiagnosticsWarning, string> = {
  'hidden-but-visible': appCopy.diagnostics.diagnosticsContent.hiddenVisible,
  'large-replay': appCopy.diagnostics.diagnosticsContent.muchSavedOutput,
  'long-idle': appCopy.diagnostics.diagnosticsContent.idle6h,
  stale: appCopy.diagnostics.diagnosticsContent.unseen24h,
}

const SORT_OPTIONS: { key: TerminalDiagnosticsSortKey; label: string }[] = [
  { key: 'retained', label: appCopy.diagnostics.diagnosticsContent.retainedReplay },
  { key: 'warnings', label: appCopy.diagnostics.diagnosticsContent.warnings },
  { key: 'activity', label: appCopy.diagnostics.diagnosticsContent.activity },
  { key: 'lastOutput', label: appCopy.diagnostics.diagnosticsContent.lastOutput },
  { key: 'workspace', label: appCopy.diagnostics.diagnosticsContent.workspace },
]

const REAP_REASON_LABEL: Record<TerminalReapEvent['reason'], string> = {
  'idle-suspend': appCopy.diagnostics.diagnosticsContent.idleSuspend,
  'idle-dispose': appCopy.diagnostics.diagnosticsContent.idleDispose,
  'stale-dispose': appCopy.diagnostics.diagnosticsContent.staleDispose,
}

// Coarse human duration for the idle/unseen window that triggered a reap.
function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—'
  const totalMinutes = Math.round(ms / 60_000)
  if (totalMinutes < 60) return `${totalMinutes}m`
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
}

type SyncContext = {
  workspaceNames: Map<string, string>
  activeWorkspaceIds: Set<string>
}

const EMPTY_SYNC: SyncContext = { workspaceNames: new Map(), activeWorkspaceIds: new Set() }

function activityLabel(activity: TerminalDiagnosticsRow['activity']): string {
  switch (activity.kind) {
    case 'working':
      return appCopy.diagnostics.diagnosticsContent.isActive
    case 'idle':
      return appCopy.diagnostics.diagnosticsContent.isIdle
    case 'failed':
      return `failed (${activity.exitCode})`
    case 'exited':
      return `exited (${activity.exitCode})`
  }
}

// Workspace names + per-window active ids come from the workspace-sync snapshot
// (IPC-broadcast to every window) rather than the renderer zustand store, so a
// standalone diagnostics window — which never mounts WorkspaceManager — sees the
// same truth as the in-app overlay, including which workspaces are on-screen.
function useWorkspaceSyncContext(): SyncContext {
  const [context, setContext] = useState<SyncContext>(EMPTY_SYNC)

  useEffect(() => {
    let cancelled = false
    const refresh = () => {
      workspaceSyncApi
        .workspaceSyncGetSnapshot()
        .then((snapshot) => {
          if (cancelled) return
          const workspaceNames = new Map<string, string>()
          for (const workspace of snapshot.state.workspaces) workspaceNames.set(workspace.id, workspace.name)
          const activeWorkspaceIds = new Set<string>()
          for (const win of snapshot.state.workspaceWindows) {
            const active = activeWorkspaceIdOfWindow(snapshot.state, win)
            if (active) activeWorkspaceIds.add(active)
          }
          setContext({ workspaceNames, activeWorkspaceIds })
        })
        .catch(() => {})
    }
    refresh()
    // Workspace sync events are infrequent (window/workspace lifecycle, active
    // switches); refetch the compact snapshot on each rather than diffing, and
    // on each reconnect, which may be to a Studio that restarted.
    const unsubscribe = workspaceSyncApi.onWorkspaceSyncEvent(
      () => refresh(),
      () => refresh(),
    )
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  return context
}

type DiagnosticTabId = 'overview' | 'memory' | 'rendering' | 'terminals' | 'workspaces' | 'subsystems'

const DIAGNOSTIC_TABS: TabItem<DiagnosticTabId>[] = [
  { id: 'overview', label: appCopy.diagnostics.diagnosticsContent.overview },
  { id: 'memory', label: appCopy.diagnostics.diagnosticsContent.memory },
  { id: 'rendering', label: appCopy.diagnostics.diagnosticsContent.rendering },
  { id: 'terminals', label: appCopy.diagnostics.diagnosticsContent.terminals },
  { id: 'workspaces', label: appCopy.diagnostics.diagnosticsContent.workspaces },
  { id: 'subsystems', label: appCopy.diagnostics.diagnosticsContent.subsystems },
]

const DIAGNOSTIC_TAB_STORAGE_KEY = 'builddog.diagnostics.activeTab'

function isDiagnosticTabId(value: string | null): value is DiagnosticTabId {
  return value !== null && DIAGNOSTIC_TABS.some((tab) => tab.id === value)
}

export default function DiagnosticsContent({ headerActions, titleId }: Props) {
  // Keep lifecycle changes immediate through the semantic subscription, but do
  // not re-render Diagnostics for every high-churn live broadcast. The existing
  // one-second sample clock below reads the latest live snapshot, including the
  // retainedOutputBytes / visible / lastOutputAt fields omitted by the semantic
  // signature. Diagnostics remains current without becoming part of the hot path
  // it is trying to observe.
  useTerminalSessions()
  const sessions = getLiveTerminalSessionsSnapshot()
  const { workspaceNames, activeWorkspaceIds } = useWorkspaceSyncContext()

  const [metrics, setMetrics] = useState<ProcessMetricsSnapshot | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [sortKey, setSortKey] = useState<TerminalDiagnosticsSortKey>('retained')
  const [profiles, setProfiles] = useState<ReplayProfileEntry[]>(() => getReplayProfiles())
  const [copied, setCopied] = useState(false)
  // Bumped whenever the baseline is set/cleared so the trend memo recomputes.
  const [baselineNonce, setBaselineNonce] = useState(0)
  const [ipcThroughput, setIpcThroughput] = useState<IpcThroughput | null>(null)
  const prevIpcRef = useRef<IpcStatsSnapshot | null>(null)
  const tabsIdPrefix = useId()
  const [activeTab, setActiveTab] = useState<DiagnosticTabId>(() => {
    try {
      const stored = window.localStorage.getItem(DIAGNOSTIC_TAB_STORAGE_KEY)
      if (isDiagnosticTabId(stored)) return stored
    } catch {
      // localStorage can throw in restricted contexts; fall back to the default.
    }
    return 'overview'
  })
  const handleTabChange = (id: DiagnosticTabId) => {
    setActiveTab(id)
    try {
      window.localStorage.setItem(DIAGNOSTIC_TAB_STORAGE_KEY, id)
    } catch {
      // Persisting the last-active tab is best-effort.
    }
  }

  useEffect(() => {
    let cancelled = false
    const poll = () => {
      const ipcSnapshot = window.api.diagnosticsGetIpcStats?.()
      // The sessions broadcast carries only what changed, and output timing and
      // retained bytes are not a change worth a broadcast; this panel is where
      // they are read, so it asks for the full list on its own clock.
      void refreshTerminalSessions().catch(() => {})
      window.api
        .diagnosticsGetProcessMetrics()
        .then((snapshot) => {
          if (cancelled) return
          const sampledAt = Date.now()
          setMetrics(snapshot)
          setNow(sampledAt)
          // Feed the rolling history (with this renderer's JS heap) so the trend,
          // growth-rate, and baseline-diff all read from one append-only series.
          appendMetricsSample(deriveMetricsSample(snapshot, readRendererHeap()))
          if (ipcSnapshot) {
            setIpcThroughput(diffIpcSnapshots(prevIpcRef.current, ipcSnapshot))
            prevIpcRef.current = ipcSnapshot
          }
        })
        .catch(() => {
          if (!cancelled) setNow(Date.now())
        })
    }
    poll()
    const id = window.setInterval(poll, PROCESS_METRICS_POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])

  // Rendering instrumentation is intentionally opt-in. Keeping a Performance
  // Observer and a continuous rAF callback alive on every Diagnostics tab makes
  // the panel perturb the workload it is measuring, especially on high-refresh
  // displays. Selecting Speed, or Internals, which shows the same figures in
  // full, starts both; leaving disposes both.
  const measures = activeTab === 'rendering' || activeTab === 'subsystems'
  useEffect(() => {
    if (!measures) return
    return startLongTaskObserver()
  }, [measures])

  useEffect(() => {
    if (!measures) return
    return startFrameMonitor()
  }, [measures])

  useEffect(() => subscribeReplayProfiles(() => setProfiles(getReplayProfiles())), [])

  const perfRollup = useMemo(() => aggregatePerfEvents(getPerfEventSamples(), { now }), [now])
  const longTaskSummary = useMemo(() => summarizeLongTasks(getLongTaskSamples(), { now }), [now])
  const frameStats = useMemo(() => summarizeFrameStats(getFrameSamples(), { now }), [now])
  const scrollback = useMemo(() => collectScrollbackFootprint(), [now])
  // Series for the memory-trend sparklines, drawn from the same rolling history
  // the growth slope uses. Refreshed on the 1s tick.
  const memorySparklines = useMemo(() => {
    const history = getMetricsHistory()
    return {
      rendererRss: history.map((sample) => sample.rendererRssBytes),
      gpuRss: history.map((sample) => sample.gpuRssBytes),
      heap: history.map((sample) => sample.rendererHeapUsedBytes ?? 0),
    }
  }, [now])
  // Recent raw frame durations (ms) for the frames sparkline — spikes = stutter.
  const frameDurations = useMemo(() => getFrameSamples().map((sample) => sample.durationMs), [now])
  const metricsTrend = useMemo(() => {
    const history = getMetricsHistory()
    return {
      current: history.length > 0 ? history[history.length - 1] : null,
      baseline: getMetricsBaseline(),
      growth: computeGrowthRates(history, { now }),
      peaks: getMetricsPeaks(),
    }
    // baselineNonce participates so a baseline set/clear refreshes the diff.
  }, [now, baselineNonce])

  const handleToggleBaseline = () => {
    setMetricsBaseline(getMetricsBaseline() ? null : metricsTrend.current)
    setBaselineNonce((value) => value + 1)
  }

  const aggregation = useMemo(
    () => aggregateDiagnostics({ sessions, activeWorkspaceIds, workspaceNames, now }),
    [sessions, activeWorkspaceIds, workspaceNames, now],
  )

  // Real per-workspace process RSS, attributed in main from the pty subtrees.
  // Joined into the Workspaces tab by id; absent until the first sample lands.
  const workspaceMemoryById = useMemo(() => {
    const map = new Map<string, WorkspaceMemorySample>()
    for (const sample of metrics?.workspaceMemory ?? []) map.set(sample.workspaceId, sample)
    return map
  }, [metrics])

  // Every chat that runs something, whether that is an agent, whose memory main
  // reports, or a terminal, which this window lists: heaviest first.
  const chats = useMemo<RunningChat[]>(() => {
    const terminals = new Map(aggregation.workspaces.map((workspace) => [workspace.workspaceId, workspace]))
    return [...new Set([...workspaceMemoryById.keys(), ...terminals.keys()])]
      .map((id) => {
        const memory = workspaceMemoryById.get(id)
        return {
          id,
          name: workspaceNames.get(id) ?? appCopy.diagnostics.diagnosticsContent.unnamedChat,
          memoryBytes: memory?.totalMemoryBytes ?? null,
          openedAt: memory?.becameLiveAt ?? null,
          terminals: terminals.get(id) ?? null,
        }
      })
      .sort((a, b) => (b.memoryBytes ?? 0) - (a.memoryBytes ?? 0) || a.name.localeCompare(b.name))
  }, [aggregation.workspaces, workspaceMemoryById, workspaceNames])

  const sortedRows = useMemo(() => sortTerminalDiagnosticsRows(aggregation.rows, sortKey), [aggregation.rows, sortKey])

  // Terminals that are runtime-visible while their workspace is off-screen — the
  // set whose write throughput is "wasted" rendering work.
  const terminalThroughput = useMemo(() => {
    const hiddenSessionIds = new Set(aggregation.rows.filter((row) => row.hiddenButVisible).map((row) => row.sessionId))
    return summarizeTerminalThroughput(getTerminalWriteSamples(), { hiddenSessionIds, now })
  }, [aggregation.rows, now])

  const handleCopy = () => {
    // Snapshot `now` at copy time so the report's relative timestamps match what
    // the user saw when they clicked.
    const report = formatDiagnosticsReport({
      aggregation,
      metrics,
      profiles,
      perfEvents: perfRollup,
      longTasks: longTaskSummary,
      frameStats,
      metricsTrend,
      ipc: ipcThroughput,
      terminalThroughput,
      scrollback,
      now: Date.now(),
    })
    void window.api
      .clipboardWriteText(report)
      .then(() => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1500)
      })
      .catch((error) => {
        console.error('[Diagnostics] Failed to copy report to clipboard:', error)
      })
  }

  const totals = aggregation.totals
  const findings = useMemo(
    () =>
      healthSummary({
        history: getMetricsHistory(),
        runningTerminals: totals.liveTerminalCount,
        forgottenTerminals: aggregation.rows.filter((row) => row.warnings.includes('long-idle')).length,
      }),
    // The history is one append-only list; `now` moves with every sample of it.
    [aggregation.rows, totals.liveTerminalCount, now],
  )
  const terminalFinding = findings.find((finding) => finding.id === 'terminals')
  const allMemory = metricsTrend.current?.totalRssBytes ?? 0
  const heaviestChats = chats
    .filter((chat) => (chat.memoryBytes ?? 0) > 0)
    .slice(0, 5)
    .map((chat) => ({
      id: chat.id,
      name: chat.name,
      memory: formatBytes(chat.memoryBytes ?? 0),
      // Of all that BuildDog uses, so that small chats look small.
      share: allMemory > 0 ? Math.min(1, (chat.memoryBytes ?? 0) / allMemory) : 0,
    }))

  return (
    <div data-control-tab-scope className="flex h-full flex-col overflow-hidden text-meta">
      <div className="flex items-start justify-between gap-4 px-6 pb-2 pt-5">
        <div className="min-w-0">
          <h2 id={titleId} className="text-title font-semibold tracking-tight text-[color:var(--text-strong)]">
            {appCopy.diagnostics.diagnosticsContent.performanceDiagnostics}
          </h2>
          <p className="mt-1 text-meta text-[color:var(--text-muted)]">
            {appCopy.diagnostics.diagnosticsContent.whatThisIs}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <OutlineButton size="sm" onClick={handleCopy}>
            {copied
              ? appCopy.diagnostics.diagnosticsContent.copied
              : appCopy.diagnostics.diagnosticsContent.copyForABugReport}
          </OutlineButton>
          {headerActions}
        </div>
      </div>

      <Tabs
        ariaLabel={appCopy.diagnostics.diagnosticsContent.diagnosticsSections}
        items={DIAGNOSTIC_TABS}
        value={activeTab}
        onChange={handleTabChange}
        idPrefix={tabsIdPrefix}
        className="shrink-0 px-6"
      />

      <div className="flex flex-1 flex-col overflow-y-auto px-6 py-4">
        <TabPanel idPrefix={tabsIdPrefix} tabId="overview" active={activeTab === 'overview'}>
          <DiagnosticsOverview findings={findings} chats={heaviestChats} />
        </TabPanel>

        {/* Memory */}
        <TabPanel
          idPrefix={tabsIdPrefix}
          tabId="memory"
          active={activeTab === 'memory'}
          className="flex flex-col gap-4"
        >
          <DiagnosticsMemory
            findings={findings}
            trend={metricsTrend}
            processes={metrics?.processes ?? null}
            now={now}
            onToggleBaseline={handleToggleBaseline}
          />
        </TabPanel>

        {/* Rendering */}
        <TabPanel
          idPrefix={tabsIdPrefix}
          tabId="rendering"
          active={activeTab === 'rendering'}
          className="flex flex-col gap-4"
        >
          <DiagnosticsSpeed frames={frameStats} pauses={longTaskSummary} durations={frameDurations} />
        </TabPanel>

        {/* Terminals */}
        <TabPanel
          idPrefix={tabsIdPrefix}
          tabId="terminals"
          active={activeTab === 'terminals'}
          className="flex flex-col gap-4"
        >
          {aggregation.rows.length === 0 && !metrics?.reapEvents?.length ? (
            <EmptyState
              title={appCopy.diagnostics.diagnosticsContent.noTerminalsRunning}
              body={appCopy.diagnostics.diagnosticsContent.whenATerminalShows}
            />
          ) : terminalFinding ? (
            <Verdict {...terminalFinding} />
          ) : null}
          {aggregation.rows.length > 0 ? (
            <Tiles>
              <Tile label={appCopy.diagnostics.diagnosticsContent.live} value={String(totals.liveTerminalCount)} />
              <Tile
                label={appCopy.diagnostics.diagnosticsContent.runtimeVisible}
                value={String(totals.visibleTerminalCount)}
              />
              <Tile
                label={appCopy.diagnostics.diagnosticsContent.retainedReplay}
                value={formatBytes(totals.totalRetainedReplayBytes)}
                note={appCopy.diagnostics.diagnosticsContent.mostInOne(formatBytes(totals.largestRetainedReplayBytes))}
              />
              <Tile
                label={appCopy.diagnostics.diagnosticsContent.worthALook}
                value={String(totals.warningCount)}
                flagged={totals.warningCount > 0}
              />
            </Tiles>
          ) : null}
          {sortedRows.length > 0 ? (
            <section>
              <div className="mb-1 flex items-center justify-between">
                <Heading step="group" level={2}>
                  {appCopy.diagnostics.diagnosticsContent.terminals2(aggregation.rows.length)}
                </Heading>
                <div className="flex items-center gap-1.5 text-micro text-[color:var(--text-muted)]">
                  <span>{appCopy.diagnostics.diagnosticsContent.sort}</span>
                  <Select<TerminalDiagnosticsSortKey>
                    ariaLabel={appCopy.diagnostics.diagnosticsContent.sortTerminalsBy}
                    items={SORT_OPTIONS.map((option) => ({ value: option.key, label: option.label }))}
                    value={sortKey}
                    onChange={setSortKey}
                  />
                </div>
              </div>
              <Table>
                <thead>
                  <tr>
                    <Th>{appCopy.diagnostics.diagnosticsContent.workspace}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.agentTerm}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.kind}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.alive}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.activity}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.vis}</Th>
                    <Th numeric>{appCopy.diagnostics.diagnosticsContent.retained}</Th>
                    <Th numeric>{appCopy.diagnostics.diagnosticsContent.limit}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.tier}</Th>
                    <Th numeric>{appCopy.diagnostics.diagnosticsContent.lastOutput}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.warnings}</Th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((row) => (
                    <tr
                      key={row.sessionId}
                      // The warning badges in the last cell carry the row's
                      // state; a tinted row ground said it a second time.
                      className="border-b border-[color:var(--border-subtle)]"
                    >
                      <Td title={row.workspaceId ?? undefined}>
                        {row.workspaceName ??
                          (row.workspaceId ? appCopy.diagnostics.diagnosticsContent.unnamedChat : '—')}
                      </Td>
                      <Td title={row.sessionId}>{shortId(row.agentId ?? row.terminalId ?? row.sessionId)}</Td>
                      <Td>{row.cli ? `${row.kind}·${row.cli}` : row.kind}</Td>
                      <Td>
                        {row.processAlive
                          ? appCopy.diagnostics.diagnosticsContent.yes
                          : appCopy.diagnostics.diagnosticsContent.no}
                      </Td>
                      <Td>{activityLabel(row.activity)}</Td>
                      <Td>
                        {row.hiddenButVisible ? (
                          <WarnMetric
                            flagged
                            label={appCopy.diagnostics.diagnosticsContent.runtimeVisibleButWorkspaceIs}
                          >
                            {appCopy.diagnostics.diagnosticsContent.hidden}
                          </WarnMetric>
                        ) : row.visible ? (
                          appCopy.diagnostics.diagnosticsContent.yes
                        ) : (
                          appCopy.diagnostics.diagnosticsContent.no
                        )}
                      </Td>
                      <Td numeric>{formatBytes(row.retainedOutputBytes)}</Td>
                      <Td numeric>{row.replayLimitBytes !== null ? formatBytes(row.replayLimitBytes) : '—'}</Td>
                      <Td>{row.historyTier ?? '—'}</Td>
                      <Td numeric>{formatRelativeMsAgo(row.lastOutputAt, now) || '—'}</Td>
                      <Td>
                        {row.warnings.length > 0 ? (
                          <span className="flex flex-wrap gap-1">
                            {row.warnings.map((warning) => (
                              <Badge key={warning} tone="warn" ariaLabel={WARNING_LABEL[warning]}>
                                {WARNING_SHORT[warning]}
                              </Badge>
                            ))}
                          </span>
                        ) : (
                          <span className="text-[color:var(--text-subtle)]">—</span>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </section>
          ) : null}

          {/* Reaped terminals — audit trail of what the main-process reaper
            suspended/disposed this session, and from which workspace. */}
          {metrics?.reapEvents && metrics.reapEvents.length > 0 ? (
            <Section title={appCopy.diagnostics.diagnosticsContent.reapedTerminals(metrics.reapEvents.length)}>
              <Table>
                <thead>
                  <tr>
                    <Th numeric>{appCopy.diagnostics.diagnosticsContent.reaped}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.workspace}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.agentTerm}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.kind}</Th>
                    <Th>{appCopy.diagnostics.diagnosticsContent.reason}</Th>
                    <Th numeric>{appCopy.diagnostics.diagnosticsContent.idleUnseen}</Th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.reapEvents.map((event: TerminalReapEvent) => (
                    <tr
                      key={`${event.sessionId}-${event.reapedAt}`}
                      className="border-b border-[color:var(--border-subtle)]"
                    >
                      <Td numeric>
                        {formatRelativeMsAgo(event.reapedAt, now) || appCopy.diagnostics.diagnosticsContent.justNow}
                      </Td>
                      <Td title={event.workspaceId ?? undefined}>
                        {event.workspaceId
                          ? (workspaceNames.get(event.workspaceId) ??
                            appCopy.diagnostics.diagnosticsContent.unnamedChat)
                          : '—'}
                      </Td>
                      <Td title={event.sessionId}>{shortId(event.agentId ?? event.terminalId ?? event.sessionId)}</Td>
                      <Td>{event.cli ? `${event.kind}·${event.cli}` : event.kind}</Td>
                      <Td>{REAP_REASON_LABEL[event.reason]}</Td>
                      <Td numeric>
                        {event.idleMs !== undefined
                          ? formatDurationMs(event.idleMs)
                          : event.unseenMs !== undefined
                            ? formatDurationMs(event.unseenMs)
                            : '—'}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Section>
          ) : null}
        </TabPanel>

        {/* Workspaces — per-workspace resident memory + terminal rollup */}
        <TabPanel
          idPrefix={tabsIdPrefix}
          tabId="workspaces"
          active={activeTab === 'workspaces'}
          className="flex flex-col gap-4"
        >
          <DiagnosticsChats chats={chats} now={now} />
        </TabPanel>

        {/* Subsystems */}
        <TabPanel
          idPrefix={tabsIdPrefix}
          tabId="subsystems"
          active={activeTab === 'subsystems'}
          className="flex flex-col gap-4"
        >
          <DiagnosticsInternals
            metrics={metrics}
            trend={metricsTrend}
            growing={findings.some((finding) => finding.id === 'growth' && finding.state === 'attention')}
            sparklines={memorySparklines}
            pauses={longTaskSummary}
            frames={frameStats}
            frameDurations={frameDurations}
            perfEvents={perfRollup}
            scrollback={scrollback}
            throughput={terminalThroughput}
            ipc={ipcThroughput}
            replays={profiles}
            now={now}
          />
        </TabPanel>
      </div>
    </div>
  )
}
