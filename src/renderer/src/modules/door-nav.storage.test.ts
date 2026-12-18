// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

// The last list that each door set outlives a restart, so the rail's pop-out
// can show it before the door has been opened again. A restart is a fresh
// copy of the module over the same storage.

const DOOR = 'acme.tasks:tasks'

async function freshDoorNav() {
  vi.resetModules()
  return import('./door-nav')
}

afterEach(async () => {
  ;(await import('./door-nav')).resetDoorNavs()
  localStorage.clear()
})

test('a door’s last list is there again after a restart, before its frame sets one', async () => {
  const before = await freshDoorNav()
  before.setDoorNav(DOOR, {
    items: [
      { id: 'overview', label: 'Overview', detail: '47 tasks open' },
      { id: 'urgent', label: 'Urgent', section: 'Tasks' },
    ],
    selected: 'overview',
  })
  const after = await freshDoorNav()
  assert.deepEqual(
    after.getDoorNav(DOOR).nav?.items.map((item) => item.id),
    ['overview', 'urgent'],
  )
  assert.equal(after.getDoorNav(DOOR).nav?.selected, 'overview')
  assert.equal(after.getDoorNav('acme.tasks:other').nav, null, 'a door that never set a list has none')
})

test('a stored list that is not a door’s list is ignored', async () => {
  localStorage.setItem(`door-nav:${DOOR}`, JSON.stringify({ items: 'not a list' }))
  const doorNav = await freshDoorNav()
  assert.equal(doorNav.getDoorNav(DOOR).nav, null)
  localStorage.setItem(`door-nav:${DOOR}`, '{not json')
  const again = await freshDoorNav()
  assert.equal(again.getDoorNav(DOOR).nav, null)
})

test('an extension taken out of the window keeps its remembered lists for when it comes back', async () => {
  const doorNav = await freshDoorNav()
  doorNav.setDoorNav(DOOR, { items: [{ id: 'a', label: 'A' }] })
  doorNav.forgetDoorNavs('acme.tasks')
  assert.deepEqual(
    doorNav.getDoorNav(DOOR).nav?.items.map((item) => item.id),
    ['a'],
  )
})
