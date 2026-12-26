import { expect, test } from 'vitest'

import { commandMark } from './commandMark'

test('a command wears the mark of what it is about, the closest one first', () => {
  expect(commandMark('git.worktrees.open')).toEqual({ kind: 'worktree' })
  expect(commandMark('panel.git.toggle')).toEqual({ kind: 'git' })
  expect(commandMark('acme.weather.show')).toEqual({ kind: 'extension' })
})
