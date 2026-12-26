import React from 'react'

import type { ProcessMetricSample } from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'
import { formatBytes } from '../../utils/diagnostics/formatDiagnosticsReport'
import type { HealthFinding } from '../../utils/diagnostics/healthSummary'
import {
  getMetricsHistory,
  type GrowthRates,
  type MetricsPeaks,
  type MetricsSample,
} from '../../utils/diagnostics/metricsHistoryStore'
import { processGroups } from '../../utils/diagnostics/tabSummaries'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { GhostButton, LoadingLine } from '../ui'
import { Table } from '../ui/Table'
import { ROW_CLASS, Section, Td, Th, Tile, Tiles, Verdict } from './diagnosticsParts'
import { Sparkline } from './Sparkline'

const words = copy.diagnostics.diagnosticsMemory

export type MemoryTrend = {
  current: MetricsSample | null
  baseline: MetricsSample | null
  growth: GrowthRates
  peaks: MetricsPeaks | null
}

/** How much memory BuildDog uses, whether that is a problem, and what uses it. */
export function DiagnosticsMemory({
  findings,
  trend,
  processes,
  now,
  onToggleBaseline,
}: {
  findings: HealthFinding[]
  trend: MemoryTrend
  processes: ProcessMetricSample[] | null
  now: number
  onToggleBaseline: () => void
}) {
  const memory = findings.filter((finding) => finding.id === 'memory' || finding.id === 'growth')
  // What is wrong leads; with nothing wrong, how much it uses does.
  const lead = memory.find((finding) => finding.state === 'attention') ?? memory[0]
  const { current, baseline, peaks } = trend
  if (!lead || !current) return <LoadingLine label={words.measuring} />
  const computer = current.systemMemory
  const change = baseline ? current.totalRssBytes - baseline.totalRssBytes : 0
  const changed = formatBytes(Math.abs(change))
  const groups = processGroups(processes ?? [])
  return (
    <>
      <Verdict {...lead} />
      <Tiles>
        <Tile label={words.builddog} value={formatBytes(current.totalRssBytes)} />
        {peaks && peaks.totalRssBytes > 0 ? <Tile label={words.most} value={formatBytes(peaks.totalRssBytes)} /> : null}
        {computer ? (
          <>
            <Tile
              label={words.computer}
              value={`${Math.round(computer.utilizationRatio * 100)}%`}
              note={words.usedOf(formatBytes(computer.usedBytes), formatBytes(computer.totalBytes))}
              flagged={lead.id === 'memory' && lead.state === 'attention'}
            />
            <Tile label={words.free} value={formatBytes(computer.availableBytes)} />
          </>
        ) : null}
      </Tiles>
      {groups.length > 0 ? (
        <Section title={words.whatUsesIt}>
          <Table>
            <thead>
              <tr>
                <Th>{words.part}</Th>
                <Th numeric>{words.programs}</Th>
                <Th numeric>{words.processor}</Th>
                <Th numeric>{words.memory}</Th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.label} className={ROW_CLASS}>
                  <Td>{group.label}</Td>
                  <Td numeric>{group.count}</Td>
                  <Td numeric>{Math.round(group.cpuPercent)}%</Td>
                  <Td numeric>{formatBytes(group.memoryBytes)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Section>
      ) : null}
      <Section
        title={words.overTime}
        action={
          <GhostButton size="xs" onClick={onToggleBaseline}>
            {baseline ? words.stopComparing : words.compareFromNow}
          </GhostButton>
        }
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta tabular-nums text-[color:var(--text-muted)]">
          <Sparkline
            values={getMetricsHistory().map((sample) => sample.totalRssBytes)}
            reach={[0, 0]}
            title={words.overTimeChart}
            width={220}
            height={28}
            className="text-[color:var(--accent-primary)]"
          />
          <span>
            {baseline
              ? words.sinceTheMark(
                  formatRelativeMsAgo(baseline.sampledAt, now),
                  change === 0 ? words.noChange : change > 0 ? words.more(changed) : words.less(changed),
                )
              : words.whatComparingDoes}
          </span>
        </div>
      </Section>
    </>
  )
}
