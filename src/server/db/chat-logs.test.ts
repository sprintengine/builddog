import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'vitest'

import { databaseWith, openTestDatabase } from '../../../tests/studio-database'
import { chatGeneration, chatLogKey, createChatLogs } from './chat-logs'

// A chat's history is its log in the database, and only that.

const event = (seq: number, type = 'user_message') =>
  JSON.stringify({ id: `e${seq}`, seq, sessionId: 's', workspaceId: 'workspace', agentId: 'agent', type, payload: {} })

/** A chat's log name as a store lays it out, in a fresh folder. */
async function logAt(): Promise<{ root: string; path: string }> {
  const root = await mkdtemp(join(tmpdir(), 'chat-logs-'))
  const path = join(root, 'store', 'conversations', 'workspace', 'agent.jsonl')
  await mkdir(dirname(path), { recursive: true })
  return { root, path }
}

const rows = (...seqs: number[]) =>
  seqs.map((seq) => ({ seq, firstSeq: seq, type: 'user_message', turnId: null, body: event(seq) }))

test('a log is its rows: appended, read newest and oldest first, and named by its first', async () => {
  const { root, path } = await logAt()
  const logs = createChatLogs({ database: openTestDatabase() })
  assert.equal(await logs.info(path, root), null)
  await logs.append(path, root, rows(1, 2, 3), [{ id: 'cmd-1', at: 5 }])
  assert.deepEqual(await logs.info(path, root), { generation: chatGeneration(event(1)), lastSeq: 3 })
  assert.deepEqual(
    (await logs.newest(path, root, null, 2)).map((record) => record.seq),
    [3, 2],
  )
  assert.deepEqual(
    (await logs.oldest(path, root, 1, 10)).map((record) => record.seq),
    [2, 3],
  )
  assert.deepEqual(await logs.receipts(path, root), [{ id: 'cmd-1', at: 5 }])
})

test('a file at a log’s path is never read: the database is its whole history', async () => {
  const { root, path } = await logAt()
  await writeFile(path, `${event(1)}\n${event(2)}\n`)
  const database = openTestDatabase()
  const logs = createChatLogs({ database })
  assert.equal(await logs.exists(path, root), false)
  await logs.append(path, root, rows(1), [])
  assert.equal((await logs.info(path, root))?.lastSeq, 1)
})

test('a deleted log leaves nothing of it', async () => {
  const { root, path } = await logAt()
  const database = openTestDatabase()
  const logs = createChatLogs({ database })
  await logs.append(path, root, rows(1, 2), [{ id: 'cmd-1', at: 1 }])
  await logs.remove(path, root)
  assert.equal(await logs.exists(path, root), false)
  assert.equal(
    (await database.get<{ n: number }>('SELECT COUNT(*) AS n FROM chat_events WHERE log_key = ?', [chatLogKey(path)]))
      ?.n,
    0,
  )
})

test('rows alone are one round trip to the writer, whole or not at all', async () => {
  const { root, path } = await logAt()
  const database = openTestDatabase()
  let batches = 0
  const logs = createChatLogs({
    database: databaseWith(database, {
      batch: (statements) => {
        batches += 1
        return database.batch(statements)
      },
      transaction: () => Promise.reject(new Error('held the writer over several round trips')),
    }),
  })
  await logs.append(path, root, rows(1, 2), [])
  await logs.append(path, root, rows(3), [])
  assert.equal(batches, 2)
  assert.deepEqual(await logs.info(path, root), { generation: chatGeneration(event(1)), lastSeq: 3 })
  // A number written already refuses the whole batch, the new row before it included.
  await assert.rejects(logs.append(path, root, rows(4, 3), []), /UNIQUE/u)
  assert.equal((await logs.info(path, root))?.lastSeq, 3)
  assert.deepEqual(
    (await logs.newest(path, root, null, 10)).map((record) => record.seq),
    [3, 2, 1],
  )
})
