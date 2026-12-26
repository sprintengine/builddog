import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'

import { ConversationIndex, conversationIndexTranscriptPath } from '../../main/conversation-index'
import { fillChatSearch, startChatSearchFill } from './chat-search'
import { chatKey, chatLogKey, createChatLogs } from './chat-logs'
import { openStudioDatabase, type StudioDatabase } from './database'
import { STUDIO_MIGRATIONS } from './migrations'

const key = { workspaceRoot: '/Users/dev/acme', workspaceId: 'chat', agentId: 'agent' }
const log = chatLogKey(conversationIndexTranscriptPath(key))
const chat = chatKey(join(conversationIndexTranscriptPath(key), '..'))

/** A database whose messages were kept before the index folded what searches fold, opened by this build. */
async function upgraded(messages: number, text = (index: number) => `Это мой чай ${index}`) {
  const dir = mkdtempSync(join(tmpdir(), 'chat-search-'))
  const before = openStudioDatabase(dir, { migrations: STUDIO_MIGRATIONS.filter((migration) => migration.id < 14) })
  await before.batch(
    Array.from({ length: messages }, (_, index) => ({
      sql: `INSERT INTO chat_search_docs (log_key, chat_key, agent_id, turn_id, kind, seq, origin, body)
            VALUES (?, ?, 'agent', ?, 'user', ?, 'person', ?)`,
      params: [log, chat, `t${index}`, index + 1, text(index)],
    })),
  )
  await before.close()
  const began = performance.now()
  const db = openStudioDatabase(dir)
  return { dir, db, openedIn: performance.now() - began }
}
const hits = (db: StudioDatabase, query: string) =>
  new ConversationIndex(db, createChatLogs({ database: db })).search({ ...key, query }).then((found) => found.length)
const entered = async (db: StudioDatabase, word: string) =>
  (await db.all('SELECT rowid FROM chat_search WHERE chat_search MATCH ?', [`"${word}"`])).length
const left = (db: StudioDatabase) => db.get<{ next: number }>('SELECT next FROM chat_search_fill')

test('messages of before are found at once, while they are entered, and after a restart part way', async () => {
  const { dir, db } = await upgraded(150)
  expect([await hits(db, 'мой'), await entered(db, 'мои')]).toEqual([150, 0])

  // One step, and then the server stops.
  const stopping = new AbortController()
  const { transaction } = db
  await fillChatSearch(
    {
      transaction: async (work) => {
        stopping.abort()
        return transaction.call(db, work) as never
      },
    },
    stopping.signal,
  )
  expect(await left(db)).toEqual({ next: 50 })
  expect([await hits(db, 'мой'), await entered(db, 'мои')]).toEqual([150, 100])
  // One of each kind goes: one that is entered, and one that is not.
  await db.run('DELETE FROM chat_search_docs WHERE id IN (1, 150)')
  await db.close()

  const again = openStudioDatabase(dir)
  try {
    const fill = startChatSearchFill(again, (message) => expect.unreachable(message), 0)
    await vi.waitFor(async () => expect(await left(again)).toBeUndefined())
    fill.stop()
    expect([await hits(again, 'мой'), await entered(again, 'мои')]).toEqual([148, 148])
    await again.run("INSERT INTO chat_search (chat_search, rank) VALUES ('integrity-check', 1)")
  } finally {
    await again.close()
  }
})

test('a long history does not hold up the start, or the writer while it is entered', async () => {
  // About 12 MB, all of which the start would have to index if it did it.
  const { db, openedIn } = await upgraded(
    4000,
    (index) => `${'It’s the login page, and it fails. '.repeat(85)} ${index}`,
  )
  try {
    expect(openedIn).toBeLessThan(1_000)
    const stopping = new AbortController()
    const filling = fillChatSearch(db, stopping.signal)
    let longest = 0
    for (let write = 0; write < 20; write++) {
      const began = performance.now()
      await db.run('UPDATE chat_search_docs SET origin = origin WHERE id = 1')
      longest = Math.max(longest, performance.now() - began)
    }
    stopping.abort()
    await filling
    expect(longest).toBeLessThan(1_000)
    expect((await left(db))!.next).toBeGreaterThan(0)
  } finally {
    await db.close()
  }
})
