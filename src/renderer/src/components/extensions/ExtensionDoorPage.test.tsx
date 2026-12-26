// @vitest-environment jsdom
import assert from 'node:assert/strict'

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test } from 'vitest'

import { attachDoorNavFrame, getDoorNav, resetDoorNavs, setDoorNav } from '../../modules/door-nav'
import { ContextRailSlotContext, SidebarHiddenContext } from '../workspace/globalSurface/contextRail'
import { SurfaceExitContext } from '../workspace/globalSurface/surfaceBackNav'
import { DoorNavPeek, DoorNavRail, doorNavSections, ExtensionDoorPage, PlainDoorPage } from './ExtensionDoorPage'
import { GlobalSurfaceShell } from '../workspace/globalSurface/GlobalSurfaceShell'

// A door that lists its navigation in the sidebar (`"sidebar": true`): its
// list is the door's rail, which the window lifts into the sidebar's column,
// as Settings' sections are. A row back to the chats heads it, then the door's
// "New …" row, then its rows by section. Pressing a row selects it and tells
// the door; a row's menu is its right-click menu.

const DOOR = 'acme.canvas:boards'
let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: unknown }).api = {}
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
  root = null
  host = null
  resetDoorNavs()
})

async function render(node: React.ReactNode): Promise<void> {
  await act(async () => root!.render(node))
}

const rows = () => [...host!.querySelectorAll<HTMLButtonElement>('[data-door-nav-row]')]

test('the rows stand in their sections, each where its first row is, and the loose rows first', () => {
  const sections = doorNavSections([
    { id: 'a', label: 'A', section: 'Shared' },
    { id: 'b', label: 'B' },
    { id: 'c', label: 'C', section: 'Archive' },
    { id: 'd', label: 'D', section: 'Shared' },
  ])
  assert.deepEqual(
    sections.map((section) => [section.name, section.items.map((item) => item.id)]),
    [
      [null, ['b']],
      ['Shared', ['a', 'd']],
      ['Archive', ['c']],
    ],
  )
})

test('a row that counts work shows the share that is done and a bar in place of its detail', async () => {
  setDoorNav(DOOR, {
    items: [
      {
        id: 'f1',
        label: 'Shortcuts',
        detail: '5 of 9 done',
        progress: { done: 5, inReview: 1, inProgress: 1, remaining: 2 },
      },
      { id: 'f2', label: 'Sign-in', detail: 'No tasks yet', progress: { done: 0 } },
    ],
  })
  await render(<DoorNavRail surfaceId={DOOR} title="Tasks" />)
  const [some, none] = rows()
  assert.ok(some!.textContent!.includes('5/9'))
  assert.ok(!some!.textContent!.includes('5 of 9 done'))
  assert.equal(
    some!.querySelector('[role="progressbar"]')?.getAttribute('aria-valuetext'),
    '5 done, 1 in review, 1 in progress, 2 remaining',
  )
  assert.ok(none!.textContent!.includes('No tasks yet'))
  assert.equal(none!.querySelector('[role="progressbar"]'), null)
})

test('the list the door set last shows at once, and a press selects the row and tells the door', async () => {
  setDoorNav(DOOR, {
    items: [
      { id: 'b1', label: 'Roadmap', detail: 'Edited today' },
      { id: 'b2', label: 'Ideas', section: 'Shared' },
    ],
    selected: 'b1',
    create: { label: 'New board' },
  })
  const heard: unknown[] = []
  attachDoorNavFrame(DOOR, (event, payload) => heard.push([event, payload]))
  let left = 0
  await render(
    <SurfaceExitContext.Provider value={{ leave: () => void (left += 1) }}>
      <DoorNavRail surfaceId={DOOR} title="Canvas" />
    </SurfaceExitContext.Provider>,
  )
  const text = host!.textContent ?? ''
  assert.ok(text.indexOf('Chats') < text.indexOf('New board'))
  assert.ok(text.indexOf('New board') < text.indexOf('Roadmap'))
  assert.ok(text.includes('Edited today'))
  assert.ok(text.indexOf('Roadmap') < text.indexOf('Shared'))
  assert.deepEqual(
    rows().map((row) => [row.dataset.doorNavRow, row.getAttribute('aria-current')]),
    [
      ['b1', 'true'],
      ['b2', null],
    ],
  )
  await act(async () => rows()[1]!.click())
  assert.equal(getDoorNav(DOOR).nav?.selected, 'b2')
  assert.equal(rows()[1]!.getAttribute('aria-current'), 'true')
  const create = [...host!.querySelectorAll('button')].find((button) => button.textContent === 'New board')!
  await act(async () => create.click())
  const chats = [...host!.querySelectorAll('button')].find((button) => button.textContent === 'Chats')!
  await act(async () => chats.click())
  assert.deepEqual(heard, [
    ['nav.select', { id: 'b2' }],
    ['nav.create', {}],
  ])
  assert.equal(left, 1)
})

test('a row’s menu opens on a right click and tells the door which item was chosen', async () => {
  setDoorNav(DOOR, {
    items: [
      {
        id: 'b1',
        label: 'Roadmap',
        menu: [
          { id: 'rename', label: 'Rename' },
          { id: 'delete', label: 'Delete', danger: true },
        ],
      },
      { id: 'b2', label: 'Ideas' },
    ],
  })
  const heard: unknown[] = []
  attachDoorNavFrame(DOOR, (event, payload) => heard.push([event, payload]))
  await render(<DoorNavRail surfaceId={DOOR} title="Canvas" />)
  // A row without a menu keeps the right click to itself.
  await act(async () => {
    rows()[1]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }))
  })
  assert.equal(document.querySelector('[role="menu"]'), null)
  await act(async () => {
    rows()[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }))
  })
  const menu = document.querySelector('[role="menu"]')!
  const items = [...menu.querySelectorAll('[role="menuitem"]')]
  assert.deepEqual(
    items.map((item) => item.textContent),
    ['Rename', 'Delete'],
  )
  await act(async () => (items[1] as HTMLElement).click())
  assert.deepEqual(heard, [['nav.menu', { id: 'b1', action: 'delete' }]])
  assert.equal(document.querySelector('[role="menu"]'), null)
})

test('the rail is declared before the door has set any list, and lifts into the sidebar’s column', async () => {
  const column = document.createElement('div')
  document.body.append(column)
  const presence: boolean[] = []
  await render(
    <ContextRailSlotContext.Provider value={{ el: column, onRailPresence: (present) => presence.push(present) }}>
      <GlobalSurfaceShell ariaLabel="Canvas" rail={<DoorNavRail surfaceId={DOOR} title="Canvas" />}>
        <div />
      </GlobalSurfaceShell>
    </ContextRailSlotContext.Provider>,
  )
  assert.equal(presence.at(-1), true)
  assert.ok(column.textContent?.includes('Chats'))
  assert.equal(column.querySelectorAll('[data-door-nav-row]').length, 0)
  await act(async () => setDoorNav(DOOR, { items: [{ id: 'b1', label: 'Roadmap' }] }))
  assert.equal(column.querySelectorAll('[data-door-nav-row]').length, 1)
  column.remove()
})

test('in the rail’s pop-out the list has no row back to the chats, and a press opens the door, which hears it once it loads', async () => {
  setDoorNav(DOOR, {
    items: [
      { id: 'b1', label: 'Roadmap' },
      { id: 'b2', label: 'Ideas' },
    ],
    selected: 'b1',
    create: { label: 'New board' },
  })
  const opened: string[] = []
  await render(<DoorNavPeek surfaceId={DOOR} title="Canvas" width={260} onUse={() => opened.push('open')} />)
  assert.ok(host!.querySelector('[role="region"][aria-label="Canvas"]'))
  assert.ok(!(host!.textContent ?? '').includes('Chats'))
  await act(async () => rows()[1]!.click())
  assert.deepEqual(opened, ['open'])
  assert.equal(getDoorNav(DOOR).nav?.selected, 'b2')
  // The door's page loads after the press, and hears it then.
  const heard: unknown[] = []
  attachDoorNavFrame(DOOR, (event, payload) => heard.push([event, payload]))
  assert.deepEqual(heard, [['nav.select', { id: 'b2' }]])
})

test('with the sidebar hidden a door on the rail draws no list beside its page, and shown again it does', async () => {
  setDoorNav(DOOR, { items: [{ id: 'b1', label: 'Roadmap' }] })
  const page = (hidden: boolean, onRail = true) => (
    <SidebarHiddenContext.Provider value={hidden}>
      <ExtensionDoorPage extensionKey="acme.canvas" doorId="boards" title="Canvas" surfaceId={DOOR} onRail={onRail}>
        <p>board</p>
      </ExtensionDoorPage>
    </SidebarHiddenContext.Provider>
  )
  await render(page(true))
  assert.equal(host!.querySelector('aside'), null)
  assert.equal(rows().length, 0)
  assert.match(host!.textContent ?? '', /board/)

  await render(page(false))
  assert.notEqual(host!.querySelector('aside'), null)
  assert.deepEqual(
    rows().map((row) => row.textContent),
    ['Roadmap'],
  )

  // A door with no glyph on the rail has no pop-out to show its list in, so
  // the list stays beside the page while the sidebar is hidden.
  await render(page(true, false))
  assert.notEqual(host!.querySelector('aside'), null)
  assert.deepEqual(
    rows().map((row) => row.textContent),
    ['Roadmap'],
  )
})

test('in the rail’s pop-out the list stands on the sidebar card’s ground', async () => {
  setDoorNav(DOOR, { items: [{ id: 'b1', label: 'Roadmap' }] })
  await render(<DoorNavPeek surfaceId={DOOR} title="Canvas" width={280} onUse={() => undefined} />)
  const card = host!.querySelector('[role="region"]')
  assert.ok(card?.classList.contains('sidebar-card'))
  assert.ok(card?.classList.contains('side-lines'))
  assert.ok(card?.parentElement?.classList.contains('side-lines'))
})

test('in a joined list, a row of a machine that is away is drawn dimmed and takes no press', async () => {
  setDoorNav(DOOR, {
    items: [
      { id: 'm1:b1', label: 'Roadmap', section: 'mac-mini' },
      { id: 'm2:b1', label: 'Roadmap', section: 'dev-macbook-air', away: true },
    ],
    selected: null,
  })
  const opened: string[] = []
  await render(<DoorNavPeek surfaceId={DOOR} title="Canvas" width={260} onUse={() => opened.push('open')} />)
  const [here, away] = rows()
  assert.equal(here!.disabled, false)
  assert.equal(away!.disabled, true)
  await act(async () => away!.click())
  assert.deepEqual(opened, [])
  assert.equal(getDoorNav(DOOR).nav?.selected, null)
})

test('a door with no list says which extension its page is from, once', async () => {
  const heading = (): string | null | undefined => host!.querySelector('h2')?.textContent
  await render(
    <PlainDoorPage extensionName="Token count" title="Token overview">
      page
    </PlainDoorPage>,
  )
  assert.equal(heading(), 'Token count›Token overview')
  await render(
    <PlainDoorPage extensionName="Canvas" title="Canvas">
      page
    </PlainDoorPage>,
  )
  assert.equal(heading(), 'Canvas')
})
