import React from 'react'

import { formatUsageUsd } from '../../../../shared/usage-report'
import { copy } from '../../../../shared/copy'
import { MenuItem } from '../ui'
import { useUsageReport } from '../usage/useUsageReport'
import { usagePeriodCosts } from '../usage/usageDashboardModel'
import { windowChatStores, type ChatStoresApi } from '../../studio/chatStores'

// Usage, as the account menu's first row (owner ruling 2026-12-04): the chart
// glyph and its name, then the past seven days as small bars and what today
// has cost so far. Pressing it opens the usage dashboard. It left the rail as
// a square of its own, because what every agent on this machine has spent is
// looked at now and then, not all day.
//
// It counts what this machine and its paired machines last reported, and it
// never asks the paired machines again (the dashboard does that), so opening
// the menu costs no round trip to anyone. Until the first answer, and in a
// window that cannot read usage, the row is its name alone.

/** The chart glyph that stood on the rail: three bars, no axes. */
export function UsageGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M18 20V10M12 20V4M6 20v-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

const BAR_WIDTH = 3
const BAR_GAP = 2
const CHART_HEIGHT = 12
// A day that cost nothing still shows as a stub, so the week reads as seven
// days rather than as a gap.
const STUB_HEIGHT = 1.5

/** The bars' heights, scaled so the dearest day fills the chart. */
export function usageWeekBarHeights(costs: readonly number[]): number[] {
  const top = Math.max(0, ...costs)
  return costs.map((cost) => (top > 0 ? Math.max(STUB_HEIGHT, (cost / top) * CHART_HEIGHT) : STUB_HEIGHT))
}

function WeekBars({ costs }: { costs: readonly number[] }) {
  const heights = usageWeekBarHeights(costs)
  const width = heights.length * BAR_WIDTH + (heights.length - 1) * BAR_GAP
  return (
    <svg
      aria-hidden="true"
      data-usage-week=""
      width={width}
      height={CHART_HEIGHT}
      viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
      className="shrink-0 text-[color:var(--tone-good)]"
    >
      {heights.map((height, index) => (
        <rect
          key={index}
          x={index * (BAR_WIDTH + BAR_GAP)}
          y={CHART_HEIGHT - height}
          width={BAR_WIDTH}
          height={height}
          rx={0.75}
          fill="currentColor"
          // Today is the bar the figure beside it names; the days before it
          // stand back.
          opacity={index === heights.length - 1 ? 1 : 0.55}
        />
      ))}
    </svg>
  )
}

type UsageApi = Partial<Pick<ChatStoresApi, 'usageReport'>>

export function AccountUsageRow({
  onSelect,
  onKeyDown,
  api = windowChatStores(),
}: {
  onSelect: () => void
  onKeyDown?: (event: React.KeyboardEvent<HTMLButtonElement>) => void
  api?: UsageApi | null
}) {
  const { answer } = useUsageReport('7d', null, api, false)
  const costs = answer ? usagePeriodCosts(answer.report, answer.window) : null
  const today = costs?.at(-1) ?? null
  return (
    <MenuItem
      data-account-item="true"
      icon={<UsageGlyph className="icon-sm" />}
      trailing={
        costs && today !== null ? (
          <span className="flex items-center gap-2">
            <WeekBars costs={costs} />
            <span className="text-meta tabular-nums text-[color:var(--text-subtle)]">
              {copy.workspace.sidebarAccountBar.spentToday(formatUsageUsd(today))}
            </span>
          </span>
        ) : undefined
      }
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      {copy.workspace.sidebarAccountBar.usage}
    </MenuItem>
  )
}
