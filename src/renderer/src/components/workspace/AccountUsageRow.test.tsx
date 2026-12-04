// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { SprintEngineAuthState } from '../../../../shared/electron-api'
import type { UsageReport, UsageReportRequest, UsageReportResult } from '../../../../shared/usage-report'
import { chatStoresDouble, resetChatStoresDouble } from '../../studio/chatStores.double'
import { usageWeekBarHeights } from './AccountUsageRow'
import SidebarAccountBar from './SidebarAccountBar'

vi.mock('../../studio/chatStores', () => import('../../studio/chatStores.double'))

// Usage is the account menu's first row (owner ruling 2026-12-04): its name,
// the past seven days as bars, and what today has cost. It counts what was last
// heard and never asks the paired machines again, and a press opens the
// dashboard and closes the menu.

const DAY = 86_400_000
const now = Date.now()
const startOfToday = new Date(now).setHours(0, 0, 0, 0)
const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

const REPORT: UsageReport = {
  from: startOfToday - 6 * DAY,
  to: now,
  scannedAt: now,
  pricing: { source: 'live', fetchedAt: now },
  totals: { tokens, costUsd: 16.2, cacheSavingsUsd: 0, sessions: 3, requests: 9, unpricedTokens: 0 },
  agents: [{ id: 'claude-code', sessions: 3, tokens, costUsd: 16.2, unpricedTokens: 0 }],
  models: [],
  points: [
    // Two days ago, and twice today (the row adds today's up).
    { hour: startOfToday - 2 * DAY + 3_600_000, agent: 'claude-code', tokens: 10, costUsd: 10 },
    { hour: startOfToday, agent: 'claude-code', tokens: 10, costUsd: 4 },
    { hour: startOfToday + 60_000, agent: 'claude-code', tokens: 10, costUsd: 2.2 },
  ],
  sources: [],
  machines: [
    { id: 'local', label: 'This machine', status: 'local', costUsd: 16.2, tokens: 30 } as never,
    { id: 'peer', label: 'build-box', status: 'cached', costUsd: 0, tokens: 0 } as never,
  ],
  sharedSessions: 0,
}

const SIGNED_OUT: SprintEngineAuthState = {
  authenticated: false,
  user: null,
  selectedOrganization: null,
  status: 'signed_out',
  message: null,
}

const requests: UsageReportRequest[] = []
let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  requests.length = 0
  resetChatStoresDouble()
  chatStoresDouble.usageReport = async (request: UsageReportRequest): Promise<UsageReportResult> => {
    requests.push(request)
    return { ok: true, report: REPORT }
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
})

async function renderOpenMenu(props: { openUsage?: () => void; setAccountOpen?: (open: boolean) => void }) {
  await act(async () => {
    root.render(
      <SidebarAccountBar
        collapsed
        authState={SIGNED_OUT}
        authMessage={null}
        accountOpen
        setAccountOpen={(next) => props.setAccountOpen?.(typeof next === 'function' ? next(true) : next)}
        startLogin={() => {}}
        refreshAuthState={() => {}}
        logout={() => {}}
        openSettings={() => {}}
        settingsOpen={false}
        remoteRow={{ meta: null, onSelect: () => {} }}
        openUsage={props.openUsage}
      />,
    )
  })
  // The report's answer arrives after the first paint.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const menuRows = () =>
  [...document.querySelectorAll<HTMLElement>('[data-account-item="true"]')].map((row) =>
    (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
  )

test('the menu leads with Usage: seven days of bars and what today has cost', async () => {
  await renderOpenMenu({ openUsage: () => {} })
  const rows = menuRows()
  expect(rows[0]).toBe('Usage$6.20 today')
  expect(rows.slice(1)).toEqual(['Remote', 'Sign in'])
  const bars = document.querySelectorAll('[data-usage-week] rect')
  expect(bars).toHaveLength(7)
  // The dearest day (two days ago) fills the chart, and today stands beside it.
  expect(bars[4]?.getAttribute('height')).toBe('12')
  expect(Number(bars[6]?.getAttribute('height'))).toBeCloseTo((6.2 / 10) * 12)
})

test('a glance never asks the paired machines again', async () => {
  await renderOpenMenu({ openUsage: () => {} })
  expect(requests.length).toBeGreaterThan(0)
  expect(requests.every((request) => (request.peers ?? 'cached') === 'cached')).toBe(true)
})

test('pressing it opens the dashboard and closes the menu', async () => {
  const opened = vi.fn()
  const closes: boolean[] = []
  await renderOpenMenu({ openUsage: opened, setAccountOpen: (next) => closes.push(next) })
  const usage = [...document.querySelectorAll<HTMLElement>('[data-account-item="true"]')][0]!
  await act(async () => usage.click())
  expect(opened).toHaveBeenCalledTimes(1)
  expect(closes).toEqual([false])
  // Focus is back on the button before the dashboard opens, so closing the
  // dashboard returns it there rather than to the page.
  expect(document.activeElement?.hasAttribute('data-account-trigger')).toBe(true)
})

test('a window with no dashboard to open has no Usage row', async () => {
  await renderOpenMenu({})
  expect(menuRows()).toEqual(['Remote', 'Sign in'])
  expect(requests).toHaveLength(0)
})

test('the signed-out header names the app beside its logo, and says nobody is signed in', async () => {
  await renderOpenMenu({ openUsage: () => {} })
  const menu = document.querySelector('[data-account-menu="true"]')!
  expect(menu.textContent).toContain('BuildDog')
  expect(menu.textContent).toContain('Not signed in')
  expect(menu.querySelector('img'), 'the header wears the same logo as the button').not.toBeNull()
})

test('the bars: a quiet week is a row of stubs, and the dearest day fills the chart', () => {
  expect(usageWeekBarHeights([0, 0, 0])).toEqual([1.5, 1.5, 1.5])
  expect(usageWeekBarHeights([0, 5, 10])).toEqual([1.5, 6, 12])
})
