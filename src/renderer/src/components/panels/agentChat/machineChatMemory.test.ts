import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'

import type { EnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import { chatMemoryKey } from './chatMemoryKeys'
import { VIEW_WRITE_DELAY_MS } from './conversationViewStorage'

// A machine the person forgets takes this window's memory of its chats with
// it (drafts, pending sends, how each conversation was left), and nothing of
// another machine's.

const BUILD_BOX = 'env-build-box-0000000001'
const DESK_B = 'env-desk-b-00000000000001'
const OWN = 'env-own-000000000000000001'
const buildBox: EnvironmentRoute = { kind: 'ssh', machine: 'build-box' }
const deskB: EnvironmentRoute = { kind: 'tailnet', connection: 'tnc_desk_b' }

const state = vi.hoisted(() => ({
  chatViews: [] as { route: string | null; environmentId: string | null }[],
  environments: [] as { environmentId: string | null; routes: EnvironmentRoute[] }[],
  forgotten: [] as string[],
}))
vi.mock('../../../store/workspaceStore', () => ({
  useWorkspaceStore: { getState: () => ({ chatViews: state.chatViews }) },
  workspaceRegistryReady: new Promise(() => {}),
}))
vi.mock('../../../store/workspaceSyncClient', () => ({
  workspaceSyncClient: {
    dispatchForgetChatViews: async (route: string) => void state.forgotten.push(route),
  },
}))
vi.mock('../../../hooks/useEnvironments', () => ({
  currentEnvironments: () => state.environments,
  watchEnvironments: () => () => {},
}))

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

// A fresh window: the stores read storage on first use and keep one copy each.
async function openWindow(storage = memoryStorage()) {
  vi.resetModules()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage: storage }))
  const [{ forgetMachineChatViews }, { composerDraftStore }, views] = await Promise.all([
    import('../../../store/chatViewPlacement'),
    import('./draftStore'),
    import('./conversationViewState'),
  ])
  return { forgetMachineChatViews, drafts: composerDraftStore(), views, storage }
}

const chat = (environmentId: string, chatId: string) => `${environmentId}:${chatId}`
const words = (text: string) => ({ text, skillIds: [], mentions: [] })

beforeEach(() => {
  vi.useFakeTimers()
  state.chatViews = [
    { route: 'ssh:build-box', environmentId: BUILD_BOX },
    { route: 'tailnet:tnc_desk_b', environmentId: DESK_B },
    { route: null, environmentId: OWN },
  ]
  state.environments = [
    { environmentId: OWN, routes: [{ kind: 'local' }] },
    { environmentId: BUILD_BOX, routes: [buildBox] },
    { environmentId: DESK_B, routes: [deskB] },
  ]
  state.forgotten = []
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test("a machine forgotten takes its chats' drafts, sends and view memory; other machines' stay", async () => {
  const window = await openWindow()
  const { drafts, views } = window
  drafts.getState().put(chat(BUILD_BOX, 'c1'), 'agent', words('half a thought over there'))
  // A chat of that machine with no view left in this window still had a draft.
  drafts.getState().put(chat(BUILD_BOX, 'closed'), 'agent', words('a closed chat'))
  drafts.getState().putSend(chat(BUILD_BOX, 'c1'), 'agent', {
    ...words('sent'),
    files: [],
    attachments: [],
    picturesNotKept: 0,
    commandId: 'command-1',
    localTurnId: 'turn-1',
    fromDraft: true,
    at: 1,
  })
  drafts.getState().put(chat(DESK_B, 'c2'), 'agent', words('kept on the desk'))
  drafts.getState().put(chat(OWN, 'c3'), 'agent', words('kept here'))
  views.rememberConversationScroll(chatMemoryKey(chat(BUILD_BOX, 'c1'), 'agent'), { offset: 10, atEnd: false })
  views.rememberConversationScroll(chatMemoryKey(chat(DESK_B, 'c2'), 'agent'), { offset: 20, atEnd: false })

  window.forgetMachineChatViews(buildBox)

  const now = drafts.getState()
  assert.equal(now.read(chat(BUILD_BOX, 'c1'), 'agent').text, '')
  assert.equal(now.read(chat(BUILD_BOX, 'closed'), 'agent').text, '')
  assert.equal(now.readSend(chat(BUILD_BOX, 'c1'), 'agent'), null)
  assert.equal(views.recalledConversationScroll(chatMemoryKey(chat(BUILD_BOX, 'c1'), 'agent')), undefined)
  assert.equal(now.read(chat(DESK_B, 'c2'), 'agent').text, 'kept on the desk')
  assert.equal(now.read(chat(OWN, 'c3'), 'agent').text, 'kept here')
  assert.equal(views.recalledConversationScroll(chatMemoryKey(chat(DESK_B, 'c2'), 'agent'))?.offset, 20)
  assert.deepEqual(state.forgotten, ['ssh:build-box'], 'and its views are forgotten in every window')

  // What was written is what comes back in the next window.
  drafts.flushDrafts()
  vi.advanceTimersByTime(VIEW_WRITE_DELAY_MS)
  const next = await openWindow(window.storage)
  assert.equal(next.drafts.getState().read(chat(BUILD_BOX, 'c1'), 'agent').text, '')
  assert.equal(next.drafts.getState().read(chat(DESK_B, 'c2'), 'agent').text, 'kept on the desk')
  assert.equal(next.views.recalledConversationScroll(chatMemoryKey(chat(BUILD_BOX, 'c1'), 'agent')), undefined)
})

test('a route forgotten keeps the drafts of a machine another route still reaches', async () => {
  const { forgetMachineChatViews, drafts } = await openWindow()
  state.environments = [{ environmentId: BUILD_BOX, routes: [buildBox, deskB] }]
  drafts.getState().put(chat(BUILD_BOX, 'c1'), 'agent', words('still reachable'))
  forgetMachineChatViews(buildBox)
  assert.equal(drafts.getState().read(chat(BUILD_BOX, 'c1'), 'agent').text, 'still reachable')
})

test('a machine the list has already dropped is known by its views', async () => {
  const { environmentsForgottenWith } = await import('./machineChatMemory')
  assert.deepEqual([...environmentsForgottenWith('ssh:build-box', state.chatViews, [])], [BUILD_BOX])
  assert.deepEqual(
    [...environmentsForgottenWith('ssh:build-box', [{ route: 'ssh:build-box', environmentId: null }], [])],
    [],
    'a view still waiting for its id names none',
  )
})
