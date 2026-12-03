import assert from 'node:assert/strict'

import { IDBFactory } from 'fake-indexeddb'
import { afterEach, test, vi } from 'vitest'

import { StudioError } from '../../../../packages/client-runtime/src/public'
import type { ConversationEvent, ConversationEventType } from '../../../shared/conversation-runtime'
import type { WindowActivity } from '../utils/windowActivity'
import {
  createEnvironmentChatSource,
  followEnvironmentChats,
  knowEnvironments,
  resetEnvironmentDirectoryForTests,
} from './environmentChats'
import {
  CHAT_SNAPSHOT_STORE,
  CHAT_SNAPSHOT_VERSION,
  CHAT_SNAPSHOTS_DB,
  conversationSettled,
  encodeChatSnapshot,
  indexedDbEnvironmentChatSnapshots,
  SNAPSHOT_MAX_BYTES,
  SNAPSHOT_TURNS,
  SNAPSHOTS_MAX_AGE_MS,
  SNAPSHOTS_MAX_BYTES,
  SNAPSHOTS_MAX_ROWS,
} from './environmentChatSnapshots'
import { indexedDbEnvironmentChatsCache } from './environmentChatsCache'
import { fakePairedStudios } from './environmentStudio.double'
import { holdEnvironmentStudio, pairedTarget } from './environmentStudio'

// Each chat on another machine as the window last saw it: kept bounded, read
// back only whole and current, dropped with its machine or once its machine
// stops listing it, and never thrown on.

const ENV = 'env-c1'
const OTHER = 'env-c2'

let seq = 0
function event(type: ConversationEventType, payload: Record<string, unknown> = {}): ConversationEvent {
  seq++
  return {
    id: `event-${seq}`,
    seq,
    sessionId: 'session',
    workspaceId: 'rw1',
    agentId: 'ada',
    providerId: 'claude-agent',
    modelId: 'opus',
    type,
    createdAt: seq,
    payload,
  }
}

/** One whole turn: the message, the reply, its end. */
function turn(id: string, reply = `Reply to ${id}.`): ConversationEvent[] {
  return [
    event('user_message', { turnId: id, text: `Message ${id}` }),
    event('turn_started', { turnId: id }),
    event('content_delta', { turnId: id, text: reply }),
    event('turn_completed', { turnId: id }),
  ]
}

/** A store on its own database, on a clock the test moves. */
function store(start = 1_000_000) {
  const factory = new IDBFactory()
  const clock = { now: start }
  const snapshots = indexedDbEnvironmentChatSnapshots(factory, { now: () => clock.now })
  const database = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      // Opened after the store's own open has made it.
      void snapshots.load({ environmentId: ENV, chatId: 'none' }, 'ada').then(() => {
        const request = factory.open(CHAT_SNAPSHOTS_DB)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    })
  const raw = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void) => {
    const db = await database()
    return new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(CHAT_SNAPSHOT_STORE, mode)
      const request = work(transaction.objectStore(CHAT_SNAPSHOT_STORE))
      transaction.oncomplete = () => resolve(request ? request.result : undefined)
      transaction.onabort = () => reject(transaction.error)
    })
  }
  /** The snapshots' keys as stored. */
  const keys = async () => ((await raw<IDBValidKey[]>('readonly', (each) => each.getAllKeys())) ?? []) as string[]
  return { factory, snapshots, clock, raw, keys }
}

const chat = (chatId: string, agentId = 'ada', environmentId = ENV) => ({ environmentId, chatId, agentId })

afterEach(() => {
  followEnvironmentChats([])
  resetEnvironmentDirectoryForTests()
})

test('a chat saved is read back whole: its events, when it was saved, and what it was called', async () => {
  const { snapshots, clock } = store()
  const events = [...turn('a'), ...turn('b')]
  await snapshots.save({ ...chat('rw1'), title: 'Fix the upload test', events })
  clock.now += 5
  const kept = await snapshots.load({ environmentId: ENV, chatId: 'rw1' }, 'ada')
  assert.deepEqual(kept, { ...chat('rw1'), savedAt: 1_000_000, title: 'Fix the upload test', events })
  assert.equal(await snapshots.load({ environmentId: ENV, chatId: 'rw1' }, 'bob'), null, 'another agent has none')
  assert.equal(await snapshots.load({ environmentId: OTHER, chatId: 'rw1' }, 'ada'), null, 'nor another machine')
})

test('a chat keeps its last turns, fewer when they weigh too much, and none when its newest turn alone does', async () => {
  const many = Array.from({ length: SNAPSHOT_TURNS + 3 }, (_, index) => turn(`t${index}`)).flat()
  const encoded = encodeChatSnapshot({ ...chat('rw1'), savedAt: 1, events: many })!
  const kept = JSON.parse(encoded.payload) as { version: number; events: ConversationEvent[] }
  assert.equal(kept.version, CHAT_SNAPSHOT_VERSION)
  assert.equal(kept.events.filter((each) => each.type === 'user_message').length, SNAPSHOT_TURNS)
  assert.deepEqual(kept.events, many.slice(-SNAPSHOT_TURNS * 4), 'the newest ones, whole')
  assert.equal(encoded.bytes, new TextEncoder().encode(encoded.payload).length, 'weighed as stored')
  // Only the turns that may be kept are encoded: the older ones are never read.
  const unread = turn('paged-in')
  Object.defineProperty(unread[2]!, 'payload', {
    get: () => assert.fail('an event older than the kept turns was encoded'),
    enumerable: true,
  })
  assert.ok(encodeChatSnapshot({ ...chat('rw1'), savedAt: 1, events: [...unread, ...many] }))

  // Two turns, the older one long: only the newer fits.
  const long = [...turn('old', 'x'.repeat(4_000)), ...turn('new')]
  const trimmed = JSON.parse(
    encodeChatSnapshot({ ...chat('rw1'), savedAt: 1, events: long }, { maxBytes: 2_000 })!.payload,
  )
  assert.deepEqual(trimmed.events, long.slice(4))
  assert.equal(
    encodeChatSnapshot({ ...chat('rw1'), savedAt: 1, events: turn('huge', 'x'.repeat(4_000)) }, { maxBytes: 2_000 }),
    null,
  )

  // A save too large to keep drops the copy it would have replaced.
  const { snapshots } = store()
  await snapshots.save({ ...chat('rw1'), events: turn('small') })
  assert.ok(await snapshots.load({ environmentId: ENV, chatId: 'rw1' }, 'ada'))
  await snapshots.save({ ...chat('rw1'), events: turn('huge', 'x'.repeat(SNAPSHOT_MAX_BYTES)) })
  assert.equal(await snapshots.load({ environmentId: ENV, chatId: 'rw1' }, 'ada'), null)
})

test('at most so many chats are kept across every machine, the oldest going first', async () => {
  const { snapshots, clock, keys } = store()
  for (let index = 0; index < SNAPSHOTS_MAX_ROWS + 40; index++) {
    clock.now += 1
    await snapshots.save({ ...chat(`rw${index}`, 'ada', index % 2 ? ENV : OTHER), events: turn('a') })
  }
  const left = await keys()
  assert.ok(left.length <= SNAPSHOTS_MAX_ROWS, `${left.length} kept`)
  assert.ok(left.includes(`${OTHER}:rw${SNAPSHOTS_MAX_ROWS + 38}/ada`), 'the newest stay')
  assert.ok(!left.includes(`${OTHER}:rw0/ada`), 'the oldest went')
})

test('what every chat weighs together is held under its cap', async () => {
  const { snapshots, clock, raw } = store()
  const heavy = turn('a', 'x'.repeat(900 * 1024))
  const count = Math.ceil(SNAPSHOTS_MAX_BYTES / (900 * 1024)) + 8
  for (let index = 0; index < count; index++) {
    clock.now += 1
    await snapshots.save({ ...chat(`rw${index}`), events: heavy })
  }
  const entries = ((await raw<unknown[]>('readonly', (each) => each.getAll())) ?? []) as { bytes?: number }[]
  const total = entries.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0)
  assert.ok(total <= SNAPSHOTS_MAX_BYTES, `${total} bytes kept`)
  assert.ok(await snapshots.load({ environmentId: ENV, chatId: `rw${count - 1}` }, 'ada'), 'the newest stays')
})

test('a chat saved too long ago is neither drawn nor kept', async () => {
  const { snapshots, clock, keys } = store()
  await snapshots.save({ ...chat('old'), events: turn('a') })
  await snapshots.save({ ...chat('older'), events: turn('a') })
  clock.now += SNAPSHOTS_MAX_AGE_MS + 1
  assert.equal(await snapshots.load({ environmentId: ENV, chatId: 'old' }, 'ada'), null, 'not drawn')
  // The next walk of the caps drops what has aged out, unread or not.
  for (let index = 0; index < 40; index++) await snapshots.save({ ...chat(`new${index}`), events: turn('a') })
  const left = await keys()
  assert.ok(!left.includes(`${ENV}:older/ada`))
  assert.ok(left.includes(`${ENV}:new39/ada`))
})

test('a torn, foreign or oversized entry is read as none and dropped, never thrown', async () => {
  const { snapshots, raw, keys, clock } = store()
  const payload = (overrides: Record<string, unknown>) =>
    JSON.stringify({
      version: CHAT_SNAPSHOT_VERSION,
      ...chat('x'),
      savedAt: clock.now,
      events: turn('a'),
      ...overrides,
    })
  const entry = (chatId: string, fields: Record<string, unknown>) => ({
    ...chat(chatId),
    savedAt: clock.now,
    bytes: 100,
    payload: payload({ chatId }),
    ...fields,
  })
  const stored: Record<string, unknown> = {
    torn: entry('torn', { payload: '{"version":1,"events":[{"id"' }),
    version: entry('version', { payload: payload({ chatId: 'version', version: CHAT_SNAPSHOT_VERSION + 1 }) }),
    elsewhere: entry('elsewhere', { payload: payload({ chatId: 'elsewhere', environmentId: OTHER }) }),
    // Weighed itself, whatever the wrapper says it weighs.
    oversized: entry('oversized', {
      bytes: 100,
      payload: payload({ chatId: 'oversized', events: turn('a', 'x'.repeat(SNAPSHOT_MAX_BYTES)) }),
    }),
    unsequenced: entry('unsequenced', {
      payload: payload({ chatId: 'unsequenced', events: [{ id: 'e', type: 'x' }] }),
    }),
    // An event of an older shape: no session, its sequence as text.
    oldShape: entry('oldShape', {
      payload: payload({
        chatId: 'oldShape',
        events: [{ id: 'e1', seq: '1', workspaceId: 'rw1', agentId: 'ada', type: 'user_message', createdAt: 1 }],
      }),
    }),
    // A payload saved long ago, in a wrapper that says it is new.
    expired: entry('expired', {
      payload: payload({ chatId: 'expired', savedAt: clock.now - SNAPSHOTS_MAX_AGE_MS - 1 }),
    }),
    // An event at a time no `Date` holds, or a step that says it ended at one.
    eventTime: entry('eventTime', {
      payload: payload({ chatId: 'eventTime', events: [{ ...turn('a')[0], createdAt: 1e100 }] }),
    }),
    stepTime: entry('stepTime', {
      payload: payload({
        chatId: 'stepTime',
        events: [{ ...turn('a')[2], type: 'tool_completed', payload: { toolUseId: 't', result: { endedAt: 1e100 } } }],
      }),
    }),
    // A time no clock or formatter can take.
    farFuture: entry('farFuture', { savedAt: 1e100, payload: payload({ chatId: 'farFuture', savedAt: 1e100 }) }),
    notANumber: entry('notANumber', { savedAt: Number.NaN }),
    notAnEntry: 'a string',
  }
  await raw('readwrite', (each) => {
    for (const [chatId, value] of Object.entries(stored)) each.put(value, `${ENV}:${chatId}/ada`)
  })
  for (const chatId of Object.keys(stored))
    assert.equal(await snapshots.load({ environmentId: ENV, chatId }, 'ada'), null, chatId)
  assert.deepEqual(await keys(), [], 'each is dropped')
  // And a key that names no chat is never asked for.
  assert.equal(await snapshots.load({ environmentId: 'not an id', chatId: 'rw1' }, 'ada'), null)
})

test('forgetting a machine drops its chats, and a save for it is refused until a list asked after answers', async () => {
  const { snapshots, keys, clock } = store()
  await snapshots.save({ ...chat('rw1'), events: turn('a') })
  await snapshots.save({ ...chat('rw1', 'ada', OTHER), events: turn('a') })
  // Settings forgot or unpaired it.
  await snapshots.forget(ENV)
  assert.deepEqual(await keys(), [`${OTHER}:rw1/ada`])
  // A pane of its chat closing after that does not bring it back.
  await snapshots.save({ ...chat('rw1'), events: turn('b') })
  assert.deepEqual(await keys(), [`${OTHER}:rw1/ada`])
  // A list asked before the removal answering late does not let it back in.
  await snapshots.admit(ENV, clock.now - 1)
  await snapshots.save({ ...chat('rw1'), events: turn('c') })
  assert.deepEqual(await keys(), [`${OTHER}:rw1/ada`])
  // One asked after it does: the machine is back.
  await snapshots.admit(ENV, clock.now + 1)
  await snapshots.save({ ...chat('rw1'), events: turn('d'), since: clock.now + 2 })
  assert.deepEqual(await keys(), [`${ENV}:rw1/ada`, `${OTHER}:rw1/ada`])
})

test('a removal heard late is marked at the time it happened, though a snapshot of the machine was still kept', async () => {
  const { snapshots, keys, clock } = store()
  await snapshots.save({ ...chat('rw1'), events: turn('a') })
  // Removed a minute ago; this window clears it only now.
  const removedAt = clock.now - 60_000
  await snapshots.forget(ENV, removedAt)
  assert.deepEqual(await keys(), [])
  // A list asked after the removal, though before this window heard of it, lets the machine back in.
  await snapshots.admit(ENV, removedAt + 1)
  await snapshots.save({ ...chat('rw1'), events: turn('b'), since: removedAt + 2 })
  assert.deepEqual(await keys(), [`${ENV}:rw1/ada`])
})

test('the environment list never drops a snapshot, however it changes', async () => {
  const { snapshots, keys } = store()
  await snapshots.save({ ...chat('rw1'), events: turn('a') })
  // A start before the machine has answered, then a distribution turned off and on.
  knowEnvironments([{ environmentId: OTHER, routes: ['ssh:build-box'] }])
  knowEnvironments([])
  knowEnvironments([{ environmentId: ENV, routes: ['wsl:Ubuntu'] }])
  assert.deepEqual(await keys(), [`${ENV}:rw1/ada`])
  await snapshots.save({ ...chat('rw1'), events: turn('b') })
  assert.deepEqual(await keys(), [`${ENV}:rw1/ada`])
})

test('a chat its machine no longer lists loses its snapshot when the live list arrives', async () => {
  const { snapshots, keys } = store()
  for (const chatId of ['rw1', 'rw2', 'rw3']) await snapshots.save({ ...chat(chatId), events: turn('a') })
  // Its sub-agent's own chat goes with it, by the chat's address.
  await snapshots.save({ ...chat('rw2', 'helper'), events: turn('a') })
  await snapshots.save({ ...chat('rw2', 'ada', OTHER), events: turn('a') })
  const api = {}
  fakePairedStudios(api, {
    // It still holds rw3's workspace: a list that left its chats out (they
    // could not be read there) does not cost it its snapshot.
    'workspaces.list': () => ({ workspaces: [{ id: 'rw3', name: 'rw3' }] }),
    'conversation.list': () => ({
      conversations: [
        {
          workspaceId: 'rw1',
          agentId: 'ada',
          title: 'Ada',
          phase: 'idle',
          updatedAt: 2_000,
          createdAt: 1_000,
          providerId: 'claude-agent',
          modelId: 'opus',
          turnCount: 1,
          lastSeq: 4,
        },
      ],
    }),
    'session.list': () => ({ ok: true, sessions: [] }),
  })
  const still: WindowActivity = {
    get: () => ({ visible: true, focused: true }),
    subscribe: () => () => undefined,
    dispose: () => undefined,
  }
  const source = createEnvironmentChatSource(pairedTarget({ id: 'c1', machineName: 'mac-mini' }), {
    hold: (given) => holdEnvironmentStudio(given, { api: api as never }),
    activity: still,
    cache: null,
    snapshots,
  })
  source.subscribe(() => undefined)
  try {
    await vi.waitFor(async () =>
      assert.deepEqual((await keys()).sort(), [`${ENV}:rw1/ada`, `${ENV}:rw3/ada`, `${OTHER}:rw2/ada`]),
    )
  } finally {
    source.close()
  }
})

test('a machine back after a removal keeps snapshots again, though it cannot say what it holds whole', async () => {
  const { snapshots, keys } = store()
  await snapshots.forget(ENV)
  const api = {}
  fakePairedStudios(api, {
    // Its projects could not be read: the browse has a gap, so no chat is dropped.
    'workspaces.list': () => {
      throw new StudioError('unavailable', 'The projects could not be read.')
    },
    'conversation.list': () => ({ conversations: [] }),
    'session.list': () => ({ ok: true, sessions: [] }),
  })
  const still: WindowActivity = {
    get: () => ({ visible: true, focused: true }),
    subscribe: () => () => undefined,
    dispose: () => undefined,
  }
  const source = createEnvironmentChatSource(pairedTarget({ id: 'c1', machineName: 'mac-mini' }), {
    hold: (given) => holdEnvironmentStudio(given, { api: api as never }),
    activity: still,
    cache: null,
    snapshots,
  })
  const since = Date.now()
  source.subscribe(() => undefined)
  try {
    // Its list of chats answered, asked after the removal: a pane opened since is kept.
    await vi.waitFor(async () => {
      await snapshots.save({ ...chat('rw1'), events: turn('a'), since: since + 1 })
      assert.deepEqual(await keys(), [`${ENV}:rw1/ada`])
    })
    assert.ok(source.snapshot().rows.browse?.gaps.some((gap) => gap.part === 'workspaces'))
  } finally {
    source.close()
  }
})

test('a machine answering over a route the window no longer lists does not let itself back in', async () => {
  const { snapshots, keys } = store()
  await snapshots.forget(ENV)
  const api = {}
  fakePairedStudios(api, {
    'workspaces.list': () => ({ workspaces: [] }),
    'conversation.list': () => ({ conversations: [] }),
    'session.list': () => ({ ok: true, sessions: [] }),
  })
  const still: WindowActivity = {
    get: () => ({ visible: true, focused: true }),
    subscribe: () => () => undefined,
    dispose: () => undefined,
  }
  const target = pairedTarget({ id: 'c1', machineName: 'mac-mini' })
  // Unpaired: the window's list has been read again without its route.
  knowEnvironments([{ environmentId: OTHER, routes: ['ssh:build-box'] }])
  const source = createEnvironmentChatSource(target, {
    hold: (given) => holdEnvironmentStudio(given, { api: api as never }),
    activity: still,
    cache: null,
    snapshots,
  })
  const since = Date.now()
  source.subscribe(() => undefined)
  try {
    // A socket still open answers its chat list once more.
    await vi.waitFor(() => assert.ok(source.snapshot().rows.listedAt))
    await snapshots.save({ ...chat('rw1'), events: turn('a'), since: since + 1 })
    assert.deepEqual(await keys(), [], 'still refused')
  } finally {
    source.close()
  }
})

test('only a conversation at rest is kept: never one whose turn is still running', () => {
  assert.equal(conversationSettled([]), true)
  assert.equal(conversationSettled(turn('a')), true)
  const running = [...turn('a'), event('user_message', { turnId: 'b' }), event('turn_started', { turnId: 'b' })]
  assert.equal(conversationSettled(running), false)
  assert.equal(conversationSettled([...running, event('approval_requested', { turnId: 'b' })]), false)
  assert.equal(conversationSettled([...running, event('turn_failed', { turnId: 'b' })]), true)
  assert.equal(conversationSettled([...turn('a'), event('usage_updated')]), true)
})

test('the last-known lists keep their own database as it was, so a build without snapshots still reads them', async () => {
  const { factory, snapshots } = store()
  const lists = indexedDbEnvironmentChatsCache(factory)
  await lists.save(ENV, { browse: null, listedAt: 5 })
  await snapshots.save({ ...chat('rw1'), events: turn('a') })
  // What a build without snapshots opens: the lists' database at its first version.
  const version = await new Promise<number>((resolve, reject) => {
    const request = factory.open('sprintengine-environment-chats', 1)
    request.onsuccess = () => {
      resolve(request.result.version)
      request.result.close()
    }
    request.onerror = () => reject(request.error)
  })
  assert.equal(version, 1)
  assert.deepEqual(await indexedDbEnvironmentChatsCache(factory).load(ENV), { browse: null, listedAt: 5 })
})

test('a machine forgotten in one window is not brought back by a save from another', async () => {
  const { factory, snapshots, keys, clock } = store()
  const other = indexedDbEnvironmentChatSnapshots(factory, { now: () => clock.now })
  await snapshots.save({ ...chat('rw1'), events: turn('a') })
  await snapshots.forget(ENV)
  // A pane of its chat closes in the other window.
  await other.save({ ...chat('rw1'), events: turn('b') })
  await other.save({ ...chat('rw2'), events: turn('b') })
  assert.deepEqual(await keys(), [])
  // A list asked after the removal, in the other window, lets it back in.
  await other.admit(ENV, clock.now + 1)
  await other.save({ ...chat('rw1'), events: turn('c'), since: clock.now + 2 })
  assert.deepEqual(await keys(), [`${ENV}:rw1/ada`])
})

test('a machine is marked forgotten even with nothing kept of it', async () => {
  const { factory, snapshots, keys } = store()
  await snapshots.forget(ENV)
  await indexedDbEnvironmentChatSnapshots(factory).save({ ...chat('rw1'), events: turn('a') })
  assert.deepEqual(await keys(), [])
})

test('a chat its machine stopped listing is not brought back by a later save, until it is listed again', async () => {
  const { snapshots, keys } = store()
  await snapshots.save({ ...chat('rw1'), events: turn('a') })
  await snapshots.save({ ...chat('rw2'), events: turn('a') })
  await snapshots.keepChats(ENV, new Set())
  assert.deepEqual(await keys(), [])
  await snapshots.save({ ...chat('rw1'), events: turn('b') })
  assert.deepEqual(await keys(), [], 'a pane closing late does not bring it back')
  // A chat never kept is not marked: one made since the list was read is saved.
  await snapshots.save({ ...chat('rw3'), events: turn('a') })
  assert.deepEqual(await keys(), [`${ENV}:rw3/ada`])
  await snapshots.keepChats(ENV, new Set(['rw1', 'rw3']))
  await snapshots.save({ ...chat('rw1'), events: turn('c') })
  assert.deepEqual((await keys()).sort(), [`${ENV}:rw1/ada`, `${ENV}:rw3/ada`])
})

test('a chat its machine stopped listing before anything was kept of it is not brought in by its first save', async () => {
  const { snapshots, keys } = store()
  await snapshots.keepChats(ENV, new Set(['rw5']))
  // Deleted there: the next list does not name it, and nothing is kept of it yet.
  await snapshots.keepChats(ENV, new Set())
  // Its first save, scheduled before the list came, lands now.
  await snapshots.save({ ...chat('rw5'), events: turn('a') })
  assert.deepEqual(await keys(), [])
  // A chat no list has named yet (one made since) is still saved.
  await snapshots.save({ ...chat('rw6'), events: turn('a') })
  assert.deepEqual(await keys(), [`${ENV}:rw6/ada`])
  // Listed again, it is kept again.
  await snapshots.keepChats(ENV, new Set(['rw5', 'rw6']))
  await snapshots.save({ ...chat('rw5'), events: turn('a') })
  assert.deepEqual((await keys()).sort(), [`${ENV}:rw5/ada`, `${ENV}:rw6/ada`])
})
