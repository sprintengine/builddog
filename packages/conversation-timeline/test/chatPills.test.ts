import { expect, test } from 'vitest'
import {
  chatPillsSaying,
  deriveTaskList,
  liveAgentsForPill,
  pullRequestsForPill,
  runningPillOf,
  tasksPillShows,
} from '../src/chatPills.js'
import type { TranscriptEntry } from '../src/conversationProjection.js'

type Assistant = Extract<TranscriptEntry, { kind: 'assistant' }>

const user = (id: string): TranscriptEntry => ({ kind: 'user', id, text: 'go' })
const assistant = (turnId: string, status: Assistant['status'] = 'streaming'): TranscriptEntry => ({
  kind: 'assistant',
  turnId,
  text: '',
  reasoning: '',
  status,
})
const todoWrite = (id: string, turnId: string, todos: { content: string; status: string; activeForm?: string }[]) =>
  ({
    kind: 'tool',
    id,
    turnId,
    name: 'TodoWrite',
    toolKind: 'todo',
    status: 'done',
    input: { todos },
  }) satisfies TranscriptEntry

const LIST = [
  { content: 'Read the config', status: 'completed' },
  { content: 'Write the test', status: 'in_progress', activeForm: 'Writing the test' },
  { content: 'Run the suite', status: 'pending' },
]

test('the task list is live while the turn that wrote it runs', () => {
  const entries = [user('u1'), assistant('t1'), todoWrite('a', 't1', LIST)]
  expect(deriveTaskList(entries, true)).toMatchObject({
    completed: 1,
    total: 3,
    current: 'Writing the test',
    live: true,
  })
})

test('the list is kept after the agent stops, and after the next message', () => {
  const ended = [user('u1'), assistant('t1', 'complete'), todoWrite('a', 't1', LIST)]
  expect(deriveTaskList(ended, false)).toMatchObject({ completed: 1, total: 3, current: 'Write the test', live: false })
  const next = [...ended, user('u2'), assistant('t2')]
  expect(deriveTaskList(next, true)).toMatchObject({ total: 3, live: false })
})

test('a finished list stays too, until the agent writes a new one', () => {
  const done = LIST.map((step) => ({ ...step, status: 'completed' }))
  const entries = [user('u1'), assistant('t1', 'complete'), todoWrite('a', 't1', done)]
  expect(deriveTaskList(entries, false)).toMatchObject({ completed: 3, total: 3 })
  const replaced = [
    ...entries,
    user('u2'),
    assistant('t2'),
    todoWrite('b', 't2', [{ content: 'New', status: 'pending' }]),
  ]
  expect(deriveTaskList(replaced, true)).toMatchObject({ completed: 0, total: 1, current: 'New', live: true })
})

test('no list, no pill; a goal alone still shows it', () => {
  expect(deriveTaskList([user('u1'), assistant('t1')], true)).toBeNull()
  expect(deriveTaskList([user('u1'), assistant('t1'), todoWrite('a', 't1', [])], true)).toBeNull()
  expect(tasksPillShows(null, null)).toBe(false)
  expect(tasksPillShows(null, { objective: 'Ship it', status: 'active' })).toBe(true)
})

test('Running names the first server up, and counts the rest with the background work', () => {
  const servers = [
    { id: 'a', port: 5173, state: 'running' as const },
    { id: 'b', port: 6006, state: 'stopped' as const },
    { id: 'c', port: 8080, state: 'starting' as const },
  ]
  const monitor = { taskId: 'm', kind: 'monitor' as const, description: 'CI checks' }
  expect(runningPillOf(servers, [monitor])).toEqual({
    servers: [servers[0], servers[2]],
    tasks: [monitor],
    port: 5173,
    more: 2,
  })
  expect(runningPillOf([], [monitor])).toMatchObject({ port: null, more: 1 })
  expect(runningPillOf([servers[1]], [])).toBeNull()
  expect(runningPillOf(null, undefined)).toBeNull()
})

test('the open pull request comes first, then the newest of the rest', () => {
  const merged = { url: 'm', number: 1, state: 'merged' as const, openedAt: 30 }
  const open = { url: 'o', number: 2, state: 'open' as const, openedAt: 10 }
  const closed = { url: 'c', number: 3, state: 'closed' as const, openedAt: 20 }
  expect(pullRequestsForPill([merged, open, closed]).map((pr) => pr.url)).toEqual(['o', 'm', 'c'])
  expect(pullRequestsForPill(undefined)).toEqual([])
})

test('only live agents, and the count of pills saying something', () => {
  expect(
    liveAgentsForPill([
      { key: 'a', live: true },
      { key: 'b', live: false },
    ]).map((a) => a.key),
  ).toEqual(['a'])
  expect(chatPillsSaying({ agents: true, tasks: false, pr: true })).toBe(2)
})

test('a list the agent cleared or cancelled is gone, and the one before it does not come back', () => {
  const first = [user('u1'), assistant('t1', 'complete'), todoWrite('a', 't1', LIST)]
  expect(deriveTaskList([...first, user('u2'), assistant('t2'), todoWrite('b', 't2', [])], true)).toBeNull()
  const cancelled = [{ content: 'Drop it', status: 'cancelled' }]
  expect(deriveTaskList([...first, user('u2'), assistant('t2'), todoWrite('b', 't2', cancelled)], true)).toBeNull()
})
