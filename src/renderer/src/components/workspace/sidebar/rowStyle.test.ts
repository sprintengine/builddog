import { expect, test } from 'vitest'

import { ROW_SEAT_CLASS } from './rowStyle'

// The seat is as wide as what it says, at rest and on hover: the row's one
// action is drawn over the end of the line, so the title's ellipsis never moves.
test('the seat reserves no width, at rest or on hover', () => {
  for (const name of ROW_SEAT_CLASS.split(/\s+/)) expect(name).not.toMatch(/min-w-|pl-/u)
})
