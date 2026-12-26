import { expect, test } from 'vitest'

import { restartQuestionBody } from './restartQuestion'

const workspaces = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: `Chat ${id.toUpperCase()}` }))
const chat = (workspaceId: string, status = 'running') => ({ workspaceId, status, phase: status }) as never
const terminal = (workspaceId: string, kind = 'agent', activity = 'working') =>
  ({ kind, workspaceId, processAlive: true, activity: { kind: activity } }) as never

test('nothing is asked while nothing works', () => {
  expect(restartQuestionBody([], [], workspaces)).toBeNull()
  expect(
    restartQuestionBody([chat('a', 'stopped')], [terminal('b', 'agent', 'idle'), terminal('c', 'shell')], workspaces),
  ).toBeNull()
})

test('the working chats are named, each once, and carry on after the restart', () => {
  expect(restartQuestionBody([chat('a')], [], workspaces)).toBe(
    '“Chat A” is still working. It stops now and carries on after the restart.',
  )
  expect(restartQuestionBody([chat('a'), chat('a'), chat('b')], [], workspaces)).toBe(
    '“Chat A” and “Chat B” are still working. They stop now and carry on after the restart.',
  )
  expect(
    restartQuestionBody(
      ['a', 'b', 'c', 'd'].map((id) => chat(id)),
      [],
      workspaces,
    ),
  ).toContain('“Chat A”, “Chat B”, “Chat C” and 1 more are')
})

test('an agent in a terminal is said not to carry on', () => {
  expect(restartQuestionBody([], [terminal('c')], workspaces)).toBe(
    '“Chat C” is working in a terminal. It stops, and won’t carry on by itself.',
  )
  expect(restartQuestionBody([chat('gone')], [], workspaces)).toMatch(/^An unnamed chat is still working/)
})
