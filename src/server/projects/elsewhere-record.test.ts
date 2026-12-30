import { expect, test } from 'vitest'

import {
  isFollowed,
  isPassing,
  mayGoOn,
  onItsTask,
  readElsewhereThread,
  type ElsewhereThread,
} from './elsewhere-record'

const HOUR = 3_600_000
const thread: ElsewhereThread = {
  agentId: 'agent-a',
  place: { environmentId: 'env', chatId: 'chat', machine: 'build-box' },
  agent: { name: 'Fix tax', subagentOf: { agentId: 'lead', startedAt: 1, task: 'Fix it' } } as never,
  launchId: 'launch',
  heard: { seq: 3, from: 0 },
}
const ended = (end: object, heard: object = {}): ElsewhereThread => ({
  ...thread,
  agent: { ...thread.agent, subagentEnd: { at: 0, status: 'completed', ...end } as never },
  heard: { ...thread.heard, ...heard },
})

test('a thread is read back as it was written, and what names none is left out', () => {
  expect(readElsewhereThread(JSON.parse(JSON.stringify(thread)))).toEqual(thread)
  for (const bad of [
    null,
    {},
    { ...thread, agentId: '' },
    { ...thread, launchId: 7 },
    { ...thread, place: { environmentId: 'env', chatId: 'chat' } },
    { ...thread, agent: { name: 'x' } },
    { ...thread, agent: { name: 'x', subagentOf: { agentId: 'lead', startedAt: 'now' } } },
    // Never made, and nothing to make it from.
    { ...thread, place: { ...thread.place, chatId: '' } },
  ])
    expect(readElsewhereThread(bad)).toBeNull()
  expect(readElsewhereThread({ ...thread, heard: { seq: -4, to: 'x', cut: 1 } })?.heard).toEqual({ seq: 0, from: 0 })
  // What is damaged in one that can be found is left out, and the thread stays.
  const damaged = { ...thread, summary: 5, artifacts: 'x', pullRequests: {}, agent: { ...thread.agent } as object }
  expect(readElsewhereThread({ ...damaged, agent: { ...damaged.agent, subagentQueued: { at: 1 } } })).toEqual(thread)
  const waits = { ...thread, agent: { ...thread.agent, subagentQueued: { at: 1, resume: 'More' } } }
  expect(readElsewhereThread(waits)).toEqual(waits)
})

test('one is on its task until it ends, and one that its machine sends on may go on after that', () => {
  expect([onItsTask(thread), mayGoOn(thread, 0), isFollowed(thread, 0)]).toEqual([true, true, true])
  expect([onItsTask({ ...thread, gone: true }), isFollowed({ ...thread, gone: true }, 0)]).toEqual([false, false])
  expect([onItsTask(ended({})), mayGoOn(ended({}), 1)]).toEqual([false, false])
  // Cut off by a restart there, or out of its plan's usage.
  expect(mayGoOn(ended({}, { cut: true }), HOUR / 2)).toBe(true)
  expect(mayGoOn(ended({}, { cut: true }), 2 * HOUR)).toBe(false)
  expect(mayGoOn(ended({ failure: { kind: 'usage_limit' } }), 100 * HOUR)).toBe(true)
  expect(mayGoOn(ended({ failure: { kind: 'usage_limit' } }), 9 * 24 * HOUR)).toBe(false)
  // A person may write to one that ended a while ago.
  expect([isFollowed(ended({}), HOUR), isFollowed(ended({}), 25 * HOUR)]).toEqual([true, false])
})

test('only the next step of a turn that goes on can wait to be written', () => {
  const summary = { sessionId: 's', phase: 'running', updatedAt: 1 } as never as NonNullable<ElsewhereThread['summary']>
  const works = { ...thread, summary }
  const step = { ...works, summary: { ...summary, updatedAt: 2, currentToolTitle: 'Read', lastAssistantTail: 'So' } }
  expect(isPassing(works, step)).toBe(true)
  for (const next of [
    { ...step, heard: { seq: 4, from: 0 } },
    { ...step, asked: true as const },
    { ...step, sending: { message: 'More', commandId: 'c' } },
    { ...step, branch: 'agent/x' },
    { ...step, summary: { ...step.summary, phase: 'waiting_for_input' as const } },
    { ...step, agent: ended({}).agent },
    thread,
  ])
    expect(isPassing(works, next)).toBe(false)
  expect(isPassing(thread, works)).toBe(false)
  // The last words of one that ended may be all that is known of its result.
  const over = { ...ended({}), summary }
  expect(isPassing(over, { ...over, summary: { ...summary, lastAssistantTail: 'Done' } })).toBe(false)
})
