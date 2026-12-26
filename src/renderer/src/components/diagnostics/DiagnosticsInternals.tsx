import React from 'react'

import type { ProcessMetricKind, ProcessMetricsSnapshot } from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'
import { formatBytes } from '../../utils/diagnostics/formatDiagnosticsReport'
import type { FrameStatsSummary } from '../../utils/diagnostics/frameStatsStore'
import type { IpcThroughput } from '../../utils/diagnostics/ipcThroughputStore'
import type { LongTaskSummary } from '../../utils/diagnostics/longTaskStore'
import type { PerfEventRollupRow } from '../../utils/diagnostics/perfEventStore'
import type { ReplayProfileEntry } from '../../utils/diagnostics/replayProfileStore'
import type { ScrollbackFootprint } from '../../utils/diagnostics/terminalInstanceRegistry'
import type { TerminalThroughput } from '../../utils/diagnostics/terminalThroughputStore'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { Heading } from '../ui'
import { Table } from '../ui/Table'
import type { MemoryTrend } from './DiagnosticsMemory'
import { Note, ROW_CLASS, Section, Td, Th, WarnMetric } from './diagnosticsParts'
import { Sparkline } from './Sparkline'

const words = copy.diagnostics.diagnosticsContent

const KIND_LABEL: Record<ProcessMetricKind, string> = {
  main: words.main,
  renderer: words.renderer2,
  gpu: 'GPU',
  utility: words.utility,
  agent: words.agent,
  terminal: words.terminal,
  helper: words.helper,
  other: words.other,
}

function formatPerMin(value: number | null): string {
  if (value === null) return '—'
  return value === 0 ? '0 B/min' : `${value > 0 ? '+' : '−'}${formatBytes(Math.abs(value))}/min`
}

function msOrDash(value: number | null): string {
  return value === null ? '—' : String(Math.round(value))
}

/** A session's or a terminal's id, short enough to read in a row; the whole one is the cell's tooltip. */
export function shortId(id: string): string {
  return id.length > 8 ? `…${id.slice(-6)}` : id
}

/**
 * The figures as the code names them: processes, timed steps, channels. The one
 * tab that is not for the person using the app, and it says so first.
 */
export function DiagnosticsInternals({
  metrics,
  trend,
  growing,
  sparklines,
  pauses,
  frames,
  frameDurations,
  perfEvents,
  scrollback,
  throughput,
  ipc,
  replays,
  now,
}: {
  metrics: ProcessMetricsSnapshot | null
  trend: MemoryTrend
  growing: boolean
  sparklines: { rendererRss: number[]; gpuRss: number[]; heap: number[] }
  pauses: LongTaskSummary
  frames: FrameStatsSummary
  frameDurations: number[]
  perfEvents: PerfEventRollupRow[]
  scrollback: ScrollbackFootprint
  throughput: TerminalThroughput
  ipc: IpcThroughput | null
  replays: ReplayProfileEntry[]
  now: number
}) {
  return (
    <>
      <div>
        <Heading step="section" level={2}>
          {words.forDevelopers}
        </Heading>
        <p className="mt-0.5 text-meta text-[color:var(--text-muted)]">{words.whatInternalsAre}</p>
      </div>
      {/* Process metrics */}
      <Section title={words.processes}>
        {metrics && metrics.processes.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>{words.kind}</Th>
                <Th numeric>{words.pID}</Th>
                <Th>{words.typeName}</Th>
                <Th numeric>{words.cPU2}</Th>
                <Th numeric>{words.reportedMemory}</Th>
                <Th numeric>{words.threads}</Th>
                <Th numeric>{words.fDs}</Th>
              </tr>
            </thead>
            <tbody>
              {metrics.processes.map((process) => (
                <tr key={process.pid} className={ROW_CLASS}>
                  <Td>{KIND_LABEL[process.kind]}</Td>
                  <Td numeric>{process.pid}</Td>
                  <Td title={process.name}>{process.name ? `${process.type} · ${process.name}` : process.type}</Td>
                  <Td numeric>{process.cpuPercent.toFixed(1)}</Td>
                  <Td numeric>{formatBytes(process.memoryBytes)}</Td>
                  <Td numeric>{process.threads ?? '—'}</Td>
                  <Td numeric>{process.fileDescriptors ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Note>{words.processMetricsUnavailable}</Note>
        )}
      </Section>

      {/* Memory trend + baseline diff */}
      <Section title={words.memorySamples}>
        {trend.current ? (
          <div className="flex flex-col gap-1 text-meta text-[color:var(--text-default)]">
            <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
              <span>
                {words.reportedProcessMemory2(<strong key="total">{formatBytes(trend.current.totalRssBytes)}</strong>)}
              </span>
              <span>{words.rendererMemory(formatBytes(trend.current.rendererRssBytes))}</span>
              <span>{words.mainMemory(formatBytes(trend.current.mainRssBytes))}</span>
              <span>{words.gpuMemory(formatBytes(trend.current.gpuRssBytes))}</span>
              <span>{words.childrenMemory(formatBytes(trend.current.childRssBytes))}</span>
              {trend.current.rendererHeapUsedBytes !== null && (
                <span>{words.rendererJSHeap(formatBytes(trend.current.rendererHeapUsedBytes))}</span>
              )}
            </div>
            {trend.current.systemMemory && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                <span>
                  {words.estimatedSystemUtilization(
                    <strong key="percent">{Math.round(trend.current.systemMemory.utilizationRatio * 100)}%</strong>,
                    formatBytes(trend.current.systemMemory.usedBytes),
                    formatBytes(trend.current.systemMemory.totalBytes),
                  )}
                </span>
                <span>{words.estimatedAvailable(formatBytes(trend.current.systemMemory.availableBytes))}</span>
                {trend.current.systemMemory.compressedBytes > 0 && (
                  <span>{words.compressedMemory(formatBytes(trend.current.systemMemory.compressedBytes))}</span>
                )}
                {trend.current.systemMemory.swapUsedBytes > 0 && (
                  <span>{words.swapMemory(formatBytes(trend.current.systemMemory.swapUsedBytes))}</span>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-micro text-[color:var(--text-subtle)]">
              <span className="flex items-center gap-1 text-[color:var(--text-muted)]">
                {words.rendererTrend}
                <Sparkline values={sparklines.rendererRss} title={words.rendererRSSOverRecentSamples} />
              </span>
              <span className="flex items-center gap-1 text-[color:var(--text-muted)]">
                {words.gpuTrend}
                <Sparkline values={sparklines.gpuRss} title={words.gPURSSOverRecentSamples} />
              </span>
              {trend.current.rendererHeapUsedBytes !== null && (
                <span className="flex items-center gap-1 text-[color:var(--text-muted)]">
                  {words.heapTrend}
                  <Sparkline values={sparklines.heap} title={words.rendererJSHeapOverRecent} />
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums text-[color:var(--text-muted)]">
              <span>
                {words.growth(
                  Math.round(trend.growth.windowMs / 1000),
                  <WarnMetric key="rss" flagged={growing} label={words.rSSIsGrowing}>
                    {formatPerMin(trend.growth.rssBytesPerMin)}
                  </WarnMetric>,
                )}
              </span>
              <span>{words.heapPerMin(formatPerMin(trend.growth.heapBytesPerMin))}</span>
              <span className="text-[color:var(--text-subtle)]">{words.samples(trend.growth.sampleCount)}</span>
            </div>
            {trend.peaks && trend.peaks.totalRssBytes > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums text-[color:var(--text-muted)]">
                <span>{words.peakThisSessionReportedMemory(formatBytes(trend.peaks.totalRssBytes))}</span>
                <span>{words.childrenMemory(formatBytes(trend.peaks.childRssBytes))}</span>
                {trend.peaks.systemUtilizationRatio !== null && (
                  <span>{words.estimatedUtilization(Math.round(trend.peaks.systemUtilizationRatio * 100))}</span>
                )}
              </div>
            )}
          </div>
        ) : (
          <Note>{words.collectingSamples}</Note>
        )}
      </Section>
      {/* Long tasks */}
      <Section title={words.longTasksMainThreadStalls(Math.round(pauses.windowMs / 1000))}>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-micro tabular-nums text-[color:var(--text-default)]">
          <WarnMetric flagged={pauses.count > 0} label={words.longTasksRecorded}>
            {words.count(<strong key="count">{pauses.count}</strong>)}
          </WarnMetric>
          <span>{words.blocking(pauses.totalBlockingMs)}</span>
          <span>{words.max(msOrDash(pauses.maxMs))}</span>
          <span>{words.p95(msOrDash(pauses.p95Ms))}</span>
          <span className="text-[color:var(--text-subtle)]">
            {words.lastLongTask(pauses.lastAt ? formatRelativeMsAgo(pauses.lastAt, now) : null)}
          </span>
        </div>
      </Section>

      {/* Frame cadence (rAF) — per-frame jank the longtask observer misses */}
      <Section title={words.renderingCadenceFramesLast(Math.round(frames.windowMs / 1000))}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-micro tabular-nums text-[color:var(--text-default)]">
          <WarnMetric flagged={frames.fps !== null && frames.fps < 50} label={words.frameRateBelow50}>
            {words.fPS(<strong key="fps">{frames.fps ?? '—'}</strong>)}
          </WarnMetric>
          <WarnMetric flagged={frames.longFrameCount > 0} label={words.longFramesRecorded}>
            {words.longFrames(frames.longFrameCount, frames.longFramePercent)}
          </WarnMetric>
          <span>{words.p95(msOrDash(frames.p95Ms))}</span>
          <span>{words.worst(msOrDash(frames.maxMs))}</span>
          <span className="text-[color:var(--text-subtle)]">{words.frames(frames.frameCount)}</span>
          <span className="text-[color:var(--text-muted)]">
            <Sparkline values={frameDurations} title={words.frameDurationsMs} />
          </span>
        </div>
      </Section>

      {/* Perf events rollup */}
      <Section title={words.perfEvents(perfEvents.length)}>
        {perfEvents.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>{words.scope}</Th>
                <Th>{words.event}</Th>
                <Th numeric>{words.count2}</Th>
                <Th numeric>{words.p50Ms}</Th>
                <Th numeric>{words.p95Ms}</Th>
                <Th numeric>{words.maxMs}</Th>
                <Th numeric>{words.lastMs}</Th>
              </tr>
            </thead>
            <tbody>
              {perfEvents.map((row) => (
                <tr key={`${row.scope}-${row.event}`} className={ROW_CLASS}>
                  <Td>{row.scope}</Td>
                  <Td>{row.event}</Td>
                  <Td numeric>{row.count}</Td>
                  <Td numeric>{msOrDash(row.p50Ms)}</Td>
                  <Td numeric>{msOrDash(row.p95Ms)}</Td>
                  <Td numeric>{msOrDash(row.maxMs)}</Td>
                  <Td numeric>{msOrDash(row.lastMs)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Note>{words.noPerfEventsYet}</Note>
        )}
      </Section>
      {/* Terminal scrollback + write throughput */}
      <Section title={words.terminalSubsystem}>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-micro tabular-nums text-[color:var(--text-default)]">
          <span>
            {words.scrollback(
              <strong key="instances">{scrollback.instanceCount}</strong>,
              scrollback.totalLines.toLocaleString(),
              formatBytes(scrollback.estimatedBytes),
            )}
          </span>
          <span>{words.writeTotal(formatBytes(throughput.totalBytesPerSec))}</span>
          <WarnMetric flagged={throughput.hiddenBytesPerSec > 0} label={words.hiddenTerminalsAreWriting}>
            {words.hiddenWrites(formatBytes(throughput.hiddenBytesPerSec))}
          </WarnMetric>
          <span>{words.visibleWrites(formatBytes(throughput.visibleBytesPerSec))}</span>
        </div>
      </Section>

      {/* IPC throughput */}
      <Section title={words.iPCThroughput(ipc ? ipc.channels.length : null)}>
        {ipc && ipc.channels.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>{words.channel}</Th>
                <Th numeric>{words.callsS}</Th>
                <Th numeric>{words.outS}</Th>
                <Th numeric>{words.eventsS}</Th>
                <Th numeric>{words.inS}</Th>
                <Th numeric>{words.totalCalls}</Th>
              </tr>
            </thead>
            <tbody>
              {ipc.channels.slice(0, 12).map((channel) => (
                <tr key={channel.name} className={ROW_CLASS}>
                  <Td title={channel.name}>{channel.name}</Td>
                  <Td numeric>{channel.callsPerSec}</Td>
                  <Td numeric>{formatBytes(channel.outBytesPerSec)}</Td>
                  <Td numeric>{channel.inEventsPerSec}</Td>
                  <Td numeric>{formatBytes(channel.inBytesPerSec)}</Td>
                  <Td numeric>{channel.totalCalls}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Note>{words.iPCAccountingNeedsDiagnosticsOn}</Note>
        )}
      </Section>

      {/* Replay replays */}
      <Section title={words.recentReplayProfiles(replays.length)}>
        {replays.length > 0 ? (
          <Table>
            <thead>
              <tr>
                <Th>{words.when}</Th>
                <Th>{words.session}</Th>
                <Th>{words.kind}</Th>
                <Th numeric>{words.payload}</Th>
                <Th numeric>{words.writes}</Th>
                <Th numeric>{words.totalMs}</Th>
                <Th numeric>{words.maxWriteMs}</Th>
                <Th numeric>{words.liveBuffered}</Th>
              </tr>
            </thead>
            <tbody>
              {replays.map((profile, index) => (
                <tr key={`${profile.sessionId}-${profile.recordedAt}-${index}`} className={ROW_CLASS}>
                  <Td numeric>{formatRelativeMsAgo(profile.recordedAt, now) || words.now}</Td>
                  <Td title={profile.sessionId}>
                    {shortId(profile.agentId ?? profile.terminalId ?? profile.sessionId)}
                  </Td>
                  <Td>{profile.kind}</Td>
                  <Td numeric>{formatBytes(profile.payloadBytes)}</Td>
                  <Td numeric>{profile.writeCount}</Td>
                  <Td numeric>{profile.totalReplayMs}</Td>
                  <Td numeric>{profile.maxWriteMs}</Td>
                  <Td numeric>{profile.liveBufferedCount}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Note>{words.noReplayProfilesHereThey}</Note>
        )}
      </Section>
    </>
  )
}
