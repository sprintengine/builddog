import assert from 'node:assert/strict'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'

import { databaseWith, openTestDatabase } from '../../../tests/studio-database'
import { STUDIO_DATABASE_FILENAME, type StudioDatabase } from './database'
import { createFreeSpaceReclaimer, reclaimFreeSpace } from './free-space'

// Deleted chats give their space back to the disk, a little at a time.

const free = async (db: StudioDatabase) =>
  (await db.get<{ freelist_count: number }>('PRAGMA freelist_count'))!.freelist_count

const detail = (chat: string, step: number) => ({
  sql: 'INSERT INTO tool_details (detail_key, log_key, body) VALUES (?, ?, ?)',
  params: [`${chat}/${step}`, chat, `${step} `.repeat(50_000)],
})

/** A database holding a chat's tool details, and another's between them that stays. */
async function withDeletedChat(dir: string, steps: number): Promise<StudioDatabase> {
  const db = openTestDatabase(dir)
  for (let step = 0; step < steps; step++) await db.batch([detail('gone', step), detail('kept', step)])
  await db.run("DELETE FROM tool_details WHERE log_key = 'gone'")
  return db
}

test('a deleted chat’s space goes back to the disk in short steps, and other chats keep theirs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'free-space-'))
  const db = await withDeletedChat(dir, 200)
  const kept = () =>
    db.all<{ body: string }>("SELECT body FROM tool_details WHERE log_key = 'kept' ORDER BY detail_key")
  const [before, rows] = [await free(db), await kept()]
  assert.ok(before > 4096, `${before} free pages`)
  let least = before
  const steps = await reclaimFreeSpace(db, {
    rest: async () => {
      // Between steps the writer is free, and no step took more than its share.
      await db.run("UPDATE chat_logs SET last_seq = 0 WHERE log_key = 'none'")
      const now = await free(db)
      assert.ok(least - now <= 64, `one step freed ${least - now} pages`)
      least = now
    },
  })
  assert.ok(steps > 40)
  assert.ok((await free(db)) <= 1024)
  assert.deepEqual(await kept(), rows)
  assert.equal((await db.get<{ integrity_check: string }>('PRAGMA integrity_check'))?.integrity_check, 'ok')
  await db.close()
  const pages = statSync(join(dir, STUDIO_DATABASE_FILENAME)).size / 4096
  const again = openTestDatabase(dir)
  assert.equal((await again.get<{ page_count: number }>('PRAGMA page_count'))?.page_count, pages)
  assert.ok((await free(again)) <= 1024)
})

test('a little free space is left for the next records', async () => {
  const db = await withDeletedChat(mkdtempSync(join(tmpdir(), 'free-space-')), 10)
  const before = await free(db)
  assert.ok(before > 0)
  assert.equal(await reclaimFreeSpace(db), 0)
  assert.equal(await free(db), before)
})

test('a pass ends when the server stops, and when a step frees nothing', async () => {
  const db = openTestDatabase()
  let steps = 0
  const stuck = databaseWith(db, {
    get: (async () => ({ freelist_count: 9000 })) as StudioDatabase['get'],
    transaction: (async () => (steps += 1)) as StudioDatabase['transaction'],
  })
  const rest = async () => undefined
  assert.equal(await reclaimFreeSpace(stuck, { rest }), 1)

  const stopping = new AbortController()
  assert.equal(await reclaimFreeSpace(stuck, { signal: stopping.signal, rest: async () => stopping.abort() }), 1)

  vi.useFakeTimers()
  try {
    steps = 0
    const logged: string[] = []
    const space = createFreeSpaceReclaimer(stuck, (line) => logged.push(line), 1000)
    // Many deletions in a row are one pass, and an idle server has none.
    for (let deleted = 0; deleted < 5; deleted++) space.soon()
    await vi.advanceTimersByTimeAsync(10_000)
    assert.equal(steps, 1)
    space.soon()
    await vi.advanceTimersByTimeAsync(1500)
    assert.equal(steps, 2)
    space.soon()
    space.stop()
    space.soon()
    await vi.advanceTimersByTimeAsync(5000)
    assert.equal(steps, 2)
    assert.deepEqual(logged, [])
  } finally {
    vi.useRealTimers()
  }
})
