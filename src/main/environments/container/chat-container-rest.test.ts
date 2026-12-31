import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { BackgroundWork } from '../../../server/core/background-work'
import type { SavedSshEnvironment } from '../../../shared/ssh-environments'
import { CHAT_CONTAINER_REST, restDecision, restingChatOf, startChatContainerRest } from './chat-container-rest'

// When a chat's own container is stopped: settled, once nothing runs in it;
// idle, after a while with nothing new; never while a turn runs or the chat
// waits on the person, and never just after it was connected to be used.

const MINUTE = 60_000
/** What a server with nothing of its own to do answers `environment.work`. */
const NO_WORK: BackgroundWork = { schedules: [], watches: [], messages: 0, resumes: 0, compactions: 0, terminals: 0 }
const idle = (activityAt: number) => ({ settledAt: null, activityAt, working: false })

test('an idle chat’s container is stopped after the idle time, counted from its last activity or its last start', () => {
  const now = 100 * MINUTE
  assert.equal(CHAT_CONTAINER_REST.idleMs, 30 * MINUTE)
  assert.equal(restDecision(idle(now - 31 * MINUTE), 0, now), 'stop')
  assert.equal(restDecision(idle(now - 29 * MINUTE), 0, now), 'keep')
  assert.equal(restDecision(idle(now - 60 * MINUTE), now - 5 * MINUTE, now), 'keep', 'just started again to be used')
  assert.equal(restDecision({ ...idle(now - 60 * MINUTE), working: true }, 0, now), 'keep', 'a turn runs')
})

test('a settled chat’s container is stopped soon after the settle, unless it was just started again', () => {
  const now = 100 * MINUTE
  const settled = (at: number) => ({ settledAt: at, activityAt: now, working: false })
  assert.equal(restDecision(settled(now - 3 * MINUTE), 0, now), 'stop')
  assert.equal(restDecision(settled(now - 1 * MINUTE), 0, now), 'keep')
  assert.equal(restDecision(settled(now - 60 * MINUTE), now - MINUTE, now), 'keep')
  assert.equal(restDecision(null, now, now), 'gone', 'a chat that its server answered for and does not list is gone')
})

test('a chat that waits on the person counts as working, and a settle is read off the workspace list', () => {
  const listed = (phase: string) => ({
    workspaces: [{ id: 'chat-1', settledAt: 5, activityAt: 4 }],
    conversations: [{ workspaceId: 'chat-1', phase }],
  })
  assert.deepEqual(restingChatOf('chat-1', listed('idle')), { settledAt: 5, activityAt: 4, working: false })
  assert.equal(restingChatOf('chat-1', listed('waiting_for_approval'))?.working, true)
  assert.equal(restingChatOf('chat-2', listed('idle')), null)
})

test('the check stops only connected chats’ containers that rest, and counts a connection as use', async () => {
  let now = 100 * MINUTE
  const saved = (id: string, container: Partial<NonNullable<SavedSshEnvironment['container']>>) =>
    ({
      id,
      container: { name: `builddog-${id}`, chat: { workspaceId: 'chat-1' }, ...container },
    }) as SavedSshEnvironment
  const machines = [
    saved('a000000000000000', {}),
    saved('b000000000000000', { stopped: true }),
    saved('c000000000000000', { chat: undefined }),
    saved('d000000000000000', {}),
  ]
  const stopped: string[] = []
  let connected: ((connection: { id: string }) => void) | null = null
  const owner = {
    request: async (method: string) =>
      method === 'workspaces.list'
        ? { workspaces: [{ id: 'chat-1', settledAt: null, activityAt: 0 }] }
        : method === 'environment.work'
          ? NO_WORK
          : { conversations: [] },
  }
  const rest = startChatContainerRest({
    list: () => machines,
    connection: (id) => (id === 'd000000000000000' ? null : ({ owner } as never)),
    onConnected: (listener) => (connected = listener),
    stop: async (id) => {
      stopped.push(id)
      return { ok: true }
    },
    disown: () => assert.fail('no chat is gone'),
    now: () => now,
    timing: { checkEveryMs: 10 * 60 * MINUTE },
  })
  connected!({ id: 'a000000000000000' })
  await rest.check()
  assert.deepEqual(stopped, [], 'just connected: counted as used')
  now += 31 * MINUTE
  await rest.check()
  assert.deepEqual(
    stopped,
    ['a000000000000000'],
    'one stopped already, one made by hand and one not connected are left',
  )
  rest.stop()
})

test('what the container’s server does on its own counts as work, and a window’s report of use counts as use', async () => {
  let now = 100 * MINUTE
  const machine = {
    id: 'a000000000000000',
    label: 'Container on this Mac',
    destination: 'builddog-a000000000000000',
    addedAt: 0,
    container: {
      host: { kind: 'local' },
      name: 'builddog-a000000000000000',
      image: 'builddog-agent:0123456789ab',
      createdAt: 0,
      chat: { workspaceId: 'chat-1' },
    },
  } as unknown as SavedSshEnvironment
  let work: BackgroundWork = { ...NO_WORK, messages: 1 }
  const owner = {
    request: async (method: string) =>
      method === 'workspaces.list'
        ? { workspaces: [{ id: 'chat-1', settledAt: 90 * MINUTE }] }
        : method === 'environment.work'
          ? work
          : { conversations: [] },
  }
  const stopped: string[] = []
  let used: ((id: string) => void) | null = null
  const rest = startChatContainerRest({
    list: () => [machine],
    connection: () => ({ owner }) as never,
    onConnected: () => undefined,
    onUsed: (listener) => (used = listener),
    stop: async (id) => {
      stopped.push(id)
      return { ok: true }
    },
    disown: () => assert.fail('no chat is gone'),
    now: () => now,
    timing: { checkEveryMs: 10 * 60 * MINUTE },
  })
  await rest.check()
  now += 10 * MINUTE
  await rest.check()
  assert.deepEqual(stopped, [], 'a message kept to send later holds it')
  work = { ...NO_WORK, resumes: 1 }
  await rest.check()
  assert.deepEqual(stopped, [], 'so does a resume set for when a limit resets')
  work = { ...NO_WORK, terminals: 1 }
  await rest.check()
  assert.deepEqual(stopped, [], 'so does a shell open in one of its terminals')
  work = { ...NO_WORK, watches: [{ url: 'https://github.com/example/app/pull/1', title: 'Fix the login' }] }
  await rest.check()
  assert.deepEqual(stopped, [], 'so does a pull request that is to wake its agent')
  work = { ...NO_WORK, schedules: [{ id: 's', title: 'Every morning', nextRunAt: now + 600 * MINUTE }] }
  await rest.check()
  assert.deepEqual(stopped, [], 'so does a schedule with a run to come')
  work = { ...NO_WORK, compactions: 1 }
  await rest.check()
  assert.deepEqual(stopped, [], 'so does a compaction that is due')
  work = NO_WORK
  used!(machine.id)
  now += 1 * MINUTE
  await rest.check()
  assert.deepEqual(stopped, [], 'a chat open in a window a minute ago counts as use')
  now += 2 * MINUTE
  await rest.check()
  assert.deepEqual(stopped, [machine.id])
  rest.stop()
})

test('a chat that its own server no longer lists leaves its container with no owner, and stopped', async () => {
  const now = 100 * MINUTE
  const machine = (id: string, container: Record<string, unknown>) =>
    ({
      id,
      container: {
        name: `builddog-${id}`,
        chat: { workspaceId: 'chat-1', environmentId: 'env-in-container' },
        ...container,
      },
    }) as unknown as SavedSshEnvironment
  const machines = [
    machine('a000000000000000', {}),
    machine('b000000000000000', { stopped: true }),
    machine('c000000000000000', { provisioning: true }),
    machine('d000000000000000', { chat: { workspaceId: null } }),
    machine('e000000000000000', {}),
    machine('f000000000000000', {}),
    machine('0000000000000001', { chat: { workspaceId: 'chat-1' } }),
    machine('0000000000000002', {}),
    machine('0000000000000003', {}),
  ]
  const empty = async (method: string) =>
    method === 'workspaces.list' ? { workspaces: [] } : method === 'environment.work' ? NO_WORK : { conversations: [] }
  const servers: Record<
    string,
    { environmentId: string | null; owner: { request(method: string): Promise<unknown> } }
  > = {
    // Its own server answers, and lists no chat.
    a000000000000000: { environmentId: 'env-in-container', owner: { request: empty } },
    // Resting, still being made, or still starting its chat: never asked.
    b000000000000000: { environmentId: 'env-in-container', owner: { request: empty } },
    c000000000000000: { environmentId: 'env-in-container', owner: { request: empty } },
    d000000000000000: { environmentId: 'env-in-container', owner: { request: empty } },
    // Its server does not answer the list.
    e000000000000000: {
      environmentId: 'env-in-container',
      owner: {
        request: async (method) =>
          method === 'workspaces.list' ? Promise.reject(new Error('gone away')) : empty(method),
      },
    },
    // Another server answers in the container: it never held the chat.
    f000000000000000: { environmentId: 'env-of-another-data-folder', owner: { request: empty } },
    // A record from before the server was written down: it cannot be told from
    // another data folder's server, so its container is left as it is.
    '0000000000000001': { environmentId: 'env-in-container', owner: { request: empty } },
    // The chat is settled, and still listed.
    '0000000000000002': {
      environmentId: 'env-in-container',
      owner: {
        request: async (method) =>
          method === 'workspaces.list' ? { workspaces: [{ id: 'chat-1', settledAt: now }] } : empty(method),
      },
    },
  }
  const stopped: string[] = []
  const disowned: string[] = []
  const rest = startChatContainerRest({
    list: () => machines,
    // The last one is not connected.
    connection: (id) => (servers[id] ?? null) as never,
    onConnected: () => undefined,
    stop: async (id) => {
      stopped.push(id)
      return { ok: true }
    },
    disown: (id) => disowned.push(id),
    now: () => now,
    timing: { checkEveryMs: 10 * 60 * MINUTE },
  })
  // Just connected: a chat that rests would be kept, but one that is gone is not.
  await rest.check()
  assert.deepEqual(disowned, ['a000000000000000'])
  assert.deepEqual(stopped, ['a000000000000000'])
  rest.stop()
})

test('a container that Docker did not stop is tried again, though nothing is connected to it, until its chat is used', async () => {
  let now = 100 * MINUTE
  const machine = {
    id: 'a000000000000000',
    label: 'Container on this Mac',
    destination: 'builddog-a000000000000000',
    addedAt: 0,
    container: {
      host: { kind: 'local' },
      name: 'builddog-a000000000000000',
      image: 'builddog-agent:0123456789ab',
      createdAt: 0,
      chat: { workspaceId: 'chat-1' },
    },
  } as unknown as SavedSshEnvironment
  const owner = {
    request: async (method: string) =>
      method === 'workspaces.list'
        ? { workspaces: [{ id: 'chat-1', settledAt: 10 * MINUTE }] }
        : method === 'environment.work'
          ? NO_WORK
          : { conversations: [] },
  }
  let connection: object | null = { owner }
  let connected: ((connection: { id: string }) => void) | null = null
  let asked = 0
  const rest = startChatContainerRest({
    list: () => [machine],
    connection: () => connection as never,
    onConnected: (listener) => (connected = listener),
    // Stopping lets the connection go, whether or not Docker then stops the container.
    stop: async () => {
      asked += 1
      connection = null
      return { ok: false }
    },
    disown: () => assert.fail('no chat is gone'),
    now: () => now,
    timing: { checkEveryMs: MINUTE },
  })
  await rest.check()
  now += 3 * MINUTE
  await rest.check()
  assert.equal(asked, 1)
  await rest.check()
  assert.equal(asked, 1, 'not before a while has passed')
  now += MINUTE
  await rest.check()
  assert.equal(asked, 2)
  now += MINUTE
  await rest.check()
  assert.equal(asked, 2, 'each wait is longer than the last')
  now += MINUTE
  await rest.check()
  assert.equal(asked, 3)
  // Its chat is used again: it is left to run, and rests by the rules.
  connection = { owner }
  connected!({ id: machine.id })
  now += 1.5 * MINUTE
  await rest.check()
  assert.equal(asked, 3)
  rest.stop()
})

test('a policy that turns containers off stops every container that BuildDog made, and tries again when Docker does not answer', async () => {
  let now = 100 * MINUTE
  const saved = (id: string, container: object) =>
    ({
      id,
      label: id,
      destination: `builddog-${id}`,
      addedAt: 0,
      container: { host: { kind: 'local' }, name: `builddog-${id}`, ...container },
    }) as unknown as SavedSshEnvironment
  const machines = [
    saved('a000000000000000', { chat: { workspaceId: 'chat-1' } }),
    saved('b000000000000000', { chat: { workspaceId: 'chat-2' }, stopped: true }),
    saved('c000000000000000', {}),
    saved('d000000000000000', { residents: true }),
    saved('f000000000000000', { residents: true, stopped: true }),
    { id: 'e1', label: 'box', destination: 'box', addedAt: 0 } as unknown as SavedSshEnvironment,
  ]
  let docker = false
  const asked: string[] = []
  const rest = startChatContainerRest({
    list: () => machines,
    connection: () => null,
    onConnected: () => undefined,
    stop: () => assert.fail('no chat is asked whether it rests'),
    disown: () => assert.fail('no chat is gone'),
    policy: {
      off: () => true,
      stop: async (id) => {
        asked.push(id)
        return { ok: docker || id !== 'a000000000000000' }
      },
    },
    now: () => now,
    timing: { checkEveryMs: MINUTE },
  })
  // It is checked at once, and not only when the clock first comes round.
  await rest.check()
  assert.deepEqual(
    asked,
    ['a000000000000000', 'b000000000000000', 'c000000000000000', 'f000000000000000'],
    'one marked stopped is asked for too, and the dog bots’ is left to their computer while it is known to run',
  )
  await rest.check()
  assert.equal(asked.length, 4, 'not before a while has passed')
  now += MINUTE
  docker = true
  await rest.check()
  await rest.check()
  assert.deepEqual(asked.slice(4), ['a000000000000000'], 'the one that failed is tried again, and then left')
  rest.stop()
})
