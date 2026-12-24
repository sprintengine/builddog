// @vitest-environment jsdom
import assert from 'node:assert/strict'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test } from 'vitest'

import { resetDoorNavs, setDoorNav } from '../../modules/door-nav'
import type { RegisteredGlobalSurface, SurfaceIconComponent } from '../../modules/renderer-host'
import { AppRail, railDoorsOf, type RailPeek, type RailSurface } from './AppRail'

// The extensions' doors on the app rail (owner, 2026-12-16): a door that names
// a `railIcon` stands below the app's own glyphs, under Dog bots, and above the
// foot, which never moves for them. Its glyph opens its door, is named by the
// door's title and reads pressed while the door is open. They stand in a
// stable order, and the part of the rail that holds them is the part that
// scrolls.

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: unknown }).api = {}
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia
  class FakeResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  resetDoorNavs()
})

// What an extension's rail glyph draws: its own picture.
const picture =
  (name: string): SurfaceIconComponent =>
  ({ className }) => <img src={`data:image/svg+xml;base64,${name}`} alt="" className={className} />

function door(
  moduleId: string,
  id: string,
  label: string,
  appRail?: { group: string; position: number },
): RegisteredGlobalSurface {
  return {
    id: `${moduleId}:${id}`,
    moduleId,
    label,
    Icon: () => <svg data-builtin="" />,
    ...(appRail ? { appRail: { Icon: picture(id), ...appRail } } : {}),
    Component: () => null,
  }
}

test('only doors that ask for the rail stand on it, in order of extension name, then module, then declaration', () => {
  const picked = railDoorsOf([
    door('local.zebra', 'stripes', 'Stripes', { group: 'Zebra', position: 0 }),
    door('local.tides', 'charts', 'Charts', { group: 'Tides', position: 1 }),
    door('local.plain', 'plain', 'Plain'),
    door('local.tides', 'tides', 'Tides', { group: 'Tides', position: 0 }),
    door('acme.tides', 'other', 'Other tides', { group: 'Tides', position: 0 }),
    { ...door('local.nameless', 'nameless', 'x', { group: 'Nameless', position: 0 }), label: undefined },
  ])
  assert.deepEqual(
    picked.map((surface) => surface.id),
    ['acme.tides:other', 'local.tides:tides', 'local.tides:charts', 'local.zebra:stripes'],
  )
  const tides = picked.find((surface) => surface.id === 'local.tides:tides')!
  const probe = document.createElement('div')
  document.body.append(probe)
  const probeRoot = createRoot(probe)
  act(() => probeRoot.render(<tides.Icon className="icon-lg" />))
  assert.ok(probe.querySelector('img'), 'a rail door wears its rail glyph, not its built-in glyph')
  act(() => probeRoot.unmount())
  probe.remove()
})

function render(props: {
  doors: readonly RailSurface[]
  active: string | null
  opened: string[]
  doorPeek?: (doorId: string) => RailPeek
}) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      <AppRail
        section="home"
        onSelectSection={() => {}}
        surfaces={[]}
        doors={props.doors}
        activeGlobalSurface={props.active}
        onOpenSurface={(surface) => props.opened.push(surface.id)}
        {...(props.doorPeek ? { doorPeek: props.doorPeek } : {})}
        botsSlot={<button aria-label="Dog bots" />}
        accountSlot={<div data-foot="">foot</div>}
      />,
    ),
  )
  const nav = host.querySelector('nav')!
  const labels = () => [...nav.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))
  const button = (label: string) => nav.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
  return { nav, labels, button }
}

const doors = () =>
  railDoorsOf([
    door('local.tides', 'tides', 'Tides', { group: 'Tides', position: 0 }),
    door('local.tides', 'charts', 'Charts', { group: 'Tides', position: 1 }),
  ])

test('the doors stand below Home, Extensions and Dog bots, and above the foot', () => {
  const opened: string[] = []
  const { nav, labels, button } = render({ doors: doors(), active: null, opened })
  assert.deepEqual(labels(), ['Home', 'Extensions', 'Dog bots', 'Tides', 'Charts'])
  const list = nav.querySelector<HTMLElement>('[data-rail-doors]')!
  assert.ok(list.contains(button('Tides')), 'the doors stand in the part of the rail that scrolls')
  assert.ok(!list.contains(button('Home')), 'the app’s own glyphs never move for them')
  const classes = list.getAttribute('class') ?? ''
  for (const name of ['overflow-y-auto', 'min-h-0', 'flex-1'])
    assert.ok(classes.includes(name), `the door list takes the height that is left and scrolls (${name})`)
  assert.equal(list.nextElementSibling?.getAttribute('data-foot'), '', 'the foot comes after the doors')
  assert.ok(button('Tides').querySelector('img'), 'the glyph is the extension’s own picture')
  assert.equal((button('Tides').textContent ?? '').trim(), '', 'its name is its tooltip and accessible name')
})

test('a door’s glyph opens its door, and reads pressed while it is open', () => {
  const opened: string[] = []
  const closed = render({ doors: doors(), active: null, opened })
  assert.equal(closed.button('Tides').getAttribute('aria-pressed'), 'false')
  act(() => closed.button('Charts').click())
  assert.deepEqual(opened, ['local.tides:charts'])
  act(() => root?.unmount())
  host?.remove()

  const open = render({ doors: doors(), active: 'local.tides:charts', opened })
  assert.equal(open.button('Charts').getAttribute('aria-pressed'), 'true')
  assert.equal(open.button('Tides').getAttribute('aria-pressed'), 'false')
})

test('with no doors on the rail, nothing stands between Dog bots and the foot', () => {
  const { nav, labels } = render({ doors: [], active: null, opened: [] })
  assert.deepEqual(labels(), ['Home', 'Extensions', 'Dog bots'])
  assert.equal(nav.querySelector('[data-rail-doors]')?.children.length, 0)
  assert.equal(nav.querySelector('img'), null)
})

test('with the chat list hidden, a door that has set a list brings it out from its glyph, and one that has not keeps its tooltip', () => {
  setDoorNav('local.tides:tides', { items: [{ id: 'high', label: 'High tide' }] })
  const asked: string[] = []
  const peek = (doorId: string): RailPeek => {
    asked.push(doorId)
    return { open: doorId === 'local.tides:tides', triggerProps: {} }
  }
  const { button } = render({ doors: doors(), active: null, opened: [], doorPeek: peek })
  assert.deepEqual(asked, ['local.tides:tides'], 'only the door with a list asks for the pop-out')
  assert.equal(button('Tides').getAttribute('aria-expanded'), 'true')
  assert.equal(button('Charts').getAttribute('aria-expanded'), null)
})
