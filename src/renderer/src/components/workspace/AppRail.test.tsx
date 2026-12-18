import assert from 'node:assert/strict'

// The app rail (Extensions drawer ruling, 2026-09-05, kept by the owner's
// ruling of 2026-12-04): Home, any promoted surface, Extensions, and a divider
// that starts level with New chat. The contract is the WIRING and the
// geometry: a section glyph selects its section, a promoted surface glyph
// opens its surface and reads pressed while it floats, no glyph spells its name
// as row text, the right-hand hairline clears the title strip, and with the
// sidebar hidden Home brings it out beside the rail.
import { JSDOM } from 'jsdom'

import React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { RegisteredGlobalSurface } from '../../modules/renderer-host'
import {
  APP_RAIL_WIDTH,
  AppRail,
  RAIL_DIVIDER_TOP_PX,
  RAIL_SURFACE_IDS,
  TRAFFIC_LIGHT_RESERVE,
  railSurfacesOf,
  type RailBadges,
  type RailPeek,
  type RailSurface,
} from './AppRail'
import { TITLE_BAR_HEIGHT, TITLE_BAR_HEIGHT_PX } from './AppTitleBar'
import { test } from 'vitest'

test('AppRail', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  const domWindow = dom.window as unknown as Record<string, unknown>
  anyGlobal.window = domWindow
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.localStorage = dom.window.localStorage
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  class FakeResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  anyGlobal.ResizeObserver = FakeResizeObserver
  domWindow.ResizeObserver = FakeResizeObserver
  dom.window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof dom.window.matchMedia
  domWindow.api = {}

  const surface = (id: string, label: string): RegisteredGlobalSurface => ({
    id,
    moduleId: 'design',
    label,
    Icon: ({ className }: { className?: string }) => React.createElement('svg', { className }),
    Component: () => null,
  })

  // ── The pure picks ────────────────────────────────────────────────────────────
  // Plugins left the rail (Extensions drawer ruling): it is one of the rows
  // UNDER Extensions, not a thing standing beside it.
  // Automations stood on the rail until scheduled agents replaced it
  // (2026-09-30); nothing is promoted today, so the host's registered doors
  // contribute no square, whatever is registered.
  assert.deepEqual([...RAIL_SURFACE_IDS], [], 'no surface is promoted to the rail today')
  assert.deepEqual(
    railSurfacesOf([surface('design', 'Design'), surface('extensions', 'Plugins')]),
    [],
    'nothing registered takes a rail square unless the list promotes it',
  )
  assert.ok(
    APP_RAIL_WIDTH < TRAFFIC_LIGHT_RESERVE,
    'the rail is narrower than the traffic lights, so the sidebar chrome insets for the rest',
  )

  // ── The rendered rail ─────────────────────────────────────────────────────────
  const selected: string[] = []
  const opened: string[] = []
  function render(
    section: 'home' | 'extensions',
    activeGlobalSurface: string | null,
    // The component draws whatever surfaces the host hands it; a probe stands
    // in for a promoted one.
    surfaces: RailSurface[] = [surface('tides', 'Tides') as RailSurface],
    badges?: RailBadges,
    extra: { homePeek?: RailPeek; besideChat?: boolean; menuSlot?: React.ReactNode } = {},
  ) {
    const host = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(host)
    const root = createRoot(host as unknown as Element)
    act(() => {
      root.render(
        React.createElement(AppRail, {
          section,
          onSelectSection: (next) => selected.push(next),
          surfaces,
          activeGlobalSurface,
          onOpenSurface: (s) => opened.push(s.id),
          badges,
          ...extra,
        }),
      )
    })
    return host
  }
  const nav = () => dom.window.document.querySelector('nav[aria-label="App rail"]') as HTMLElement
  const allButtons = () =>
    [...dom.window.document.querySelectorAll('nav[aria-label="App rail"] button')] as HTMLElement[]
  const buttons = allButtons

  render('home', null)
  assert.equal(
    nav().querySelector('img'),
    null,
    'no brand mark of its own: the logo is the signed-out account button’s face (owner ruling 2026-12-04)',
  )
  assert.deepEqual(
    buttons().map((b) => b.getAttribute('aria-label')),
    ['Home', 'Tides', 'Extensions'],
    'three named glyphs: Home, the promoted surface, Extensions',
  )
  assert.ok(
    buttons().every((b) => (b.textContent ?? '').trim() === ''),
    'a glyph spells no caption: its name is the tooltip and the accessible name',
  )
  assert.ok(
    buttons().every((b) => (b.getAttribute('class') ?? '').includes('size-control-lg')),
    'every square is the rail’s own control-lg step (owner, 2026-09-07: large control step, found rather than read)',
  )
  assert.equal(APP_RAIL_WIDTH, 56, 'one control-lg square plus a space.sm gutter each side')
  assert.ok(
    buttons().every((b) => (b.getAttribute('class') ?? '').includes('focus-visible:focus-ring')),
    'every glyph carries the shared focus ring — the rail is reachable by keyboard',
  )
  assert.equal(buttons()[0]?.getAttribute('aria-current'), 'page', 'the showing section reads current')
  assert.equal(buttons()[2]?.getAttribute('aria-current'), null)
  assert.equal(
    buttons()[1]?.getAttribute('aria-pressed'),
    'false',
    'a surface glyph reads unpressed while its surface is closed',
  )

  act(() => {
    buttons()[2]?.click()
  })
  assert.deepEqual(
    selected,
    ['extensions'],
    'the Extensions glyph selects its section (the host opens the Extensions home with it)',
  )
  act(() => {
    buttons()[1]?.click()
  })
  assert.deepEqual(opened, ['tides'], 'a surface glyph opens its surface')

  // ── The badges ───────────────────────────────────────────────────────────────
  // The rail's unread activity badge: a count docked on the square, in the tone of
  // the loudest thing it counts, named for a screen reader. Never a zero.
  dom.window.document.body.innerHTML = ''
  render('home', null, undefined, {
    home: { count: 3, tone: 'warn', label: '3 chats want you' },
    tides: { count: 120, tone: 'error', label: '120 tide tables to look at' },
    extensions: null,
  })
  {
    const badgeIn = (b: HTMLElement | undefined) => b?.querySelector('[role="status"]') as HTMLElement | null
    assert.equal(badgeIn(buttons()[0])?.textContent, '3', 'Home wears the count of chats wanting you')
    assert.equal(
      badgeIn(buttons()[0])?.getAttribute('aria-label'),
      '3 chats want you',
      'and the badge is named, not a bare number',
    )
    assert.ok(
      (buttons()[0]?.getAttribute('class') ?? '').includes('relative'),
      'the square is the badge’s positioning context',
    )
    assert.equal(badgeIn(buttons()[1])?.textContent, '99+', 'a surface square wears its own count, capped')
    assert.equal(badgeIn(buttons()[2]), null, 'a null badge draws nothing')
    assert.equal(buttons()[0]?.getAttribute('aria-label'), 'Home', 'the glyph’s own name is unchanged by its badge')
  }
  dom.window.document.body.innerHTML = ''
  render('home', null, undefined, { home: { count: 0, tone: 'good', label: 'nothing' } })
  assert.equal(buttons()[0]?.querySelector('[role="status"]'), null, 'a zero is never drawn')

  // ── The divider between the rail and the sidebar ─────────────────────────────
  // Owner ruling 2026-12-04: a hairline starting level with the top of New
  // chat, so the strip with the window's buttons stays one surface above it.
  // A positioned strip, never a full-height `border-r`, which drew a line
  // straight through the green traffic light.
  assert.ok(!(nav().getAttribute('class') ?? '').includes('border-r'), 'the rail draws no full-height right border')
  {
    const divider = nav().querySelector<HTMLElement>(':scope > [data-rail-divider]')
    assert.ok(divider, 'the divider is drawn')
    assert.equal(divider.getAttribute('aria-hidden'), 'true')
    assert.ok((divider.getAttribute('class') ?? '').includes('w-px'), 'one hairline wide')
    assert.ok((divider.getAttribute('class') ?? '').includes('bottom-0'), 'it runs to the bottom')
    assert.ok((divider.getAttribute('class') ?? '').includes('right-0'), 'on the rail’s edge, the sidebar’s left edge')
    assert.equal(divider.style.top, `${RAIL_DIVIDER_TOP_PX}px`)
    // Read the reserve out of the CLASS the title strip actually renders, not out
    // of the constant this file also passes to the rail: comparing the constant
    // with itself proved only that one number equals itself, and would have gone
    // on passing if the class and the number ever drifted apart.
    const reserveFromClass = Number(/^h-\[(\d+)px\]$/.exec(TITLE_BAR_HEIGHT)?.[1])
    assert.equal(reserveFromClass, TITLE_BAR_HEIGHT_PX, 'the title strip’s class and its px constant are one height')
    assert.equal(
      RAIL_DIVIDER_TOP_PX,
      reserveFromClass + 4,
      'it starts below the title strip, where New chat starts inside the sidebar card',
    )
  }

  // ── The sidebar hidden: Home brings it out beside the rail ─────────────────────
  // Owner ruling 2026-12-09: no square of its own for showing the sidebar (the
  // title strip holds that control), and Home's tooltip gives way to the
  // sidebar that it brings out, which stands where the tooltip would.
  dom.window.document.body.innerHTML = ''
  {
    const calls: string[] = []
    const peek = (open: boolean): RailPeek => ({
      open,
      triggerProps: {
        onPointerEnter: () => calls.push('enter'),
        onKeyDown: (event) => calls.push(event.key),
      },
    })
    render('home', null, [], undefined, { homePeek: peek(false), besideChat: true })
    assert.deepEqual(
      buttons().map((b) => b.getAttribute('aria-label')),
      ['Home', 'Extensions'],
      'no Show sidebar square: Home keeps its name and its place',
    )
    const home = buttons()[0]!
    assert.equal(home.getAttribute('aria-expanded'), 'false', 'Home says that it brings something out')
    act(() => {
      home.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    assert.deepEqual(calls, ['ArrowRight'], 'the keyboard reaches the peek through Home')
    dom.window.document.body.innerHTML = ''
    render('home', null, [], undefined, { homePeek: peek(true), besideChat: true })
    assert.equal(buttons()[0]?.getAttribute('aria-expanded'), 'true')
    // Owner ruling 2026-12-18: the rail and the chat stand on one ground, so
    // the line is drawn only while the sidebar is open beside the rail.
    assert.equal(
      nav().querySelector(':scope > [data-rail-divider]'),
      null,
      'with the sidebar hidden, the rail draws no line beside the chat',
    )
  }
  dom.window.document.body.innerHTML = ''
  render('home', null, [])
  assert.equal(buttons()[0]?.getAttribute('aria-expanded'), null, 'with the chat list pinned open, Home is plain')

  dom.window.document.body.innerHTML = ''
  render('extensions', 'tides')
  assert.equal(buttons()[2]?.getAttribute('aria-current'), 'page')
  assert.equal(
    buttons()[1]?.getAttribute('aria-pressed'),
    'true',
    'a surface glyph reads pressed while its door holds the card region',
  )

  // ── A disabled module takes its glyph with it ─────────────────────────────────
  dom.window.document.body.innerHTML = ''
  render('home', null, [])
  assert.deepEqual(
    buttons().map((b) => b.getAttribute('aria-label')),
    ['Home', 'Extensions'],
    'with no promoted surface the rail is Home and Extensions, and the gap closes',
  )

  // ── Windows and Linux: the app menu stands over the rail ──────────────────────
  // With no traffic lights, the window's first control is the app menu, and it
  // stands in the rail's top reserve, at the window's left edge, centred over
  // the glyphs below it rather than past the rail's divider.
  dom.window.document.body.innerHTML = ''
  render('home', null, [], undefined, {
    menuSlot: React.createElement('button', { 'aria-label': 'Application menu' }),
  })
  {
    const reserve = nav().firstElementChild as HTMLElement
    assert.ok(reserve.querySelector('[aria-label="Application menu"]'), 'the menu stands in the top reserve')
    assert.equal(reserve.getAttribute('aria-hidden'), null, 'a reserve that holds a control is not hidden')
    assert.ok((reserve.getAttribute('class') ?? '').includes('justify-center'), 'centred over the glyphs')
  }

  console.log('AppRail.test.tsx: ok')
})
