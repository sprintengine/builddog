import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'

import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { chatMemoryKey } from './chatMemoryKeys'
import { VIEW_WRITE_DELAY_MS } from './conversationViewStorage'

// A machine that leaves the environment list (forgotten, unpaired) takes this
// window's memory of its chats with it, from every store keyed by a chat's
// address, at the one place its last-known list and snapshots go too; and
// nothing of another machine's.

const BUILD_BOX = 'env-build-box-0000000001'
const DESK_B = 'env-desk-b-00000000000001'
const OWN = 'env-own-000000000000000001'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }
}

// A fresh window: each store reads storage on first use and keeps one copy.
async function openWindow(storage = memoryStorage()) {
  vi.resetModules()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage: storage }))
  const [{ knowEnvironments }, { windowChatMemory }, { composerDraftStore }, views, forks] = await Promise.all([
    import('../../../studio/environmentChats'),
    import('./machineChatMemory'),
    import('./draftStore'),
    import('./conversationViewState'),
    import('./forkedAttachments'),
  ])
  return { knowEnvironments, windowChatMemory, drafts: composerDraftStore(), views, forks, storage }
}

const chat = (environmentId: string, chatId: string) => `${environmentId}:${chatId}`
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
const picture: ConversationImageAttachment = {
  mediaType: 'image/png',
  dataBase64: 'AAAA',
} as ConversationImageAttachment

/** The list as the window reads it, with these environments in it. */
const listOf = (...ids: string[]) => ids.map((environmentId) => ({ environmentId, routes: [`route-${environmentId}`] }))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test("a machine that leaves the list takes its chats' memory from every store; other machines' stay", async () => {
  const window = await openWindow()
  const { drafts, views, forks } = window
  const cache = { kept: [] as string[][], keepOnly: async (ids: ReadonlySet<string>) => void cache.kept.push([...ids]) }
  const snapshots = {
    kept: [] as string[][],
    keepOnly: async (ids: ReadonlySet<string>) => void snapshots.kept.push([...ids]),
  }
  const memory = window.windowChatMemory()
  const know = (ids: string[]) => window.knowEnvironments(listOf(...ids), cache as never, snapshots as never, memory)
  know([OWN, BUILD_BOX, DESK_B])

  for (const environmentId of [OWN, BUILD_BOX, DESK_B]) {
    const address = chat(environmentId, 'c1')
    drafts.getState().put(address, 'agent', words(`draft on ${environmentId}`))
    drafts.getState().putSend(address, 'agent', send(environmentId))
    views.rememberConversationScroll(chatMemoryKey(address, 'agent'), { offset: 20, atEnd: false })
    forks.holdForkedAttachments(address, 'agent', [picture])
  }
  // A chat of that machine with no view left in this window still had a draft.
  drafts.getState().put(chat(BUILD_BOX, 'closed'), 'agent', words('a closed chat'))

  // The build box is forgotten: the list no longer names it.
  know([OWN, DESK_B])

  const now = drafts.getState()
  assert.equal(now.read(chat(BUILD_BOX, 'c1'), 'agent').text, '', 'its draft')
  assert.equal(now.read(chat(BUILD_BOX, 'closed'), 'agent').text, '', 'a closed chat of its too')
  assert.equal(now.readSend(chat(BUILD_BOX, 'c1'), 'agent'), null, 'its pending send')
  assert.equal(views.recalledConversationScroll(chatMemoryKey(chat(BUILD_BOX, 'c1'), 'agent')), undefined, 'its view')
  assert.deepEqual(forks.takeForkedAttachments(chat(BUILD_BOX, 'c1'), 'agent'), [], "a fork's pictures")
  for (const kept of [OWN, DESK_B]) {
    const address = chat(kept, 'c1')
    assert.equal(now.read(address, 'agent').text, `draft on ${kept}`)
    assert.ok(now.readSend(address, 'agent'))
    assert.equal(views.recalledConversationScroll(chatMemoryKey(address, 'agent'))?.offset, 20)
    assert.deepEqual(forks.takeForkedAttachments(address, 'agent'), [picture])
  }
  assert.deepEqual(cache.kept.at(-1), [OWN, DESK_B], 'its last-known list goes at the same place')
  assert.deepEqual(snapshots.kept.at(-1), [OWN, DESK_B], 'and its chats’ snapshots')

  // What was written is what the next window reads.
  drafts.flushDrafts()
  vi.advanceTimersByTime(VIEW_WRITE_DELAY_MS)
  const next = await openWindow(window.storage)
  assert.equal(next.drafts.getState().read(chat(BUILD_BOX, 'c1'), 'agent').text, '')
  assert.equal(next.drafts.getState().read(chat(DESK_B, 'c1'), 'agent').text, `draft on ${DESK_B}`)
  assert.equal(next.views.recalledConversationScroll(chatMemoryKey(chat(BUILD_BOX, 'c1'), 'agent')), undefined)
})

test('a list not read yet forgets nothing, and a key that names no address is kept', async () => {
  const window = await openWindow()
  const memory = window.windowChatMemory()
  window.drafts.getState().put(chat(BUILD_BOX, 'c1'), 'agent', words('kept'))
  window.drafts.getState().put('unfiled', 'agent', words('no address yet'))
  window.knowEnvironments([], null, null, memory)
  assert.equal(window.drafts.getState().read(chat(BUILD_BOX, 'c1'), 'agent').text, 'kept')
  window.knowEnvironments(listOf(OWN), null, null, memory)
  assert.equal(window.drafts.getState().read(chat(BUILD_BOX, 'c1'), 'agent').text, '')
  assert.equal(window.drafts.getState().read('unfiled', 'agent').text, 'no address yet')
})
