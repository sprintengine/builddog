// One frame door joined from several servers, for a door whose worker sets
// its sidebar list (frame-door.ts, and
// docs/decisions/0002-one-door-for-each-extension.md). Each server here is a
// list as its worker set it, and a test reads the joined list, which server's
// page the client draws, and what each page hears.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ExtensionDoorNav } from '../../extension-sdk/src/door-nav.js'
import { createJoinedFrameDoor, type JoinedFrameDoor } from '../src/frame-door.js'

const MINI = { key: 'local', name: 'mac-mini', own: true }
const AIR = { key: 'tailnet:air', name: 'dev-macbook-air' }

/** A Canvas-like list: a board `b1` on every machine, one more of the machine's own, and a "New board" row. */
function boards(...extra: string[]): ExtensionDoorNav {
  return {
    items: [
      { id: 'b1', label: 'Sketch', menu: [{ id: 'rename', label: 'Rename' }] },
      ...extra.map((id) => ({ id, label: id.toUpperCase() })),
    ],
    create: { label: 'New board' },
  }
}

function door(): JoinedFrameDoor {
  return createJoinedFrameDoor({ onMachine: (label, machine) => `${label} on ${machine}` })
}

/** Both machines, each with its list. */
function both(): JoinedFrameDoor {
  const joined = door()
  joined.setServers([MINI, AIR])
  joined.setList(MINI.key, boards('b2'))
  joined.setList(AIR.key, boards('b3'))
  return joined
}

const idOf = (joined: JoinedFrameDoor, label: string, section: string): string => {
  const row = joined.state().nav!.items.find((item) => item.label === label && item.section === section)
  assert.ok(row, `${label} under ${section}`)
  return row.id
}

test("the list joins both machines' rows under their names, two b1s apart", () => {
  const joined = both()
  const { nav, shown } = joined.state()
  assert.deepEqual(
    nav!.items.map((item) => [item.label, item.section]),
    [
      ['Sketch', 'mac-mini'],
      ['B2', 'mac-mini'],
      ['Sketch', 'dev-macbook-air'],
      ['B3', 'dev-macbook-air'],
    ],
  )
  const ids = nav!.items.map((item) => item.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(nav!.create, { label: 'New board' })
  assert.equal(nav!.selected, null)
  // With nothing chosen, the lead's page is drawn: the client's own machine.
  assert.equal(shown, MINI.key)
})

test("a press on a row goes to its own server's page, with the row's own id, and draws that page", () => {
  const joined = both()
  const air = idOf(joined, 'Sketch', 'dev-macbook-air')
  assert.deepEqual(joined.use('nav.select', { id: air }), [
    { key: AIR.key, event: 'nav.select', payload: { id: 'b1' } },
  ])
  assert.equal(joined.state().shown, AIR.key)
  assert.equal(joined.state().nav!.selected, air)
  const mini = idOf(joined, 'Sketch', 'mac-mini')
  assert.deepEqual(joined.use('nav.select', { id: mini }), [
    { key: MINI.key, event: 'nav.select', payload: { id: 'b1' } },
  ])
  assert.equal(joined.state().shown, MINI.key)
})

test('"New board" goes to the lead server, whose page is drawn', () => {
  const joined = both()
  joined.use('nav.select', { id: idOf(joined, 'B3', 'dev-macbook-air') })
  assert.deepEqual(joined.use('nav.create', {}), [{ key: MINI.key, event: 'nav.create', payload: {} }])
  assert.equal(joined.state().shown, MINI.key)
  assert.equal(joined.state().nav!.selected, null)
})

test('without the own machine, the lead is the first server whose worker set a list', () => {
  const joined = door()
  const box = { key: 'ssh:build-box', name: 'build-box' }
  joined.setServers([AIR, box])
  joined.setList(box.key, boards())
  joined.setList(AIR.key, boards())
  assert.equal(joined.state().shown, box.key)
  assert.deepEqual(joined.use('nav.create', {}), [{ key: box.key, event: 'nav.create', payload: {} }])
})

test("a row's menu goes to its own server, whose page is drawn on that row first", () => {
  const joined = both()
  const air = idOf(joined, 'Sketch', 'dev-macbook-air')
  assert.deepEqual(joined.use('nav.menu', { id: air, action: 'rename' }), [
    { key: AIR.key, event: 'nav.select', payload: { id: 'b1' } },
    { key: AIR.key, event: 'nav.menu', payload: { id: 'b1', action: 'rename' } },
  ])
  // Its page is drawn now, so a second item of the menu goes straight to it.
  assert.deepEqual(joined.use('nav.menu', { id: air, action: 'rename' }), [
    { key: AIR.key, event: 'nav.menu', payload: { id: 'b1', action: 'rename' } },
  ])
})

test("the client follows the row that a page says it shows, on that page's server", () => {
  const joined = both()
  joined.use('nav.create', {})
  // The page made a board, which its worker lists, and showed it.
  joined.setList(MINI.key, boards('b2', 'b4'))
  joined.follow(MINI.key, 'b4')
  assert.equal(joined.state().nav!.selected, idOf(joined, 'B4', 'mac-mini'))
  // An agent showed a board on the other machine's page while it was drawn.
  joined.use('nav.select', { id: idOf(joined, 'Sketch', 'dev-macbook-air') })
  joined.follow(AIR.key, 'b3')
  assert.equal(joined.state().nav!.selected, idOf(joined, 'B3', 'dev-macbook-air'))
  assert.equal(joined.state().shown, AIR.key)
})

test('a server that goes away keeps its last rows, dimmed and without presses, and comes back', () => {
  const joined = both()
  const air = idOf(joined, 'Sketch', 'dev-macbook-air')
  joined.use('nav.select', { id: air })
  joined.setServers([MINI])
  const rows = joined.state().nav!.items
  assert.deepEqual(
    rows.filter((item) => item.away).map((item) => item.label),
    ['Sketch', 'B3'],
  )
  assert.equal(
    rows.some((item) => item.section === 'mac-mini' && item.away),
    false,
  )
  // Its page is not drawn while it is away, and its rows take no press.
  assert.equal(joined.state().shown, MINI.key)
  assert.equal(joined.state().nav!.selected, null)
  assert.deepEqual(joined.use('nav.select', { id: air }), [])
  joined.setServers([MINI, AIR])
  assert.equal(
    joined.state().nav!.items.some((item) => item.away),
    false,
  )
  assert.equal(joined.state().shown, AIR.key)
})

test('a server that no longer has the door leaves with its rows, and one that is only left out keeps them', () => {
  const joined = both()
  joined.use('nav.select', { id: idOf(joined, 'Sketch', 'dev-macbook-air') })
  // It is reconnecting: nothing was answered, so its rows wait for it.
  joined.setServers([MINI], [])
  assert.equal(joined.state().nav!.items.filter((item) => item.away).length, 2)
  // It answered, without the door.
  joined.setServers([MINI], [AIR.key])
  assert.deepEqual(
    joined.state().nav!.items.map((item) => item.label),
    ['Sketch', 'B2'],
  )
  assert.equal(joined.state().shown, MINI.key)
  // Installed there again, it starts afresh.
  joined.setServers([MINI, AIR])
  assert.equal(joined.state().nav!.items.length, 2)
  joined.setList(AIR.key, boards())
  assert.equal(joined.state().nav!.items.length, 3)
})

test('the last rows leave an empty list behind them, and not the rows', () => {
  const joined = door()
  joined.setServers([MINI, AIR])
  joined.setList(AIR.key, boards())
  joined.setServers([MINI], [AIR.key])
  assert.deepEqual(joined.state().nav, { items: [], selected: null })
  joined.setList(MINI.key, boards())
  assert.equal(joined.state().nav!.items.length, 1)
})

test("with one server, the list is that server's own, and a row goes to it as it is", () => {
  const joined = door()
  joined.setServers([MINI])
  joined.setList(MINI.key, boards('b2'))
  assert.deepEqual(
    joined.state().nav!.items.map((item) => [item.id, item.section]),
    [
      ['b1', undefined],
      ['b2', undefined],
    ],
  )
  assert.deepEqual(joined.use('nav.select', { id: 'b2' }), [
    { key: MINI.key, event: 'nav.select', payload: { id: 'b2' } },
  ])
  assert.equal(joined.state().nav!.selected, 'b2')
  // A second server joins: the chosen row stays chosen, under its machine's name now.
  joined.setServers([MINI, AIR])
  joined.setList(AIR.key, boards())
  assert.equal(joined.state().nav!.selected, idOf(joined, 'B2', 'mac-mini'))
})

test("the chosen row is kept for its own server's page, in that server's own id, and for no other", () => {
  const joined = both()
  assert.equal(joined.chosen(MINI.key), null)
  joined.use('nav.select', { id: idOf(joined, 'B3', 'dev-macbook-air') })
  assert.equal(joined.chosen(AIR.key), 'b3')
  assert.equal(joined.chosen(MINI.key), null)
})
