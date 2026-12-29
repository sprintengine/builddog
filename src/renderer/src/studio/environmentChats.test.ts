import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import type { StudioClient, StudioClientState } from '../../../../packages/client-runtime/src/public'
import type { ConversationSessionSummary } from '../../../shared/conversation-runtime'
import type { WindowActivity, WindowActivityState } from '../utils/windowActivity'
import {
  createEnvironmentChatSource,
  environmentChatSourceFor,
  environmentResting,
  environmentTargetsToFollow,
  followEnvironmentChats,
  keepEnvironmentAwake,
  followedEnvironmentChats,
  followedEnvironmentTargets,
  movesSessionList,
  type EnvironmentChatSource,
} from './environmentChats'
import { WINDOW_STUDIO_ROUTE, wakeEnvironmentStudio, type EnvironmentHold } from './environmentStudio'

const session = (workspaceId: string, sessionId = `s-${workspaceId}`): ConversationSessionSummary => ({
  sessionId,
  workspaceId,
  agentId: 'agent-1',
  providerId: 'fake',
  modelId: 'fake-model',
  status: 'ready',
  createdAt: 1,
  updatedAt: 1,
})

/** One environment's Studio as the window's client reaches it, and the hold that keeps it open. */
function fakeEnvironment(environmentId: string, listed: ConversationSessionSummary[]) {
  const states = new Set<(state: StudioClientState) => void>()
  const pushes = new Set<(payload: unknown) => void>()
  let lists = 0
  let browses = 0
  let released = 0
  const client = {
    state: 'open' as StudioClientState,
    welcome: { environment: { id: environmentId } },
    supports: () => true,
    grant: { scopes: ['workspaces:read'] },
    request: async (method: string) => {
      // Its rows are read too (`environmentChats.rows.test.ts`); these tests count its sessions.
      if (method === 'conversation.list') return { conversations: [] }
      assert.equal(method, 'session.list')
      lists += 1
      return { ok: true, sessions: [...listed] }
    },
    rpc: {
      'workspaces.list': async () => {
        browses += 1
        return { workspaces: [] }
      },
    },
    subscribe: (_topic: string, _params: unknown, listener: { onPayload(payload: unknown): void }) => {
      pushes.add(listener.onPayload)
      return () => pushes.delete(listener.onPayload)
    },
    closed: new Promise<void>(() => undefined),
  }
  const hold: EnvironmentHold = {
    client: Promise.resolve(client as unknown as StudioClient),
    onState(listener) {
      states.add(listener)
      return () => states.delete(listener)
    },
    release: () => {
      released += 1
    },
  }
  return {
    hold,
    listed,
    lists: () => lists,
    browses: () => browses,
    released: () => released,
    push: (event: unknown) => {
      for (const listener of [...pushes]) listener(event)
    },
    move: (state: StudioClientState) => {
      client.state = state
      for (const listener of [...states]) listener(state)
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

afterEach(() => followEnvironmentChats([]))

test("an environment's chats are listed by address, and read again when a session moves there", async () => {
  const machine = fakeEnvironment('env-box', [session('w-1')])
  const source = createEnvironmentChatSource(
    { route: 'ssh:box', name: 'build-box' },
    { hold: () => machine.hold, settleMs: 1 },
  )
  const heard: number[] = []
  source.subscribe(() => heard.push(source.snapshot().sessions.length))
  await settle()
  const first = source.snapshot()
  assert.equal(first.environmentId, 'env-box')
  assert.equal(first.stale, false)
  assert.deepEqual([...first.byAddress.keys()], ['env-box:w-1'])

  machine.listed.push(session('w-2'))
  machine.push({ type: 'session_started', sessionId: 's-w-2', workspaceId: 'w-2', agentId: 'agent-1' })
  await settle()
  assert.deepEqual([...source.snapshot().byAddress.keys()].sort(), ['env-box:w-1', 'env-box:w-2'])
  assert.ok(machine.lists() >= 2)
  source.close()
  assert.equal(machine.released(), 1)
})

test('while the machine is away its last list stays, said to be stale, and is read again once it is back', async () => {
  const machine = fakeEnvironment('env-box', [session('w-1')])
  const source = createEnvironmentChatSource(
    { route: 'ssh:box', name: 'build-box' },
    { hold: () => machine.hold, settleMs: 1 },
  )
  source.subscribe(() => undefined)
  await settle()
  const before = machine.lists()
  machine.move('reconnecting')
  assert.equal(source.snapshot().stale, true)
  assert.equal(source.snapshot().sessions.length, 1, 'the rows stay where they are')
  machine.move('open')
  await settle()
  assert.equal(source.snapshot().stale, false)
  assert.ok(machine.lists() > before, 'read again on the reconnect')
  source.close()
})

test('a connection that opens is read once, not once more for having opened', async () => {
  const machine = fakeEnvironment('env-box', [session('w-1')])
  // As a real connection does it: its state says open just before its client is handed over.
  let connected = () => undefined as void
  const client = new Promise<void>((resolve) => (connected = resolve)).then(() => machine.hold.client)
  const source = createEnvironmentChatSource(
    { route: 'ssh:box', name: 'build-box' },
    { hold: () => ({ ...machine.hold, client }), settleMs: 1 },
  )
  source.subscribe(() => undefined)
  await settle()
  machine.move('open')
  connected()
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(source.snapshot().sessions.length, 1)
  assert.deepEqual([machine.lists(), machine.browses()], [1, 1])
  machine.move('reconnecting')
  machine.move('open')
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.deepEqual([machine.lists(), machine.browses()], [2, 2], 'and once more when it is back')
  source.close()
})

test('a route no longer followed lets its connection go', async () => {
  const machine = fakeEnvironment('env-box', [session('w-ssh')])
  followEnvironmentChats([{ route: 'ssh:box', name: 'build-box' }], (target) =>
    createEnvironmentChatSource(target, { hold: () => machine.hold, settleMs: 1 }),
  )
  await settle()
  followEnvironmentChats([])
  assert.deepEqual(followedEnvironmentChats(), [])
  assert.equal(machine.released(), 1)
})

test("the window's own Studio says its id with its rows, where no environment list names it", async () => {
  const own = fakeEnvironment('env-own', [])
  const source = createEnvironmentChatSource(
    { route: WINDOW_STUDIO_ROUTE, name: 'build-box' },
    { hold: () => own.hold, settleMs: 1, cache: null, snapshots: null },
  )
  source.subscribe(() => undefined)
  await settle()
  assert.equal(own.lists(), 0, 'its sessions are the window list already')
  assert.equal(source.snapshot().environmentId, 'env-own')
  // No session read says that it answers, so its connection does: a chat of
  // this computer beside another machine's project must not read as away.
  assert.equal(source.snapshot().stale, false)
  own.move('reconnecting')
  assert.equal(source.snapshot().stale, true)
  own.move('open')
  assert.equal(source.snapshot().stale, false)
  source.close()
})

test('a step or a usage report there leaves the list alone, and a hidden window reads it once it is seen', async () => {
  const machine = fakeEnvironment('env-box', [session('w-1')])
  let state: WindowActivityState = { visible: true, focused: true }
  const watchers = new Set<(state: WindowActivityState) => void>()
  const activity: WindowActivity = {
    get: () => state,
    subscribe(listener) {
      watchers.add(listener)
      return () => watchers.delete(listener)
    },
    dispose: () => undefined,
  }
  const show = (visible: boolean) => {
    state = { visible, focused: visible }
    for (const listener of [...watchers]) listener(state)
  }
  const source = createEnvironmentChatSource(
    { route: 'ssh:box', name: 'build-box' },
    { hold: () => machine.hold, settleMs: 1, activity, cache: null, snapshots: null },
  )
  source.subscribe(() => undefined)
  await settle()
  const before = machine.lists()
  const event = (type: string) => ({ type, sessionId: 's-w-1', workspaceId: 'w-1', agentId: 'agent-1' })

  for (const type of ['tool_started', 'tool_output', 'usage_updated']) machine.push(event(type))
  await settle()
  assert.equal(machine.lists(), before, 'a step and a usage report move nothing the list shows')
  machine.push(event('turn_completed'))
  await settle()
  assert.equal(machine.lists(), before + 1, 'a turn ending does')

  show(false)
  machine.push(event('turn_started'))
  machine.push(event('approval_requested'))
  await settle()
  assert.equal(machine.lists(), before + 1, 'nothing is read while the window is hidden')
  show(true)
  await settle()
  assert.equal(machine.lists(), before + 2, 'what moved is read once when it is seen again')
  show(false)
  show(true)
  await settle()
  assert.equal(machine.lists(), before + 2, 'nothing more when nothing moved')
  source.close()
})

test('only a step or a usage report is left out of what reads the list again', () => {
  for (const type of ['tool_started', 'tool_output', 'usage_updated'] as const)
    assert.equal(movesSessionList({ type }), false, type)
  for (const type of [
    'session_started',
    'session_updated',
    'session_closed',
    'user_message',
    'turn_started',
    'approval_requested',
    'approval_resolved',
    'turn_completed',
    'turn_failed',
    'subagent_status',
  ] as const)
    assert.equal(movesSessionList({ type }), true, type)
})

test('a source closed is not read again', async () => {
  const machine = fakeEnvironment('env-box', [])
  const source: EnvironmentChatSource = createEnvironmentChatSource(
    { route: 'ssh:box', name: 'build-box' },
    { hold: () => machine.hold, settleMs: 1 },
  )
  source.subscribe(() => undefined)
  await settle()
  source.close()
  const lists = machine.lists()
  source.refresh()
  await settle()
  assert.equal(machine.lists(), lists)
})

test('a client that cannot be held is a refusal its caller hears, never an exception thrown at it', async () => {
  // No window to hold it in (a node process, as the cross-client gate runs).
  const source = createEnvironmentChatSource(
    { route: 'ssh:box', name: 'build-box' },
    {
      hold: () => {
        throw new TypeError("Cannot read properties of undefined (reading 'api')")
      },
      settleMs: 1,
    },
  )
  let asked: Promise<unknown> | null = null
  assert.doesNotThrow(() => {
    asked = source.client()
  })
  await assert.rejects(asked!, /reading 'api'/u)
})

test('every environment the list holds is followed by its best route, the window’s own Studio first', () => {
  const up = { state: 'up', detail: null, lastReachedAt: null } as const
  const stopped = { state: 'unknown', detail: null, lastReachedAt: null } as const
  const targets = environmentTargetsToFollow([
    { displayName: 'This Mac', routes: [{ kind: 'local' }], connection: up },
    { displayName: 'build-box', routes: [{ kind: 'ssh', machine: 'build-box' }], connection: stopped },
    { displayName: 'Ubuntu', routes: [{ kind: 'wsl', distro: 'Ubuntu' }], connection: up },
    { displayName: 'Debian', routes: [{ kind: 'wsl', distro: 'Debian' }], connection: stopped },
    {
      displayName: 'mac-mini',
      routes: [
        { kind: 'tailnet', connection: 'conn-mini' },
        { kind: 'ssh', machine: 'mac-mini' },
      ],
      connection: up,
    },
  ])
  // A WSL distribution that is not running rests: its rows are its last-known
  // list, and nothing is asked of it, which would start it. An SSH machine is
  // followed whatever its state says.
  assert.deepEqual(targets, [
    { route: 'local', name: 'This Mac' },
    { route: 'ssh:build-box', name: 'build-box' },
    { route: 'wsl:Ubuntu', name: 'Ubuntu' },
    { route: 'wsl:Debian', name: 'Debian', resting: true },
    { route: 'tailnet:conn-mini', name: 'mac-mini' },
  ])
})

test('the window’s own Studio is followed before the list names it', () => {
  assert.deepEqual(environmentTargetsToFollow([]), [{ route: 'local', name: 'This computer' }])
})

test('a resting environment is drawn and not asked until it runs or a chat on it is opened', () => {
  const made: Array<{ route: string; followed: boolean; closed: boolean }> = []
  const make = (target: { route: string }) => {
    const entry = { route: target.route, followed: false, closed: false }
    made.push(entry)
    return {
      route: target.route,
      snapshot: () => ({}) as never,
      subscribe: () => {
        entry.followed = true
        return () => undefined
      },
      watch: () => () => undefined,
      close: () => {
        entry.closed = true
      },
      loadCached: () => undefined,
    } as unknown as EnvironmentChatSource
  }
  const debian = { route: 'wsl:Debian', name: 'Debian' }
  followEnvironmentChats([{ ...debian, resting: true }], make)
  assert.deepEqual(made, [{ route: 'wsl:Debian', followed: false, closed: false }])
  assert.equal(environmentResting('wsl:Debian'), true)
  // It runs: the same source starts reading it.
  followEnvironmentChats([debian], make)
  assert.deepEqual(made, [{ route: 'wsl:Debian', followed: true, closed: false }])
  assert.equal(environmentResting('wsl:Debian'), false)
  // It stops: its connection goes, and its last-known rows are drawn again.
  followEnvironmentChats([{ ...debian, resting: true }], make)
  assert.equal(made[0]!.closed, true)
  assert.deepEqual(made[1], { route: 'wsl:Debian', followed: false, closed: false })
  // A chat on it is opened: it is followed, and stays followed while a chat view reads through it.
  environmentChatSourceFor(debian)
  assert.equal(made[1]!.followed, true)
  followEnvironmentChats([{ ...debian, resting: true }], make)
  assert.equal(made[1]!.closed, false)
  assert.equal(environmentResting('wsl:Debian'), false)
  followEnvironmentChats([], make)
  assert.equal(made[1]!.closed, true)
})

test("a paired desktop's chat container rests unless its chat is the one shown, and lets its socket go once it is not", async () => {
  const CHAT = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d'
  const route = `relay:conn-mini.${CHAT}`
  const up = { state: 'up', detail: null, lastReachedAt: null } as const
  const entries = [
    {
      displayName: 'Container on mac-mini',
      routes: [{ kind: 'relay', via: 'conn-mini', environment: CHAT }] as never,
      connection: up,
    },
  ]
  assert.deepEqual(environmentTargetsToFollow(entries).at(-1), {
    route,
    name: 'Container on mac-mini',
    resting: true,
  })
  assert.deepEqual(environmentTargetsToFollow(entries, route).at(-1), { route, name: 'Container on mac-mini' })

  const box = fakeEnvironment(CHAT, [session('w-1')])
  const made: EnvironmentChatSource[] = []
  const make = (target: { route: string; name: string }) => {
    const source = createEnvironmentChatSource(target, {
      hold: () => box.hold,
      settleMs: 1,
      cache: null,
      snapshots: null,
    })
    made.push(source)
    return source
  }
  const container = { route, name: 'Container on mac-mini' }
  followEnvironmentChats([{ ...container, resting: true }], make)
  // Its chat is opened, and shown: the chat view reads and sends through this source.
  const held = environmentChatSourceFor(container)
  followEnvironmentChats([container], make)
  await settle()
  assert.equal(held.snapshot().sessions.length, 1)
  // Another chat is shown: its socket goes, but it stays the source that the chat view holds.
  followEnvironmentChats([{ ...container, resting: true }], make)
  assert.equal(box.released(), 1)
  assert.equal(environmentResting(route), true)
  assert.equal(held.snapshot().sessions.length, 1, 'its chat keeps its rows while it rests')
  // Its chat is shown again: the chat view's send goes through the same source, on a connection taken again.
  followEnvironmentChats([container], make)
  assert.equal(environmentResting(route), false)
  const client = await held.client()
  assert.equal(client.welcome?.environment?.id, CHAT)
  assert.equal(made.length, 1)
  // It is a thread drawn beside another chat: it stays awake for as long as that lasts, whoever else asks.
  const letGo = [keepEnvironmentAwake(route), keepEnvironmentAwake(route)]
  followEnvironmentChats([{ ...container, resting: true }], make)
  assert.equal(environmentResting(route), false)
  letGo[0]!()
  assert.equal(environmentResting(route), false)
  letGo[1]!()
  assert.equal(environmentResting(route), true)
  // One that rests is woken by it.
  const again = keepEnvironmentAwake(route)
  assert.equal(environmentResting(route), false)
  again()
  followEnvironmentChats([], make)
})

test('an environment that was first followed by its route takes the name that the list gives it', async () => {
  const machine = fakeEnvironment('env-box', [session('w-ssh')])
  const make = (target: { route: string; name: string }) =>
    createEnvironmentChatSource(target, { hold: () => machine.hold, settleMs: 1 })
  // A restored chat view knows only the route.
  followEnvironmentChats([{ route: 'ssh:box', name: 'ssh:box' }], make)
  followEnvironmentChats([{ route: 'ssh:box', name: 'build-box' }], make)
  await settle()
  assert.deepEqual(followedEnvironmentTargets(), [{ route: 'ssh:box', name: 'build-box' }])
})

test('a machine that was never reached is tried again when the person asks, and not when they ask for another', async () => {
  const machine = fakeEnvironment('env-box', [session('w-1')])
  let away = true
  let dials = 0
  const source = createEnvironmentChatSource(
    { route: 'ssh:box', name: 'build-box' },
    {
      hold: () => {
        dials += 1
        return away ? { ...machine.hold, client: Promise.reject(new Error('Away.')) } : machine.hold
      },
      settleMs: 1,
    },
  )
  source.subscribe(() => undefined)
  await settle()
  const before = dials
  away = false
  wakeEnvironmentStudio('ssh:other', {} as never)
  await settle()
  assert.equal(dials, before)
  wakeEnvironmentStudio('ssh:box', {} as never)
  await settle()
  assert.equal(dials, before + 1)
  assert.equal(source.snapshot().sessions.length, 1)
  source.close()
})
