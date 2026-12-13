import { expect, test } from 'vitest'

import { ROW_SEAT_CLASS } from './rowStyle'

// A row at rest gives its width to the title. On hover the row's one action
// takes the place of the time: the seat keeps no more than that action's
// width, so the title's ellipsis does not move.
test('the seat reserves no width at rest, and only the action’s width on hover', () => {
  const atRest = ROW_SEAT_CLASS.split(/\s+/).filter((name) => !name.startsWith('group-'))
  expect(atRest.some((name) => name.startsWith('min-w-') || name.startsWith('pl-'))).toBe(false)
  expect(ROW_SEAT_CLASS).toContain('group-hover:min-w-icon-sm')
  expect(ROW_SEAT_CLASS).toContain('group-focus-within:min-w-icon-sm')
  expect(ROW_SEAT_CLASS).not.toMatch(/group-hover:pl-|44px/u)
})
