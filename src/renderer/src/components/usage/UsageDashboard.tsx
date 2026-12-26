import React, { useEffect, useId, useMemo, useRef, useState, type JSX } from 'react'

import {
  formatUsageShare,
  formatUsageTokens,
  formatUsageUsd,
  formatUsageUsdAxis,
  usageAgentLabel,
  usageTokenTotal,
  type UsageAgentId,
  type UsageReport,
  type UsageReportMachine,
  type UsageReportModel,
} from '../../../../shared/usage-report'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'
import {
  EmptyState,
  IconButton,
  InlineNotice,
  MachineGlyph,
  OutlineButton,
  RefreshIcon,
  SegmentedControl,
  Select,
  Spinner,
  Tooltip,
  Heading,
  LoadingOverlay,
} from '../ui'
import { Meter } from '../ui/Meter'
import { Table } from '../ui/Table'
import { formatTimeOfDay } from '../../utils/clockFormat'
import { UsageChart } from './UsageChart'
import { UsageGlyph } from '../AppIcons'
import { UsageAgentKey } from './usageAgents'
import {
  USAGE_RANGES,
  usageCostParts,
  usageHasPeers,
  usageHeadline,
  usageMachineLine,
  usagePeriodRows,
  usageSeries,
  usageShortcut,
  usageTotalsRow,
  type UsageCostPart,
  type UsageMetric,
  type UsageRange,
  type UsageView,
  type UsageWindow,
} from './usageDashboardModel'
import { UsageLimitsView } from './UsageLimitsView'
import { useUsageReport } from './useUsageReport'
import { copy } from '../../../../shared/copy'
import { isGlobalShortcutSuppressedTarget } from '../../utils/keyboard'

// The usage dashboard (owner ruling 2026-10-10): what every agent CLI on this
// machine has spent, in money and in tokens, and the subscription limits the
// agents report. Machines paired over the tailnet add what they spent
// (2026-10-21), with a row each and a filter to one; the limits stay this
// machine's, since a subscription's limits are read where its agent runs.
// Opened from the account menu at the rail's foot, as a page in the main area
// (owner, 2026-12-03): the chats stay in the sidebar beside it, the chat under
// it stays as it was, and Back or a chat returns to work. Only its name rides the
// window's top strip: the views, the filters and Refresh head the page itself
// (owner ruling 2026-12-22), above the figures that they change.
//
// Cost is an API estimate: what the tokens would have cost at list price. A
// subscription is billed by plan, so on one the figure says what the plan was
// worth, not what was charged. The words "API estimate" beside the figure say
// so; how it was priced is not spelled out on screen.

const VIEWS: Array<{ value: UsageView; label: string }> = [
  { value: 'cost', label: copy.usage.usageDashboard.cost },
  { value: 'tokens', label: copy.usage.usageDashboard.tokens },
  { value: 'limits', label: copy.usage.usageDashboard.limits },
]

// The choice of view and range outlives the dashboard for this session of
// the window: reopening it shows what was last looked at.
let lastView: UsageView = 'cost'
let lastRange: UsageRange = '30d'
let lastMachine: string | null = null
let lastAgent: UsageAgentId | null = null
// The agents to choose from: those of the last report that counted every one,
// since a report of one agent names that one alone.
let knownAgents: UsageAgentId[] = []

const ALL_MACHINES = 'all'
const ALL_AGENTS = 'all'

const MONTH_DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const WEEKDAY_MONTH_DAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })

function formatPeriod(start: number, unit: UsageWindow['unit']): string {
  return unit === 'hour' ? formatTimeOfDay(start) : MONTH_DAY.format(start)
}

function formatValue(metric: UsageMetric): (value: number) => string {
  return metric === 'cost' ? formatUsageUsd : formatUsageTokens
}

export default function UsageDashboard(): JSX.Element {
  const [view, setView] = useState<UsageView>(lastView)
  const [range, setRange] = useState<UsageRange>(lastRange)
  const [machine, setMachine] = useState<string | null>(lastMachine)
  const [agent, setAgent] = useState<UsageAgentId | null>(lastAgent)
  const state = useUsageReport(range, machine, undefined, true, agent)
  const metric: UsageMetric = view === 'tokens' ? 'tokens' : 'cost'
  const report = state.answer?.report ?? null
  // A machine since forgotten is not a filter any more.
  useEffect(() => {
    if (machine && report && !report.machines.some((entry) => entry.id === machine)) {
      lastMachine = null
      setMachine(null)
    }
  }, [machine, report])

  // The dashboard's own keys (`usageShortcut`): the views and the ranges,
  // while the dashboard is shown and nothing that takes typing has focus.
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return
      if (isGlobalShortcutSuppressedTarget(event.target)) return
      const root = rootRef.current
      if (!root || root.closest('[inert], [aria-hidden="true"]')) return
      if (root.checkVisibility?.({ visibilityProperty: true }) === false) return
      const picked = usageShortcut(event, window.api?.platform === 'darwin')
      if (!picked) return
      event.preventDefault()
      if ('view' in picked) {
        lastView = picked.view
        setView(picked.view)
      } else if (view !== 'limits') {
        lastRange = picked.range
        setRange(picked.range)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view])

  if (report && !agent) knownAgents = report.agents.map((entry) => entry.id)
  const agents = agent && !knownAgents.includes(agent) ? [...knownAgents, agent] : knownAgents

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl
        ariaLabel={copy.usage.usageDashboard.usageView}
        items={VIEWS}
        value={view}
        onChange={(next) => {
          lastView = next
          setView(next)
        }}
      />
      {/* Limits are now, on this machine: nothing here narrows them. The filters
          fade and keep their place, so switching views never moves the row. */}
      <div className="ml-auto flex min-w-0 items-center gap-2">
        <div
          inert={view === 'limits'}
          className={`flex flex-wrap items-center gap-2 transition-opacity duration-150 motion-reduce:transition-none ${
            view === 'limits' ? 'opacity-0' : ''
          }`}
        >
          {/* Only with another machine to count. */}
          {report && usageHasPeers(report) ? (
            <Select
              ariaLabel={copy.usage.usageDashboard.machine}
              size="md"
              items={[
                { value: ALL_MACHINES, label: copy.usage.usageDashboard.allMachines },
                ...report.machines.map((entry) => ({
                  value: entry.id,
                  label: entry.status === 'local' ? copy.usage.usageDashboard.thisMachine(entry.label) : entry.label,
                })),
              ]}
              value={machine ?? ALL_MACHINES}
              onChange={(next) => {
                const chosen = next === ALL_MACHINES ? null : next
                lastMachine = chosen
                setMachine(chosen)
              }}
            />
          ) : null}
          {/* Only with more than one agent to tell apart. */}
          {agents.length > 1 ? (
            <Select
              ariaLabel={copy.usage.usageDashboard.agent}
              size="md"
              items={[
                { value: ALL_AGENTS, label: copy.usage.usageDashboard.allAgents },
                ...agents.map((id) => ({ value: id, label: usageAgentLabel(id) })),
              ]}
              value={agent ?? ALL_AGENTS}
              onChange={(next) => {
                const chosen = next === ALL_AGENTS ? null : next
                lastAgent = chosen
                setAgent(chosen)
              }}
            />
          ) : null}
          <SegmentedControl
            ariaLabel={copy.usage.usageDashboard.period}
            items={[...USAGE_RANGES]}
            value={range}
            onChange={(next) => {
              lastRange = next
              setRange(next)
            }}
          />
        </div>
        <Tooltip content={copy.usage.usageDashboard.refreshUsage} placement="bottom">
          <IconButton
            size="md"
            aria-label={copy.usage.usageDashboard.refreshUsage}
            busy={state.loading}
            onClick={state.refresh}
          >
            <RefreshIcon className="icon-md" />
          </IconButton>
        </Tooltip>
      </div>
    </div>
  )

  return (
    <GlobalSurfaceShell ariaLabel={copy.usage.usageDashboard.usage} bar={{ title: copy.usage.usageDashboard.usage }}>
      <div ref={rootRef} className="h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-8 py-6">
          {controls}
          {view === 'limits' ? (
            <UsageLimitsView />
          ) : (
            <UsageSpend
              metric={metric}
              answer={state.answer}
              loading={state.loading}
              asking={state.asking}
              filtered={machine !== null || agent !== null}
              onShowLongest={
                range === '90d'
                  ? null
                  : () => {
                      lastRange = '90d'
                      setRange('90d')
                    }
              }
              error={state.error}
              onRetry={state.refresh}
            />
          )}
        </div>
      </div>
    </GlobalSurfaceShell>
  )
}

function UsageSpend({
  metric,
  answer,
  loading,
  asking,
  filtered,
  onShowLongest,
  error,
  onRetry,
}: {
  metric: UsageMetric
  answer: { report: UsageReport; window: UsageWindow } | null
  loading: boolean
  asking: boolean
  filtered: boolean
  /** Shows the longest period, or null when it is the one shown. */
  onShowLongest: (() => void) | null
  error: string | null
  onRetry: () => void
}): JSX.Element {
  const notice = error ? (
    <InlineNotice
      tone="error"
      title={copy.usage.usageDashboard.usageCouldNotBeRead}
      detail={error}
      action={<OutlineButton onClick={onRetry}>{copy.usage.usageDashboard.tryAgain}</OutlineButton>}
    />
  ) : null
  if (!answer) {
    return notice ?? <LoadingOverlay label={copy.usage.usageDashboard.readingYourAgentsSessionLogs} />
  }
  const { report, window } = answer
  const machines = usageHasPeers(report) ? (
    <UsageMachines report={report} metric={metric} asking={asking} muted={loading} />
  ) : null
  if (usageTokenTotal(report.totals.tokens) === 0 && report.totals.costUsd === 0) {
    // Nothing counted yet, and the logs are being read for the first time.
    if (report.scanning && !notice)
      return <LoadingOverlay label={copy.usage.usageDashboard.readingYourAgentsSessionLogs} />
    const anyLogs = filtered || machines !== null || report.sources.some((source) => source.found > 0)
    return (
      <>
        {notice}
        <EmptyState
          glyph={<UsageGlyph className="icon-lg" />}
          title={
            anyLogs ? copy.usage.usageDashboard.noUsageInThisPeriod : copy.usage.usageDashboard.noAgentSessionsOnThis
          }
          body={
            anyLogs
              ? onShowLongest
                ? copy.usage.usageDashboard.pickALongerPeriodTo
                : undefined
              : copy.usage.usageDashboard.usageAppearsOnceClaudeCode
          }
          action={
            anyLogs && onShowLongest ? (
              <OutlineButton onClick={onShowLongest}>{copy.usage.usageDashboard.show90Days}</OutlineButton>
            ) : undefined
          }
        />
        {machines}
      </>
    )
  }
  return (
    <>
      {notice}
      <UsageOverview report={report} window={window} metric={metric} muted={loading} />
      {machines}
      <UsageTotals report={report} />
      {metric === 'cost' ? <UsageCostSplit report={report} /> : null}
      <UsageBreakdown report={report} window={window} metric={metric} />
    </>
  )
}

function UsageOverview({
  report,
  window,
  metric,
  muted,
}: {
  report: UsageReport
  window: UsageWindow
  metric: UsageMetric
  muted: boolean
}): JSX.Element {
  const format = formatValue(metric)
  const series = useMemo(() => usageSeries(report, window, metric), [report, window, metric])
  const headline = usageHeadline(report, metric)
  const agents = [...report.agents].sort((a, b) =>
    metric === 'cost'
      ? b.costUsd - a.costUsd || usageTokenTotal(b.tokens) - usageTokenTotal(a.tokens)
      : usageTokenTotal(b.tokens) - usageTokenTotal(a.tokens),
  )
  const tokenTotal = usageTokenTotal(report.totals.tokens)
  const chartTitle =
    window.unit === 'hour'
      ? metric === 'cost'
        ? copy.usage.usageDashboard.hourlyCost
        : copy.usage.usageDashboard.hourlyProcessedTokens
      : metric === 'cost'
        ? copy.usage.usageDashboard.dailyCost
        : copy.usage.usageDashboard.dailyProcessedTokens
  return (
    <section
      aria-label={copy.usage.usageDashboard.overview}
      className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(260px,320px)_minmax(0,1fr)]"
    >
      <div className={`flex min-w-0 flex-col gap-6 ${muted ? 'opacity-50' : ''}`}>
        <div className="flex flex-col gap-1">
          <div className="text-display leading-tight font-semibold tracking-tight text-[color:var(--text-strong)]">
            {format(headline)}
          </div>
          <div className="flex items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
            <span className="tabular-nums">{copy.usage.usageDashboard.sessionCount(report.totals.sessions)}</span>
            {metric === 'cost' ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{copy.usage.usageDashboard.aPIEstimate}</span>
              </>
            ) : null}
          </div>
        </div>
        <ul className="m-0 flex list-none flex-col gap-4 p-0" aria-label={copy.usage.usageDashboard.byAgent}>
          {agents.map((agent) => {
            const tokens = usageTokenTotal(agent.tokens)
            const value = metric === 'cost' ? agent.costUsd : tokens
            const share = metric === 'cost' ? report.totals.costUsd : tokenTotal
            return (
              <li
                key={agent.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 text-body"
              >
                <UsageAgentKey agent={agent.id} />
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate font-medium text-[color:var(--text-strong)]">
                    {usageAgentLabel(agent.id)}
                  </span>
                  <span className="shrink-0 text-meta tabular-nums text-[color:var(--text-subtle)]">
                    {copy.usage.usageDashboard.sessionCount(agent.sessions)}
                  </span>
                </span>
                <span className="font-medium tabular-nums text-[color:var(--text-strong)]">{format(value)}</span>
                <div className="col-span-2 col-start-2 text-meta tabular-nums text-[color:var(--text-muted)]">
                  {metric === 'cost'
                    ? copy.usage.usageDashboard.shareOfCost(
                        formatUsageShare(value, share),
                        formatUsageTokens(tokens),
                        agent.unpricedTokens > 0,
                      )
                    : copy.usage.usageDashboard.shareOfTokens(
                        formatUsageShare(value, share),
                        formatUsageUsd(agent.costUsd),
                      )}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
      <UsageChart
        title={chartTitle}
        series={series}
        window={window}
        formatValue={format}
        formatAxis={metric === 'cost' ? formatUsageUsdAxis : formatUsageTokens}
        formatPeriod={formatPeriod}
        muted={muted}
      />
    </section>
  )
}

const machineIdentity = (machine: UsageReportMachine) => ({
  id: machine.id,
  kind: machine.kind,
  colour: machine.color,
  overridden: false,
  // The report's label already carries the name the person gave the machine.
  name: null,
})

function formatAt(at: number): string {
  return `${MONTH_DAY.format(at)}, ${formatTimeOfDay(at)}`
}

/**
 * Each machine's part, and where its figures came from. Every machine is
 * listed whatever the filter, so the filter never hides one that is away.
 */
function UsageMachines({
  report,
  metric,
  asking,
  muted,
}: {
  report: UsageReport
  metric: UsageMetric
  asking: boolean
  muted: boolean
}): JSX.Element {
  const headingId = useId()
  const counted = report.machines.reduce(
    (sum, machine) => sum + (metric === 'cost' ? machine.costUsd : machine.tokens),
    0,
  )
  return (
    <section aria-labelledby={headingId} className={`flex flex-col gap-3 ${muted ? 'opacity-50' : ''}`}>
      <div className="flex items-center gap-2">
        <Heading step="section" id={headingId}>
          {copy.usage.usageDashboard.machines}
        </Heading>
        {asking ? <Spinner size={14} label={copy.usage.usageDashboard.askingYourOtherMachines} /> : null}
      </div>
      <Table ariaLabel={copy.usage.usageDashboard.usageByMachine}>
        <thead>
          <Table.Row>
            <Table.Head sticky={false}>{copy.usage.usageDashboard.machine}</Table.Head>
            <Table.Head sticky={false} numeric>
              {copy.usage.usageDashboard.cost}
            </Table.Head>
            <Table.Head sticky={false} numeric>
              {copy.usage.usageDashboard.share}
            </Table.Head>
            <Table.Head sticky={false} numeric>
              {copy.usage.usageDashboard.tokens}
            </Table.Head>
            <Table.Head sticky={false} numeric>
              {copy.usage.usageDashboard.sessions}
            </Table.Head>
          </Table.Row>
        </thead>
        <tbody>
          {report.machines.map((machine) => {
            const line = usageMachineLine(machine, asking, formatAt)
            const lineText = (
              <span
                className={`text-meta ${line.tone === 'warn' ? 'text-[color:var(--tone-warn)]' : 'text-[color:var(--text-muted)]'}`}
              >
                {line.text}
              </span>
            )
            const shown = machine.status === 'local' || machine.status === 'ok' || machine.status === 'cached'
            return (
              <Table.Row key={machine.id}>
                <Table.Cell>
                  <span className="flex min-w-0 items-center gap-2">
                    <MachineGlyph identity={machineIdentity(machine)} className="icon-sm shrink-0" />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[color:var(--text-strong)]">{machine.label}</span>
                      {machine.detail && line.tone === 'warn' ? (
                        <Tooltip content={machine.detail} multiline placement="bottom">
                          <span tabIndex={0} className="self-start rounded-sm focus-visible:focus-ring">
                            {lineText}
                          </span>
                        </Tooltip>
                      ) : (
                        lineText
                      )}
                    </span>
                  </span>
                </Table.Cell>
                <Table.Cell numeric>{shown ? formatUsageUsd(machine.costUsd) : '—'}</Table.Cell>
                <Table.Cell numeric>
                  <span className="text-[color:var(--text-muted)]">
                    {shown ? formatUsageShare(metric === 'cost' ? machine.costUsd : machine.tokens, counted) : '—'}
                  </span>
                </Table.Cell>
                <Table.Cell numeric>{shown ? formatUsageTokens(machine.tokens) : '—'}</Table.Cell>
                <Table.Cell numeric>{shown ? machine.sessions.toLocaleString() : '—'}</Table.Cell>
              </Table.Row>
            )
          })}
        </tbody>
      </Table>
    </section>
  )
}

function UsageTotals({ report }: { report: UsageReport }): JSX.Element {
  const headingId = useId()
  const items = [
    ...usageTotalsRow(report.totals.tokens).map((item) => ({ ...item, text: formatUsageTokens(item.value) })),
    {
      label: copy.usage.usageDashboard.cacheSavings,
      value: report.totals.cacheSavingsUsd,
      text: formatUsageUsd(report.totals.cacheSavingsUsd),
    },
  ]
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <Heading step="section" id={headingId}>
        {copy.usage.usageDashboard.totals}
      </Heading>
      <dl className="m-0 grid grid-cols-2 gap-x-8 gap-y-5 sm:grid-cols-3 xl:grid-cols-6">
        {items.map((item) => (
          <div key={item.label} className="flex min-w-0 flex-col gap-1">
            <dt className="text-meta text-[color:var(--text-muted)]">{item.label}</dt>
            <dd className="m-0 text-heading font-medium tabular-nums text-[color:var(--text-strong)]">{item.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** Where the cost went: by the kind of token, and by the speed where more than one was used. */
function UsageCostSplit({ report }: { report: UsageReport }): JSX.Element | null {
  const { kinds, speeds } = useMemo(() => usageCostParts(report), [report])
  if (kinds.length === 0 && speeds.length === 0) return null
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      {kinds.length > 0 ? <CostParts title={copy.usage.usageDashboard.costByType} parts={kinds} /> : null}
      {speeds.length > 0 ? <CostParts title={copy.usage.usageDashboard.costBySpeed} parts={speeds} /> : null}
    </div>
  )
}

function CostParts({ title, parts }: { title: string; parts: UsageCostPart[] }): JSX.Element {
  const headingId = useId()
  const whole = parts.reduce((sum, part) => sum + part.costUsd, 0)
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-4">
      <Heading step="section" id={headingId}>
        {title}
      </Heading>
      <ul className="m-0 grid list-none grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-4 gap-y-3 p-0 text-body">
        {parts.map((part) => (
          <CostPartRow key={part.label} part={part} whole={whole} />
        ))}
      </ul>
    </section>
  )
}

function CostPartRow({ part, whole }: { part: UsageCostPart; whole: number }): JSX.Element {
  const labelId = useId()
  const share = formatUsageShare(part.costUsd, whole)
  return (
    <li className="col-span-4 grid grid-cols-subgrid items-center">
      <span id={labelId} className="text-[color:var(--text-strong)]">
        {part.label}
      </span>
      <Meter
        value={whole > 0 ? (part.costUsd / whole) * 100 : 0}
        ariaLabelledBy={labelId}
        ariaValueText={copy.usage.usageDashboard.shareOfCostOnly(share)}
      />
      <span className="text-right font-medium tabular-nums text-[color:var(--text-strong)]">
        {formatUsageUsd(part.costUsd)}
      </span>
      <span className="text-right tabular-nums text-[color:var(--text-muted)]">{share}</span>
    </li>
  )
}

type BreakdownBy = 'model' | 'period'

function UsageBreakdown({
  report,
  window,
  metric,
}: {
  report: UsageReport
  window: UsageWindow
  metric: UsageMetric
}): JSX.Element {
  const headingId = useId()
  const [by, setBy] = useState<BreakdownBy>('model')
  const periodLabel = window.unit === 'hour' ? copy.usage.usageDashboard.hour : copy.usage.usageDashboard.day
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <Heading step="section" id={headingId}>
          {copy.usage.usageDashboard.breakdown}
        </Heading>
        <SegmentedControl
          ariaLabel={copy.usage.usageDashboard.breakDownBy}
          size="sm"
          items={[
            { value: 'model', label: copy.usage.usageDashboard.model },
            { value: 'period', label: periodLabel },
          ]}
          value={by}
          onChange={setBy}
        />
      </div>
      {by === 'model' ? (
        <ModelTable report={report} metric={metric} />
      ) : (
        <PeriodTable report={report} window={window} periodLabel={periodLabel} />
      )}
    </section>
  )
}

function ModelTable({ report, metric }: { report: UsageReport; metric: UsageMetric }): JSX.Element {
  const models = [...report.models].sort(
    metric === 'cost'
      ? (a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || usageTokenTotal(b.tokens) - usageTokenTotal(a.tokens)
      : (a, b) => usageTokenTotal(b.tokens) - usageTokenTotal(a.tokens),
  )
  const tokenTotal = usageTokenTotal(report.totals.tokens)
  const share = (model: UsageReportModel): string => {
    if (metric === 'tokens') return formatUsageShare(usageTokenTotal(model.tokens), tokenTotal)
    return model.costUsd === null ? '—' : formatUsageShare(model.costUsd, report.totals.costUsd)
  }
  return (
    <Table ariaLabel={copy.usage.usageDashboard.usageByModel}>
      <thead>
        <Table.Row>
          <Table.Head sticky={false}>{copy.usage.usageDashboard.model}</Table.Head>
          <Table.Head sticky={false} numeric>
            {copy.usage.usageDashboard.cost}
          </Table.Head>
          <Table.Head sticky={false} numeric>
            {copy.usage.usageDashboard.share}
          </Table.Head>
          <Table.Head sticky={false} numeric>
            {copy.usage.usageDashboard.tokens}
          </Table.Head>
        </Table.Row>
      </thead>
      <tbody>
        {models.map((model) => (
          <Table.Row key={`${model.agent}/${model.model}`}>
            <Table.Cell>
              <span className="flex min-w-0 items-center gap-2">
                <UsageAgentKey agent={model.agent} />
                <span className="sr-only">{usageAgentLabel(model.agent)}: </span>
                <span className="truncate text-[color:var(--text-strong)]">{model.model}</span>
              </span>
            </Table.Cell>
            <Table.Cell numeric>
              {model.costUsd === null ? (
                <span className="text-[color:var(--text-subtle)]">{copy.usage.usageDashboard.unpriced}</span>
              ) : (
                formatUsageUsd(model.costUsd)
              )}
            </Table.Cell>
            <Table.Cell numeric>
              <span className="text-[color:var(--text-muted)]">{share(model)}</span>
            </Table.Cell>
            <Table.Cell numeric>{formatUsageTokens(usageTokenTotal(model.tokens))}</Table.Cell>
          </Table.Row>
        ))}
      </tbody>
    </Table>
  )
}

function PeriodTable({
  report,
  window,
  periodLabel,
}: {
  report: UsageReport
  window: UsageWindow
  periodLabel: string
}): JSX.Element {
  const rows = useMemo(() => usagePeriodRows(report, window), [report, window])
  return (
    <Table ariaLabel={copy.usage.usageDashboard.usageBy(periodLabel.toLowerCase())}>
      <thead>
        <Table.Row>
          <Table.Head sticky={false}>{periodLabel}</Table.Head>
          <Table.Head sticky={false}>{copy.usage.usageDashboard.agents}</Table.Head>
          <Table.Head sticky={false} numeric>
            {copy.usage.usageDashboard.cost}
          </Table.Head>
          <Table.Head sticky={false} numeric>
            {copy.usage.usageDashboard.tokens}
          </Table.Head>
        </Table.Row>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Table.Row key={row.start}>
            <Table.Cell nowrap>
              <span className="text-[color:var(--text-strong)]">
                {window.unit === 'hour' ? formatTimeOfDay(row.start) : WEEKDAY_MONTH_DAY.format(row.start)}
              </span>
            </Table.Cell>
            <Table.Cell>
              <span className="flex items-center gap-3">
                {[...row.byAgent]
                  .sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens)
                  .map((agent) => (
                    <Tooltip
                      key={agent.agent}
                      content={copy.usage.usageDashboard.tokens2(
                        usageAgentLabel(agent.agent),
                        formatUsageUsd(agent.costUsd),
                        formatUsageTokens(agent.tokens),
                      )}
                    >
                      <span tabIndex={0} className="inline-flex rounded-sm focus-visible:focus-ring">
                        <UsageAgentKey agent={agent.agent} />
                        <span className="sr-only">
                          {copy.usage.usageDashboard.agentCostAndTokens(
                            usageAgentLabel(agent.agent),
                            formatUsageUsd(agent.costUsd),
                            formatUsageTokens(agent.tokens),
                          )}
                        </span>
                      </span>
                    </Tooltip>
                  ))}
              </span>
            </Table.Cell>
            <Table.Cell numeric>{formatUsageUsd(row.costUsd)}</Table.Cell>
            <Table.Cell numeric>{formatUsageTokens(row.tokens)}</Table.Cell>
          </Table.Row>
        ))}
      </tbody>
    </Table>
  )
}
