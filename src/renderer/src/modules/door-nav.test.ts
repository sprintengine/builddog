import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import {
  attachDoorNavFrame,
  chooseDoorNavMenu,
  forgetDoorNavs,
  getDoorNav,
  pressDoorNavCreate,
  pressDoorNavRow,
  resetDoorNavs,
  selectDoorNavRow,
  setDoorNav,
} from './door-nav'

// The lists that doors keep in the window's sidebar: kept after the door
// closes, so the next open shows them at once, and what the person does with
// them reaches the door's frame, waiting for it while it loads.

afterEach(() => resetDoorNavs())

const DOOR = 'acme.canvas:boards'

test('a door’s list is kept by its surface id, and a press selects the row and tells the frame', () => {
  setDoorNav(DOOR, {
    items: [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ],
    selected: 'a',
  })
  const heard: unknown[] = []
  const detach = attachDoorNavFrame(DOOR, (event, payload) => heard.push([event, payload]))
  pressDoorNavRow(DOOR, 'b')
  pressDoorNavCreate(DOOR)
  chooseDoorNavMenu(DOOR, 'a', 'delete')
  assert.equal(getDoorNav(DOOR).nav?.selected, 'b')
  assert.equal(getDoorNav(DOOR).presses, 3)
  assert.deepEqual(heard, [
    ['nav.select', { id: 'b' }],
    ['nav.create', {}],
    ['nav.menu', { id: 'a', action: 'delete' }],
  ])
  // The frame closed: the list stays for the next open.
  detach()
  assert.deepEqual(
    getDoorNav(DOOR).nav?.items.map((item) => item.id),
    ['a', 'b'],
  )
})

test('a press before the frame attached waits for it', () => {
  setDoorNav(DOOR, { items: [{ id: 'a', label: 'A' }] })
  pressDoorNavRow(DOOR, 'a')
  const heard: unknown[] = []
  attachDoorNavFrame(DOOR, (event, payload) => heard.push([event, payload]))
  assert.deepEqual(heard, [['nav.select', { id: 'a' }]])
})

test('the frame’s own select moves the selection, and an extension taken out takes its lists', () => {
  setDoorNav(DOOR, { items: [{ id: 'a', label: 'A' }] })
  setDoorNav('other:door', { items: [] })
  selectDoorNavRow(DOOR, 'a')
  assert.equal(getDoorNav(DOOR).nav?.selected, 'a')
  forgetDoorNavs('acme.canvas')
  assert.equal(getDoorNav(DOOR).nav, null)
  assert.notEqual(getDoorNav('other:door').nav, null)
})
