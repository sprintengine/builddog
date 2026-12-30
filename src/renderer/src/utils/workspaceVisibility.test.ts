import { expect, test } from 'vitest'

import { isHiddenFromRail } from './workspaceVisibility'

test('a dog bot’s own chat is hidden by the mark on its agent, and a chat without it is not', () => {
  expect(isHiddenFromRail({ agents: { a: { resident: 'biscuit' }, helper: {} } })).toBe(true)
  expect(isHiddenFromRail({ agents: { a: {} } })).toBe(false)
})
