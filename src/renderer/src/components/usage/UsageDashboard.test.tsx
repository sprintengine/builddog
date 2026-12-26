// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type {
  UsageReport,
  UsageReportMachine,
  UsageReportRequest,
  UsageReportResult,
} from '../../../../shared/usage-report'
import { chatStoresDouble, resetChatStoresDouble } from '../../studio/chatStores.double'
import { GlobalSurfaceBarSlotContext } from '../workspace/globalSurface/surfaceBarSlot'
import UsageDashboard from './UsageDashboard'

vi.mock('../../studio/chatStores', () => import('../../studio/chatStores.double'))

// The dashboard as a person opens it: one request for the range on show,
// the total and each agent's share of it, and every model in the breakdown,
// a model nothing prices saying so rather than $0.

const requests: UsageReportRequest[] = []
let answer: UsageReportResult
/** Answers by `peers`, where a test gives one; else `answer`. */
let answers: Partial<Record<string, () => Promise<UsageReportResult>>> = {}
let root: Root | null = null
let host: HTMLElement | null = null

const now = Date.now()
const tokens = (input: number, output: number, cacheRead = 0) => ({ input, output, cacheRead, cacheWrite: 0 })

const REPORT: UsageReport = {
  from: now - 30 * 86_400_000,
  to: now,
  scannedAt: now,
  pricing: { source: 'live', fetchedAt: now },
  totals: {
    tokens: tokens(1_000, 2_000, 1_000_000),
    costUsd: 1234.5,
    cacheSavingsUsd: 99,
    sessions: 12,
    requests: 40,
    unpricedTokens: 500,
  },
  agents: [
    { id: 'claude-code', sessions: 10, tokens: tokens(900, 1_900, 1_000_000), costUsd: 1200, unpricedTokens: 0 },
    { id: 'opencode', sessions: 2, tokens: tokens(100, 100), costUsd: 34.5, unpricedTokens: 500 },
  ],
  models: [
    {
      agent: 'claude-code',
      model: 'claude-opus-5-5',
      tokens: tokens(900, 1_900, 1_000_000),
      costUsd: 1200,
      requests: 30,
    },
    { agent: 'opencode', model: 'mimo-free', tokens: tokens(100, 100), costUsd: null, requests: 10 },
  ],
  points: [{ hour: Math.floor(now / 3_600_000) * 3_600_000, agent: 'claude-code', tokens: 1_002_800, costUsd: 1200 }],
  sources: [{ id: 'claude-code', found: 10, error: null }],
  machines: [],
  sharedSessions: 0,
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  requests.length = 0
  answer = { ok: true, report: REPORT }
  answers = {}
  resetChatStoresDouble()
  chatStoresDouble.usageReport = async (request: UsageReportRequest) => {
    requests.push(request)
    return answers[request.peers ?? 'cached']?.() ?? answer
  }
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
})

async function mount(): Promise<HTMLElement> {
  host = document.createElement('div')
  document.body.appendChild(host)
  const created = createRoot(host)
  root = created
  await act(async () => created.render(<UsageDashboard />))
  return host
}

test('opens on the last 30 days of cost: the total, each agent, and every model', async () => {
  const view = await mount()
  expect(requests).toHaveLength(1)
  expect(requests[0]!.to - requests[0]!.from).toBeGreaterThan(29 * 86_400_000)
  const text = view.textContent ?? ''
  expect(text).toContain('$1,234.50')
  expect(text).toContain('12 sessions')
  expect(text).toContain('API estimate')
  const agents = [...view.querySelectorAll('ul[aria-label="By agent"] > li')].map((item) => item.textContent ?? '')
  expect(agents[0]).toContain('Claude Code')
  expect(agents[0]).toContain('$1,200.00')
  expect(agents[1]).toContain('OpenCode')
  const rows = [...view.querySelectorAll('table[aria-label="Usage by model"] tbody tr')].map((row) => row.textContent)
  expect(rows[0]).toContain('claude-opus-5-5')
  expect(rows[1]).toContain('mimo-free')
  expect(rows[1]).toContain('No price')
  expect(text).toContain('Cache savings')
  expect(text).toContain('$99.00')
})

test('a failed read says so and offers to try again', async () => {
  answer = { ok: false, message: 'could not read the logs' }
  const view = await mount()
  expect(view.textContent).toContain('Couldn’t load usage')
  const retry = [...view.querySelectorAll('button')].find((button) => button.textContent === 'Try again')!
  await act(async () => retry.click())
  expect(requests.at(-1)?.refresh).toBe(true)
})

const machineRow = (partial: Partial<UsageReportMachine> & Pick<UsageReportMachine, 'id' | 'label' | 'status'>) => ({
  kind: 'mini' as const,
  color: 'teal' as const,
  scanning: false,
  scannedAt: now,
  fetchedAt: now,
  detail: null,
  costUsd: 0,
  tokens: 0,
  sessions: 0,
  ...partial,
})

const MACHINES: UsageReportMachine[] = [
  machineRow({
    id: 'local',
    label: 'studio-air',
    status: 'local',
    kind: 'laptop',
    color: 'blue',
    costUsd: 1000,
    tokens: 900_000,
    sessions: 9,
  }),
  machineRow({ id: 'mini', label: 'mac-mini', status: 'ok', costUsd: 234.5, tokens: 102_800, sessions: 3 }),
  machineRow({ id: 'tower', label: 'tower', status: 'cached', fetchedAt: new Date(2026, 9, 19, 14, 5).getTime() }),
  machineRow({ id: 'old', label: 'old-box', status: 'unsupported', fetchedAt: null }),
]

test('the other machines fill in behind this one’s figures, each with its part and where it came from', async () => {
  let release!: (result: UsageReportResult) => void
  const cached: UsageReportResult = {
    ok: true,
    report: {
      ...REPORT,
      machines: MACHINES.map((entry) => (entry.status === 'ok' ? { ...entry, status: 'offline' } : entry)),
    },
  }
  answers = {
    cached: async () => cached,
    ask: () =>
      new Promise((resolve) => {
        release = resolve
      }),
  }
  const view = await mount()
  expect(requests.map((request) => request.peers)).toEqual(['cached', 'ask'])
  const rows = () =>
    [...view.querySelectorAll('table[aria-label="Usage by machine"] tbody tr')].map((row) => row.textContent ?? '')
  expect(rows()[0]).toContain('studio-air')
  expect(rows()[0]).toContain('This machine')
  expect(rows()[1]).toContain('Asking…')
  expect(rows()[2]).toContain('Asking… (figures from Oct 19')
  expect(rows()[3]).toContain('Update BuildDog on old-box to include its usage')

  await act(async () => release({ ok: true, report: { ...REPORT, machines: MACHINES, sharedSessions: 2 } }))
  expect(rows()[1]).toContain('$234.50')
  expect(rows()[1]).not.toContain('Asking')
  expect(rows()[2]).toContain('Offline, figures from Oct 19')
})

test('a machine still reading its logs is asked once more, waiting for the read', async () => {
  const scanning = MACHINES.map((entry) => (entry.id === 'mini' ? { ...entry, scanning: true } : entry))
  answer = { ok: true, report: { ...REPORT, machines: MACHINES } }
  answers = {
    ask: async () => ({ ok: true, report: { ...REPORT, machines: scanning } }),
    await: async () => ({ ok: true, report: { ...REPORT, machines: MACHINES } }),
  }
  await mount()
  expect(requests.map((request) => request.peers)).toEqual(['cached', 'ask', 'await'])
})

test('with no other machine paired, nothing about machines is shown or asked', async () => {
  answer = { ok: true, report: { ...REPORT, machines: [MACHINES[0]!] } }
  const view = await mount()
  expect(requests).toHaveLength(1)
  expect(view.querySelector('table[aria-label="Usage by machine"]')).toBeNull()
  expect(view.querySelector('button[aria-label="Machine"]')).toBeNull()
})

test('the first answer is what was last counted; when the logs are still being read, the next waits for them', async () => {
  const fresh = { ...REPORT, totals: { ...REPORT.totals, costUsd: 2000 } }
  chatStoresDouble.usageReport = async (request: UsageReportRequest) => {
    requests.push(request)
    return { ok: true, report: request.quick ? { ...REPORT, scanning: true } : fresh }
  }
  const view = await mount()
  expect(requests.map((request) => [request.quick ?? false, request.wait ?? false])).toEqual([
    [true, false],
    [false, true],
  ])
  expect(view.textContent).toContain('$2,000.00')
})

test('a read that is never heard back from says so, and does not leave the old figures as the count', async () => {
  chatStoresDouble.usageReport = async (request: UsageReportRequest) => {
    requests.push(request)
    return request.quick ? { ok: true, report: { ...REPORT, scanning: true } } : { ok: false, message: 'timed out' }
  }
  const view = await mount()
  expect(requests).toHaveLength(2)
  expect(view.textContent).toContain('Couldn’t load usage')
  expect([...view.querySelectorAll('button')].some((button) => button.textContent === 'Try again')).toBe(true)
})

test('the cost is shown by the kind of token, and one agent can be picked', async () => {
  answer = {
    ok: true,
    report: {
      ...REPORT,
      totals: {
        ...REPORT.totals,
        costByKind: { input: 100, output: 800, cacheRead: 300, cacheWrite: 34.5 },
        costBySpeed: { standard: 1234.5, fast: 0, ultrafast: 0 },
      },
    },
  }
  const view = await mount()
  const kinds = [...view.querySelectorAll('h3')].find(
    (heading) => heading.textContent === 'Cost by type',
  )?.parentElement
  expect([...(kinds?.querySelectorAll('li') ?? [])].map((item) => item.textContent)).toEqual([
    'Output$800.0064.8%',
    'Cached input$300.0024.3%',
    'Uncached input$100.008.1%',
    'Cache writes$34.502.8%',
  ])
  // Everything ran at standard speed, so there is nothing to tell apart by speed.
  expect(view.textContent).not.toContain('Cost by speed')
  expect(view.querySelector('[aria-label="Agent"]')).not.toBeNull()
})

// Last: the pick outlives the dashboard for this session of the window, as the range does.
test('one machine can be picked, without asking the machines again', async () => {
  answer = { ok: true, report: { ...REPORT, machines: MACHINES } }
  // jsdom lays nothing out; the listbox scrolls its active option into view.
  Element.prototype.scrollIntoView ??= () => undefined
  const view = await mount()
  expect(requests.map((request) => request.peers)).toEqual(['cached', 'ask'])
  const select = view.querySelector<HTMLButtonElement>('button[aria-label="Machine"]')
  expect(select).not.toBeNull()
  await act(async () => select!.click())
  const option = [...document.querySelectorAll('[role="option"]')].find((entry) => entry.textContent === 'mac-mini')
  expect(option).toBeDefined()
  await act(async () => (option as HTMLElement).click())
  expect(requests.at(-1)).toMatchObject({ peers: 'cached', machines: ['mini'] })
  expect(requests).toHaveLength(3)
})

test("only the page's name rides the window's top strip: the controls are in the page", async () => {
  host = document.createElement('div')
  const strip = document.createElement('div')
  document.body.append(host, strip)
  const created = createRoot(host)
  root = created
  await act(async () =>
    created.render(
      <GlobalSurfaceBarSlotContext.Provider value={{ el: strip }}>
        <UsageDashboard />
      </GlobalSurfaceBarSlotContext.Provider>,
    ),
  )
  strip.remove()
  expect(strip.textContent).toBe('Usage')
  expect(strip.querySelector('button, [role="radio"]')).toBeNull()
  for (const label of ['Usage view', 'Period', 'Agent', 'Refresh usage']) {
    expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull()
  }
})

test('C, T and L pick the view, and Primary+Shift with a digit picks the range', async () => {
  const view = await mount()
  const press = async (key: string, code: string, mods: KeyboardEventInit = {}) =>
    act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, ...mods }))
    })
  const checked = (label: string) =>
    view.querySelector(`[aria-label="${label}"] [role="radio"][aria-checked="true"]`)?.textContent
  await press('t', 'KeyT')
  expect(checked('Usage view')).toBe('Tokens')
  await press('@', 'Digit2', { ctrlKey: true, shiftKey: true })
  expect(checked('Period')).toBe('7 days')
  const last = requests.at(-1)!
  expect(last.to - last.from).toBeLessThan(8 * 86_400_000)
  // Typing in a field leaves the letters to the field.
  const field = document.createElement('input')
  document.body.appendChild(field)
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', bubbles: true }))
  })
  field.remove()
  expect(checked('Usage view')).toBe('Tokens')
  // Back to what the later tests open on.
  await press('c', 'KeyC')
  await press('#', 'Digit3', { ctrlKey: true, shiftKey: true })
  expect(checked('Usage view')).toBe('Cost')
  expect(checked('Period')).toBe('30 days')
})

// Very last: the pick outlives the dashboard for this session of the window.
test('picking an agent asks for its figures alone, and the other agents stay on offer', async () => {
  Element.prototype.scrollIntoView ??= () => undefined
  const view = await mount()
  const select = () => view.querySelector<HTMLButtonElement>('button[aria-label="Agent"]')
  await act(async () => select()!.click())
  const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
  answer = { ok: true, report: { ...REPORT, agents: REPORT.agents.filter((entry) => entry.id === 'opencode') } }
  await act(async () =>
    options()
      .find((entry) => entry.textContent === 'OpenCode')!
      .click(),
  )
  expect(requests.at(-1)?.agents).toEqual(['opencode'])
  await act(async () => select()!.click())
  expect(options().map((entry) => entry.textContent)).toContain('Claude Code')
})

test('an empty period offers the longest one, and the filters leave Limits without moving the row', async () => {
  answer = {
    ok: true,
    report: {
      ...REPORT,
      totals: { ...REPORT.totals, tokens: tokens(0, 0), costUsd: 0, sessions: 0 },
      agents: [],
      models: [],
      points: [],
    },
  }
  const view = await mount()
  const press = async (label: string) => {
    const button = [...view.querySelectorAll('button')].find((each) => each.textContent === label)!
    await act(async () => button.click())
  }
  // The range outlives the dashboard, so start from a shorter one.
  const pick = async (label: string) => {
    const radio = [...view.querySelectorAll<HTMLElement>('[role="radio"]')].find((each) => each.textContent === label)!
    await act(async () => radio.click())
  }
  await pick('7 days')
  await press('Show 90 days')
  expect(requests.at(-1)!.to - requests.at(-1)!.from).toBeGreaterThan(80 * 86_400_000)
  expect(view.textContent).toContain('No usage in this period')
  expect(view.textContent).not.toContain('Show 90 days')

  const period = view.querySelector('[role="radiogroup"][aria-label="Period"]')!
  expect(period.closest('[inert]')).toBeNull()
  await pick('Limits')
  expect(period.closest('[inert]')).not.toBeNull()
  await pick('Cost')
  await pick('30 days')
})
