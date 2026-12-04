import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, beforeEach, test, vi } from 'vitest'

import type { ScheduleMenuModel, SchedulePick } from './ScheduleMenu'

// Schedule on the composer's "+" sliding menu: the row slides to a page of
// quick times (and, for a New chat, the schedules used last), Custom… slides to
// a day, a time and a repeat, and a pick applies and closes the menu. Rendered
// for real through the "+" itself, popover and all, for both pages: an open
// chat's ("Send this message later") and New chat's ("Start this chat later").

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

let React: typeof import('react')
let createRoot: typeof import('react-dom/client').createRoot
let ComposerPlusMenu: typeof import('../ComposerPlusMenu').ComposerPlusMenu
let menuModule: typeof import('./ScheduleMenu')
let sendTime: typeof import('./sendTime')

beforeAll(async () => {
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    FocusEvent: dom.window.FocusEvent,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  React = await import('react')
  ;({ createRoot } = await import('react-dom/client'))
  ;({ ComposerPlusMenu } = await import('../ComposerPlusMenu'))
  menuModule = await import('./ScheduleMenu')
  sendTime = await import('./sendTime')
})

// Wednesday 7 October 2026, 14:22, on this computer's clock.
const NOW = new Date(2026, 9, 7, 14, 22, 31).getTime()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  dom.window.localStorage.clear()
})

const unmounts: Array<() => void> = []
afterEach(() => {
  while (unmounts.length) unmounts.pop()?.()
  vi.useRealTimers()
})

function mount(overrides: Partial<ScheduleMenuModel> = {}) {
  const picks: SchedulePick[] = []
  const onClear = vi.fn()
  const model: ScheduleMenuModel = {
    target: 'message',
    disabled: null,
    current: null,
    timezone: 'UTC',
    onPick: (pick) => picks.push(pick),
    onClear,
    ...overrides,
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  React.act(() => {
    root.render(<ComposerPlusMenu placement="top-start" schedule={model} />)
  })
  unmounts.push(() => {
    React.act(() => root.unmount())
    host.remove()
  })
  const plus = host.querySelector<HTMLButtonElement>('[data-composer-options="true"]')
  assert.ok(plus)
  const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Options"]')
  const activePage = () => menu()?.querySelector<HTMLElement>('[data-sliding-menu-page][data-active="true"]') ?? null
  const press = (element: Element | null | undefined) => {
    assert.ok(element, 'the control is there')
    React.act(() => (element as HTMLElement).click())
  }
  const open = () => React.act(() => plus.click())
  const openSchedule = () => {
    open()
    press(menu()?.querySelector('[data-composer-schedule="true"]'))
  }
  const rowLabels = () =>
    Array.from(activePage()?.querySelectorAll<HTMLElement>('[data-menu-item="true"]') ?? [])
      .filter((row) => row.dataset.slidingMenuBack !== 'true')
      .map((row) => row.querySelector('.truncate')?.textContent?.trim() ?? row.textContent?.trim())
  return { plus, menu, activePage, press, open, openSchedule, rowLabels, picks, onClear }
}

test('an open chat: Schedule slides to the quick times, and one applies and closes with focus on the "+"', () => {
  const m = mount()
  m.openSchedule()
  const page = m.activePage()
  assert.equal(page?.getAttribute('aria-label'), 'Send this message later')
  assert.deepEqual(m.rowLabels(), [
    'In 30 minutes',
    'In 1 hour',
    'This evening',
    'Tomorrow morning',
    'Monday morning',
    'Custom…',
  ])
  // Nothing to stop yet, and a message has no repeats to remember.
  assert.equal(page?.querySelector('[data-schedule-clear]'), null)
  assert.equal(page?.querySelector('[role="group"][aria-label="Recent"]'), null)
  m.press(page?.querySelector('[data-schedule-later="hour"]'))
  const hour = sendTime.laterSendTimes(NOW).find((choice) => choice.id === 'hour')!.at
  assert.deepEqual(m.picks, [{ kind: 'once', at: hour }])
  assert.equal(m.menu(), null, 'a pick closes the menu')
  assert.equal(document.activeElement, m.plus)
})

test('an open chat on a metered provider also offers when the limit resets', () => {
  const resets = NOW + 2 * 60 * 60 * 1000
  const m = mount({ limitResetAt: resets })
  m.openSchedule()
  m.press(m.activePage()?.querySelector('[data-schedule-limit-reset="true"]'))
  assert.deepEqual(m.picks, [{ kind: 'limit-reset' }])
})

test('the row says the time in force, its page checks it, and Don’t schedule stops it', () => {
  const hour = sendTime.laterSendTimes(NOW).find((choice) => choice.id === 'hour')!.at
  const m = mount({ current: { words: 'Today 3:25 PM', once: hour, cron: null, limitReset: false } })
  m.open()
  assert.match(m.menu()?.querySelector('[data-composer-schedule="true"]')?.textContent ?? '', /Today 3:25 PM/u)
  m.press(m.menu()?.querySelector('[data-composer-schedule="true"]'))
  const page = m.activePage()
  assert.equal(page?.querySelector('[data-schedule-later="hour"]')?.getAttribute('aria-checked'), 'true')
  assert.equal(page?.querySelector('[data-schedule-later="evening"]')?.getAttribute('aria-checked'), 'false')
  assert.equal(document.activeElement, page?.querySelector('[data-schedule-later="hour"]'), 'focus lands on it')
  m.press(page?.querySelector('[data-schedule-clear="true"]'))
  assert.equal(m.onClear.mock.calls.length, 1)
  assert.equal(m.menu(), null)
})

test('a row that cannot be picked says why and slides nowhere', () => {
  const m = mount({ disabled: 'A scheduled message carries text only' })
  m.open()
  const row = m.menu()?.querySelector<HTMLButtonElement>('[data-composer-schedule="true"]')
  assert.ok(row?.disabled)
  assert.match(row?.textContent ?? '', /carries text only/u)
  assert.equal(row?.getAttribute('aria-haspopup'), null)
})

test('New chat: the page starts the chat later and offers the schedules used last', () => {
  dom.window.localStorage.setItem(
    'sprintengine.scheduledAgents.recentSchedules',
    JSON.stringify(['0 9 * * 1-5', 'not a cron', '0 18 * * *']),
  )
  const m = mount({ target: 'chat' })
  m.openSchedule()
  const page = m.activePage()
  assert.equal(page?.getAttribute('aria-label'), 'Start this chat later')
  const recent = page?.querySelector('[role="group"][aria-label="Recent"]')
  assert.ok(recent, 'the recent schedules are a group')
  assert.equal(recent.querySelectorAll('[data-schedule-recent]').length, 2, 'one that does not read is left out')
  m.press(recent.querySelector('[data-schedule-recent="0 9 * * 1-5"]'))
  assert.deepEqual(m.picks, [{ kind: 'repeat', cron: '0 9 * * 1-5' }])
  assert.equal(m.menu(), null)
})

test('Custom… in an open chat: a day and a time, no repeat, and Schedule sends it then', () => {
  const m = mount()
  m.openSchedule()
  m.press(m.activePage()?.querySelector('[data-schedule-custom="true"]'))
  const page = m.activePage()
  assert.equal(page?.getAttribute('aria-label'), 'Custom time')
  assert.equal(page?.querySelector('[role="radiogroup"][aria-label="Repeat"]'), null, 'a message goes once')
  assert.equal(document.activeElement, page?.querySelector('input[type="date"]'), 'focus starts on the day')
  m.press(page?.querySelector('[data-schedule-commit="true"]'))
  assert.deepEqual(m.picks, [{ kind: 'once', at: sendTime.defaultSendAt(NOW) }])
  assert.equal(m.menu(), null)
})

test('Custom… in New chat: a repeat writes its cron, and Escape goes back a page', () => {
  const m = mount({ target: 'chat' })
  m.openSchedule()
  m.press(m.activePage()?.querySelector('[data-schedule-custom="true"]'))
  const page = m.activePage()
  const weekdays = Array.from(page?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []).find(
    (segment) => segment.textContent === 'Weekdays',
  )
  m.press(weekdays)
  // Every weekday has no single day to pick.
  assert.equal(m.activePage()?.querySelector('input[type="date"]'), null)
  assert.match(m.activePage()?.querySelector('[role="status"]')?.textContent ?? '', /weekday/iu)
  m.press(m.activePage()?.querySelector('[data-schedule-commit="true"]'))
  assert.deepEqual(m.picks, [{ kind: 'repeat', cron: '0 15 * * 1-5' }])

  m.openSchedule()
  m.press(m.activePage()?.querySelector('[data-schedule-custom="true"]'))
  const escape = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  React.act(() => {
    ;(document.activeElement ?? document.body).dispatchEvent(escape)
  })
  assert.equal(m.activePage()?.getAttribute('aria-label'), 'Start this chat later')
})

test('a custom repeat writes the cron of its time, and of its weekday for Weekly', () => {
  const friday = new Date(2026, 9, 9, 9, 30).getTime()
  assert.equal(menuModule.customRepeatCron('daily', friday), '30 9 * * *')
  assert.equal(menuModule.customRepeatCron('weekdays', friday), '30 9 * * 1-5')
  assert.equal(menuModule.customRepeatCron('weekly', friday), '30 9 * * 5')
})

test('Custom… opens on the schedule in force where it can say it, else the next whole hour', () => {
  const next = sendTime.defaultSendAt(NOW)
  assert.deepEqual(menuModule.customStart(null, NOW), { at: next, repeat: 'once' })
  const later = NOW + 5 * 60 * 60 * 1000
  assert.deepEqual(menuModule.customStart({ words: '', once: later, cron: null, limitReset: false }, NOW), {
    at: later,
    repeat: 'once',
  })
  const daily = menuModule.customStart({ words: '', once: null, cron: '30 8 * * *', limitReset: false }, NOW)
  assert.equal(daily.repeat, 'daily')
  assert.equal(new Date(daily.at).getHours(), 8)
  assert.equal(new Date(daily.at).getMinutes(), 30)
  assert.equal(
    menuModule.customStart({ words: '', once: null, cron: '0 9 * * 1-5', limitReset: false }, NOW).repeat,
    'weekdays',
  )
  const weekly = menuModule.customStart({ words: '', once: null, cron: '0 9 * * 1', limitReset: false }, NOW)
  assert.equal(weekly.repeat, 'weekly')
  assert.equal(new Date(weekly.at).getDay(), 1, 'the day shown is the weekday it repeats on')
  // Monthly and cron stay in the tag's own editor.
  assert.equal(
    menuModule.customStart({ words: '', once: null, cron: '0 9 1 * *', limitReset: false }, NOW).repeat,
    'once',
  )
})

test('a page left open still lands a quick time on the clock at the press, not when it was drawn', () => {
  const m = mount()
  m.openSchedule()
  const later = NOW + 40 * 60 * 1000
  vi.setSystemTime(later)
  m.press(m.activePage()?.querySelector('[data-schedule-later="half-hour"]'))
  const fresh = sendTime.laterSendTimes(later).find((choice) => choice.id === 'half-hour')!.at
  assert.deepEqual(m.picks, [{ kind: 'once', at: fresh }])
  assert.ok(fresh > later, 'a time still ahead')
})

test('a scheduled agent being edited, which stays one, titles its page Schedule and offers no way out', () => {
  const m = mount({
    target: 'chat',
    onClear: undefined,
    current: { words: 'Weekdays at 9:00 AM', once: null, cron: '0 9 * * 1-5', limitReset: false },
  })
  m.openSchedule()
  assert.equal(m.activePage()?.getAttribute('aria-label'), 'Schedule')
  assert.equal(m.activePage()?.querySelector('[data-schedule-clear]'), null)
})
