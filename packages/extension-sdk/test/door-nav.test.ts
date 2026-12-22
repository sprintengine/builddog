import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  DOOR_NAV_MAX_ITEMS,
  DOOR_NAV_MAX_MENU_ITEMS,
  doorNavProblem,
  doorNavSelectProblem,
  normalizeDoorNav,
} from '../src/door-nav.js'

// A door's list in the sidebar: what `studio.nav.set` and `studio.nav.select`
// take, which BuildDog's window and the fake both check with these.

test('a list is rows with an id and a label, each id once, and a create row with a label', () => {
  assert.equal(doorNavProblem({ items: [] }), null)
  assert.equal(
    doorNavProblem({
      items: [
        {
          id: 'a',
          label: 'A',
          detail: 'Edited today',
          section: 'Shared',
          menu: [{ id: 'x', label: 'X', danger: true }],
        },
      ],
      selected: 'a',
      create: { label: 'New board' },
    }),
    null,
  )
  assert.equal(doorNavProblem({ items: [], selected: null }), null)
  assert.match(doorNavProblem(null) ?? '', /items/)
  assert.match(doorNavProblem({ items: 'a' }) ?? '', /array/)
  assert.match(doorNavProblem({ items: [{ id: 'a' }] }) ?? '', /items\[0\]\.label/)
  assert.match(doorNavProblem({ items: [{ id: '', label: 'A' }] }) ?? '', /items\[0\]\.id/)
  assert.match(doorNavProblem({ items: [{ id: 'a', label: 'x'.repeat(201) }] }) ?? '', /longer than 200/)
  assert.match(
    doorNavProblem({
      items: [
        { id: 'a', label: 'A' },
        { id: 'a', label: 'B' },
      ],
    }) ?? '',
    /used by another row/,
  )
  assert.match(doorNavProblem({ items: [{ id: 'a', label: 'A', menu: [{ id: 'x' }] }] }) ?? '', /menu\[0\]\.label/)
  assert.match(
    doorNavProblem({ items: [{ id: 'a', label: 'A', menu: [{ id: 'x', label: 'X', danger: 'yes' }] }] }) ?? '',
    /danger/,
  )
  const menu = Array.from({ length: DOOR_NAV_MAX_MENU_ITEMS + 1 }, (_, index) => ({ id: `m${index}`, label: 'M' }))
  assert.match(doorNavProblem({ items: [{ id: 'a', label: 'A', menu }] }) ?? '', /at most/)
  const items = Array.from({ length: DOOR_NAV_MAX_ITEMS + 1 }, (_, index) => ({ id: `r${index}`, label: 'R' }))
  assert.match(doorNavProblem({ items }) ?? '', /at most/)
  assert.match(doorNavProblem({ items: [], create: {} }) ?? '', /create\.label/)
  assert.match(doorNavProblem({ items: [], selected: 7 }) ?? '', /selected/)
})

test("a row's progress is whole counts, and only the named ones are kept", () => {
  const row = (progress: unknown) => ({ items: [{ id: 'a', label: 'A', progress }] })
  assert.equal(doorNavProblem(row({ done: 5, inReview: 1, inProgress: 0, remaining: 3 })), null)
  assert.match(doorNavProblem(row({ remaining: 3 })) ?? '', /progress\.done/)
  assert.match(doorNavProblem(row({ done: -1 })) ?? '', /progress\.done/)
  assert.match(doorNavProblem(row({ done: 1, inReview: 0.5 })) ?? '', /progress\.inReview/)
  assert.match(doorNavProblem(row('half')) ?? '', /progress is/)
  assert.deepEqual(normalizeDoorNav(row({ done: 1, remaining: 2, blocked: 4 }) as never).items[0], {
    id: 'a',
    label: 'A',
    progress: { done: 1, remaining: 2 },
  })
})

test('a select names a row or none', () => {
  assert.equal(doorNavSelectProblem({ id: 'a' }), null)
  assert.equal(doorNavSelectProblem({ id: null }), null)
  assert.match(doorNavSelectProblem({}) ?? '', /nav\.select/)
  assert.match(doorNavSelectProblem({ id: 3 }) ?? '', /nav\.select/)
})

test('a list is kept with only what the contract names', () => {
  assert.deepEqual(
    normalizeDoorNav({
      items: [{ id: 'a', label: 'A', menu: [{ id: 'x', label: 'X', danger: false }], extra: 1 } as never],
    }),
    { items: [{ id: 'a', label: 'A', menu: [{ id: 'x', label: 'X' }] }], selected: null },
  )
})
