import assert from 'node:assert/strict'

import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, test, vi } from 'vitest'

import type { EnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { ConversationEvent } from '../../../shared/conversation-runtime'
import type { ConversationImageAttachment } from '../../../shared/conversation-runtime'
import { chatMemoryKey } from '../components/panels/agentChat/chatMemoryKeys'
import { FORGOTTEN_ENVIRONMENTS_KEY } from './forgottenEnvironments'

// What this computer keeps of a machine's chats goes only when the machine is
// removed, whoever asked for it, from every store, in every window, and is not
// written back; a machine only missing from the environment list keeps all of it.
// The removal reaches each window as its owner recorded it (`chat_view.forget`,
// naming the Studio the route reached), and the window runs `forgetRemovedMachine`.

const OWN = 'env-own-000000000000000001'
const BOX = 'env-build-box-0000000001'
const DESK = 'env-desk-b-00000000000001'
const UBUNTU = 'env-ubuntu-0000000000001'
const boxRoute: EnvironmentRoute = { kind: 'ssh', machine: 'build-box' }
const deskRoute: EnvironmentRoute = { kind: 'tailnet', connection: 'tnc_desk_b' }
const ubuntuRoute: EnvironmentRoute = { kind: 'wsl', distro: 'Ubuntu' }

const state = vi.hoisted(() => ({
  chatViews: [] as { route: string | null; environmentId: string | null }[],
  environments: [] as { environmentId: string | null; routes: EnvironmentRoute[] }[],
}))
vi.mock('../store/workspaceStore', () => ({
  useWorkspaceStore: { getState: () => ({ chatViews: state.chatViews }), subscribe: () => () => {} },
  workspaceRegistryReady: new Promise(() => {}),
}))
vi.mock('../hooks/useEnvironments', () => ({
  currentEnvironments: () => state.environments,
  watchEnvironments: () => () => {},
}))

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

type Shared = { storage: ReturnType<typeof memoryStorage>; databases: IDBFactory }

// A window of this app: its own modules over the storage and databases every window shares.
async function openWindow(shared: Shared) {
  vi.resetModules()
  const page = Object.assign(new EventTarget(), { localStorage: shared.storage })
  vi.stubGlobal('window', page)
  vi.stubGlobal('indexedDB', shared.databases)
  const [chats, owned, drafts, views, forks, snapshots, lists] = await Promise.all([
    import('./environmentChats'),
    import('./environmentOwnedData'),
    import('../components/panels/agentChat/draftStore'),
    import('../components/panels/agentChat/conversationViewState'),
    import('../components/panels/agentChat/forkedAttachments'),
    import('./environmentChatSnapshots'),
    import('./environmentChatsCache'),
  ])
  owned.followForgottenEnvironments()
  return {
    page,
    /**
     * A machine's removal reaches this window: as the Studio recorded it,
     * naming the Studios whose last route went, as the shell decided.
     */
    hearMachineRemoved: (_route: EnvironmentRoute, environmentIds: string[], createdAt = Date.now()) =>
      owned.forgetRemovedMachine({ environmentIds, createdAt }),
    /** A snapshot of the registry reaches this window as it starts or reconnects: the removals it keeps. */
    startWith: (
      removedEnvironments: { environmentId: string; removedAt: number }[],
      stores?: Parameters<typeof owned.reconcileRemovedEnvironments>[1],
    ) => owned.reconcileRemovedEnvironments(removedEnvironments, stores),
    knowEnvironments: chats.knowEnvironments,
    drafts: drafts.composerDraftStore(),
    views,
    forks,
    snapshots: snapshots.windowEnvironmentChatSnapshots()!,
    lists: lists.windowEnvironmentChatsCache()!,
    /** Another window recorded a removal: the page hears it as a storage event. */
    hearRemoval: () => page.dispatchEvent(Object.assign(new Event('storage'), { key: FORGOTTEN_ENVIRONMENTS_KEY })),
  }
}
type Window = Awaited<ReturnType<typeof openWindow>>

const chat = (environmentId: string) => `${environmentId}:c1`
const words = (text: string) => ({ text, skillIds: [], mentions: [] })
const send = (text: string) => ({
  ...words(text),
  files: [],
  attachments: [],
  picturesNotKept: 0,
  commandId: `command-${text}`,
  localTurnId: `turn-${text}`,
  fromDraft: true,
  at: 1,
})
const picture = { mediaType: 'image/png', dataBase64: 'AAAA' } as ConversationImageAttachment
let seq = 0
const event = (type: string, payload: Record<string, unknown>): ConversationEvent => {
  seq++
  return {
    id: `event-${seq}`,
    seq,
    sessionId: 'session',
    workspaceId: 'c1',
    agentId: 'agent',
    providerId: 'claude-agent',
    modelId: 'opus',
    type,
    createdAt: seq,
    payload,
  } as ConversationEvent
}
const said = (text: string): ConversationEvent[] => [
  event('user_message', { turnId: text, text }),
  event('turn_started', { turnId: text }),
  event('content_delta', { turnId: text, text: `Reply to ${text}.` }),
  event('turn_completed', { turnId: text }),
]

/** Keep something of a machine's chat in every store. */
async function keepAll(window: Window, environmentId: string): Promise<void> {
  const address = chat(environmentId)
  window.drafts.getState().put(address, 'agent', words(`draft on ${environmentId}`))
  window.drafts.getState().putSend(address, 'agent', send(environmentId))
  window.views.rememberConversationScroll(chatMemoryKey(address, 'agent'), { offset: 20, atEnd: false })
  window.forks.holdForkedAttachments(address, 'agent', [picture])
  await window.snapshots.save({
    environmentId,
    chatId: 'c1',
    agentId: 'agent',
    events: said(environmentId),
    since: Date.now() + 1,
  })
  await window.lists.save(environmentId, { browse: null, conversations: [], listedAt: 1, listAskedAt: 1 })
}

/** What each store holds of a machine's chat now. */
async function heldOf(window: Window, environmentId: string) {
  const address = chat(environmentId)
  return {
    draft: window.drafts.getState().read(address, 'agent').text !== '',
    send: window.drafts.getState().readSend(address, 'agent') !== null,
    view: window.views.recalledConversationScroll(chatMemoryKey(address, 'agent')) !== undefined,
    snapshot: (await window.snapshots.load({ environmentId, chatId: 'c1' }, 'agent')) !== null,
    list: (await window.lists.load(environmentId)) !== null,
  }
}
const all = { draft: true, send: true, view: true, snapshot: true, list: true }
const none = { draft: false, send: false, view: false, snapshot: false, list: false }

const entry = (environmentId: string, route: EnvironmentRoute) => ({ environmentId, routes: [route] })
const listed = (...entries: { environmentId: string; routes: EnvironmentRoute[] }[]) =>
  entries.map((each) => ({ environmentId: each.environmentId, routes: each.routes.map(formatRoute) }))
const formatRoute = (route: EnvironmentRoute) =>
  route.kind === 'ssh'
    ? `ssh:${route.machine}`
    : route.kind === 'tailnet'
      ? `tailnet:${route.connection}`
      : route.kind === 'wsl'
        ? `wsl:${route.distro}`
        : 'local'

let shared: Shared
beforeEach(() => {
  shared = { storage: memoryStorage(), databases: new IDBFactory() }
  state.chatViews = []
  state.environments = [
    entry(OWN, { kind: 'local' }),
    entry(BOX, boxRoute),
    entry(DESK, deskRoute),
    entry(UBUNTU, ubuntuRoute),
  ]
})

afterEach(() => {
  vi.unstubAllGlobals()
})

test('a start whose first list lacks a distribution and a paired desktop keeps all of theirs', async () => {
  const window = await openWindow(shared)
  for (const id of [OWN, UBUNTU, DESK]) await keepAll(window, id)
  // Before the server mirror loads, only this computer and the SSH machine are listed.
  window.knowEnvironments(listed(entry(OWN, { kind: 'local' }), entry(BOX, boxRoute)))
  // Then the whole list arrives.
  window.knowEnvironments(
    listed(entry(OWN, { kind: 'local' }), entry(BOX, boxRoute), entry(DESK, deskRoute), entry(UBUNTU, ubuntuRoute)),
  )
  for (const id of [OWN, UBUNTU, DESK]) assert.deepEqual(await heldOf(window, id), all, id)
  assert.deepEqual(window.forks.takeForkedAttachments(chat(DESK), 'agent'), [picture])
})

test('a distribution turned off and on again keeps everything of its chats', async () => {
  const window = await openWindow(shared)
  await keepAll(window, UBUNTU)
  window.knowEnvironments(listed(entry(OWN, { kind: 'local' }), entry(BOX, boxRoute)))
  window.knowEnvironments(listed(entry(OWN, { kind: 'local' }), entry(BOX, boxRoute), entry(UBUNTU, ubuntuRoute)))
  assert.deepEqual(await heldOf(window, UBUNTU), all)
})

for (const [removal, route, removed] of [
  ['an SSH machine forgotten', boxRoute, BOX],
  ['a desktop unpaired', deskRoute, DESK],
] as const) {
  test(`${removal} clears every store of that machine only, in this window and another`, async () => {
    const other = await openWindow(shared)
    const window = await openWindow(shared)
    for (const id of [OWN, BOX, DESK]) await keepAll(window, id)
    // The other window holds its own copy of the drafts and views in memory.
    other.drafts.getState().put(chat(removed), 'agent', words('typed in the other window'))
    other.views.rememberConversationScroll(chatMemoryKey(chat(removed), 'agent'), { offset: 5, atEnd: false })

    window.hearMachineRemoved(route, [removed])
    other.hearRemoval()
    await vi.waitFor(async () => assert.deepEqual(await heldOf(window, removed), none))

    assert.deepEqual(window.forks.takeForkedAttachments(chat(removed), 'agent'), [], "a fork's pictures")
    assert.equal(other.drafts.getState().read(chat(removed), 'agent').text, '', "the other window's draft")
    assert.equal(other.views.recalledConversationScroll(chatMemoryKey(chat(removed), 'agent')), undefined)
    for (const kept of [OWN, BOX, DESK].filter((id) => id !== removed))
      assert.deepEqual(await heldOf(window, kept), all, kept)
  })
}

test('a save after a removal is refused in every store, until a list asked after it answers', async () => {
  const other = await openWindow(shared)
  const window = await openWindow(shared)
  window.hearMachineRemoved(boxRoute, [BOX])
  await vi.waitFor(async () => assert.deepEqual(await heldOf(window, BOX), none))
  // A pane of its chat closing late, in either window, writes everything back.
  for (const each of [window, other]) await keepAll(each, BOX)
  assert.deepEqual(await heldOf(window, BOX), none)
  assert.deepEqual(other.forks.takeForkedAttachments(chat(BOX), 'agent'), [])

  // The machine is added again: its own list, asked for after the removal, lets it back in.
  const { rememberEnvironment } = await import('./forgottenEnvironments')
  rememberEnvironment(BOX, Date.now() + 1)
  await window.snapshots.admit(BOX, Date.now() + 1)
  await window.lists.save(BOX, {
    browse: null,
    conversations: [],
    listedAt: Date.now() + 2,
    listAskedAt: Date.now() + 1,
  })
  await keepAll(window, BOX)
  assert.deepEqual(await heldOf(window, BOX), all)
})

test("a write another window queued before a removal does not bring the machine's chats back", async () => {
  const other = await openWindow(shared)
  // The other window has a draft, a pending send and a view waiting to be written.
  other.drafts.getState().put(chat(BOX), 'agent', words('typed just before'))
  other.drafts.getState().putSend(chat(BOX), 'agent', send('late'))
  other.drafts.getState().put(chat(DESK), 'agent', words('kept'))
  other.views.rememberConversationScroll(chatMemoryKey(chat(BOX), 'agent'), { offset: 9, atEnd: false })
  const window = await openWindow(shared)
  window.hearMachineRemoved(boxRoute, [BOX])
  // The other window writes what it queued before it has heard of the removal.
  other.drafts.flushDrafts()
  other.page.dispatchEvent(new Event('pagehide'))
  const raw = [...['sprintengine-conversation-drafts', 'sprintengine-conversation-view']].map(
    (key) => shared.storage.getItem(key) ?? '',
  )
  assert.ok(raw[0]!.includes('kept'), "another machine's draft is written")
  for (const blob of raw) assert.ok(!blob.includes(BOX), 'nothing of the removed machine is written')

  const fresh = await openWindow(shared)
  assert.deepEqual(
    {
      draft: fresh.drafts.getState().read(chat(BOX), 'agent').text,
      send: fresh.drafts.getState().readSend(chat(BOX), 'agent'),
      view: fresh.views.recalledConversationScroll(chatMemoryKey(chat(BOX), 'agent')),
    },
    { draft: '', send: null, view: undefined },
  )
  assert.equal(fresh.drafts.getState().read(chat(DESK), 'agent').text, 'kept')
})

test("a removed machine's chats are not read back from what an older write left", async () => {
  const window = await openWindow(shared)
  window.drafts.getState().put(chat(BOX), 'agent', words('written before'))
  window.drafts.flushDrafts()
  // Recorded with nothing cleared: as a window that crashed between the two would leave it.
  const { markEnvironmentsForgotten } = await import('./forgottenEnvironments')
  markEnvironmentsForgotten([BOX], Date.now())
  const fresh = await openWindow(shared)
  assert.equal(fresh.drafts.getState().read(chat(BOX), 'agent').text, '')
})

test('a save read before a removal is refused even once the machine is back', async () => {
  const window = await openWindow(shared)
  const before = Date.now() - 1_000
  window.hearMachineRemoved(boxRoute, [BOX])
  await vi.waitFor(async () => assert.deepEqual(await heldOf(window, BOX), none))
  // Re-added: a list of its chats asked after the removal answers, and fresh data is kept.
  const back = Date.now() + 1
  await window.snapshots.admit(BOX, back)
  await window.lists.save(BOX, { browse: null, conversations: [], listedAt: back + 1, listAskedAt: back })
  await window.snapshots.save({
    environmentId: BOX,
    chatId: 'c1',
    agentId: 'agent',
    events: said('fresh'),
    since: back,
  })
  // A save from before the removal lands late, in this window or another.
  await window.lists.save(BOX, { browse: null, conversations: [], listedAt: before + 5, listAskedAt: before })
  await window.snapshots.save({
    environmentId: BOX,
    chatId: 'c1',
    agentId: 'agent',
    events: said('stale'),
    since: before,
  })
  assert.equal((await window.lists.load(BOX))?.listAskedAt, back, 'the fresh list stays')
  const kept = await window.snapshots.load({ environmentId: BOX, chatId: 'c1' }, 'agent')
  assert.equal(kept?.events[0]?.payload?.text, 'fresh', 'and so does the fresh snapshot')
})

test("a pairing an agent's tool or another client forgot clears its data, with no view open and the list already without it", async () => {
  const window = await openWindow(shared)
  for (const id of [BOX, DESK, UBUNTU]) await keepAll(window, id)
  state.chatViews = []
  // No window asked: the Studio forgot the pairing, and this window's list was
  // read again before the removal's event reached it. Only the pairing's
  // record, as it stood, names the Studio it reached.
  state.environments = state.environments.filter((each) => each.environmentId !== DESK)
  window.hearMachineRemoved(deskRoute, [DESK])
  await vi.waitFor(async () => assert.deepEqual(await heldOf(window, DESK), none))
  for (const kept of [BOX, UBUNTU]) assert.deepEqual(await heldOf(window, kept), all, kept)
})

test("a window's own list decides nothing: empty or behind, it clears exactly the Studios the removal names", async () => {
  const window = await openWindow(shared)
  for (const id of [BOX, DESK, UBUNTU]) await keepAll(window, id)
  // A window just opened: no list yet, and no view of anything.
  state.environments = []
  state.chatViews = []
  window.hearMachineRemoved(deskRoute, [DESK])
  await vi.waitFor(async () => assert.deepEqual(await heldOf(window, DESK), none))
  for (const kept of [BOX, UBUNTU]) assert.deepEqual(await heldOf(window, kept), all, kept)
  // A list behind the removal still names the box by the removed route alone;
  // the shell found another route to it, so the removal names nothing.
  state.environments = [entry(BOX, boxRoute)]
  window.hearMachineRemoved(boxRoute, [])
  assert.deepEqual(await heldOf(window, BOX), all)
})

test("a removal is stamped with the Studio's time for it, not the moment each window heard it", async () => {
  const window = await openWindow(shared)
  await keepAll(window, BOX)
  // Recorded a minute ago, heard only now (a window that was busy, or reconnecting).
  const removedAt = Date.now() - 60_000
  window.hearMachineRemoved(boxRoute, [BOX], removedAt)
  await vi.waitFor(async () => assert.deepEqual(await heldOf(window, BOX), none))
  const { forgottenEnvironments } = await import('./forgottenEnvironments')
  assert.equal(forgottenEnvironments()[BOX], removedAt)
  // A list asked after the removal, though before this window heard of it, is the machine back.
  await window.lists.save(BOX, { browse: null, conversations: [], listedAt: removedAt + 2, listAskedAt: removedAt + 1 })
  assert.ok(await window.lists.load(BOX))
})

test('a machine removed with no window open is let go of when a window next starts, and a re-pair after starts clean', async () => {
  const before = await openWindow(shared)
  await keepAll(before, BOX)
  await keepAll(before, DESK)
  before.drafts.flushDrafts()
  before.page.dispatchEvent(new Event('pagehide'))

  // Every window closes; the box is removed (by an agent, or another device)
  // and the Studio keeps the removal. Then a window starts.
  const removedAt = Date.now()
  const window = await openWindow(shared)
  window.startWith([{ environmentId: BOX, removedAt }])
  await vi.waitFor(async () => assert.deepEqual(await heldOf(window, BOX), none))
  assert.deepEqual(await heldOf(window, DESK), all, 'the desk keeps its own')

  // The box is paired again, and what is kept of it now is new.
  const { rememberEnvironment } = await import('./forgottenEnvironments')
  const back = removedAt + 10
  rememberEnvironment(BOX, back)
  await window.snapshots.admit(BOX, back)
  await window.lists.save(BOX, { browse: null, conversations: [], listedAt: back + 1, listAskedAt: back })
  window.drafts.getState().put(chat(BOX), 'agent', words('after the re-pair'))
  window.drafts.flushDrafts()

  // A window started later is told of the same removal: applied once, never over what came after it.
  const later = await openWindow(shared)
  later.startWith([{ environmentId: BOX, removedAt }])
  assert.equal(later.drafts.getState().read(chat(BOX), 'agent').text, 'after the re-pair')
  assert.ok(await later.lists.load(BOX))
})

test('a removal whose list could not be cleared is not counted as applied, and is tried again at the next start', async () => {
  const window = await openWindow(shared)
  const removedAt = Date.now()
  let failures = 1
  const cleared: string[] = []
  const stores = {
    cache: {
      load: async () => null,
      save: async () => undefined,
      forget: async (environmentId: string) => {
        if (failures-- > 0) throw new Error('The database is busy.')
        cleared.push(environmentId)
      },
    },
    snapshots: window.snapshots,
  }
  await window.startWith([{ environmentId: BOX, removedAt }], stores)
  const { appliedRemovals, forgottenEnvironments } = await import('./forgottenEnvironments')
  assert.equal(forgottenEnvironments()[BOX], removedAt, 'writes for it are refused at once')
  assert.equal(appliedRemovals()[BOX], undefined, 'but it is not applied while a store still holds it')

  // The next start reconciles the same kept removal: the list is cleared now, and it counts as applied.
  await window.startWith([{ environmentId: BOX, removedAt }], stores)
  assert.deepEqual(cleared, [BOX])
  assert.equal(appliedRemovals()[BOX], removedAt)
  // And a start after that does not clear it again.
  await window.startWith([{ environmentId: BOX, removedAt }], stores)
  assert.deepEqual(cleared, [BOX])
})
