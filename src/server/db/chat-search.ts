import { foldForSearch } from '../../shared/text-search'
import type { StudioDatabase } from './database'
import type { SqlStatement } from './database'

// The index that chat search asks which messages hold a word (`chat_search`).
// It holds each message folded by the function that folds what is searched for
// (`foldForSearch`), since SQLite's own folding differs from it: a й or a
// Greek accent kept by one and not the other was a message never found. A
// trigger could not call that function, so whoever writes a message writes its
// entry in the same transaction; only a deletion is a trigger's.
//
// The messages of before the index was made this way are entered after the
// server has started, a few at a time and the newest first, because a long
// history takes minutes and a server that is not ready within seconds is ended.
// `chat_search_fill` holds the highest id still to be entered, and no row once
// all are. A search reads those messages themselves meanwhile. A stop or an
// error ends the pass, and the next start carries on from the row.

/** The entry of one message, new or changed. */
export function searchEntryStatement(id: number, body: string): SqlStatement {
  return { sql: 'INSERT OR REPLACE INTO chat_search (rowid, body) VALUES (?, ?)', params: [id, foldForSearch(body)] }
}

const START_AFTER_MS = 5_000
/** What one step enters: this many messages at most, of this many bytes at most unless one alone is longer. */
const STEP_MESSAGES = 100
const STEP_BYTES = 128 * 1024
const LEAST_REST_MS = 10

type SearchDatabase = Pick<StudioDatabase, 'transaction'>

/** Enters the next messages; false once none are left. */
async function step(database: SearchDatabase): Promise<boolean> {
  return database.transaction(async (tx) => {
    const fill = await tx.get<{ next: number }>('SELECT next FROM chat_search_fill')
    if (!fill) return false
    const sizes = await tx.all<{ id: number; bytes: number }>(
      'SELECT id, octet_length(body) AS bytes FROM chat_search_docs WHERE id <= ? ORDER BY id DESC LIMIT ?',
      [fill.next, STEP_MESSAGES],
    )
    if (sizes.length === 0) {
      await tx.run('DELETE FROM chat_search_fill')
      return false
    }
    let count = 1
    for (let bytes = sizes[0]!.bytes; count < sizes.length; count++) {
      bytes += sizes[count]!.bytes
      if (bytes > STEP_BYTES) break
    }
    const lowest = sizes[count - 1]!.id
    const docs = await tx.all<{ id: number; body: string }>(
      'SELECT id, body FROM chat_search_docs WHERE id BETWEEN ? AND ?',
      [lowest, fill.next],
    )
    for (const doc of docs) {
      const { sql, params } = searchEntryStatement(doc.id, doc.body)
      await tx.run(sql, params)
    }
    await tx.run('UPDATE chat_search_fill SET next = ?', [lowest - 1])
    return true
  })
}

/** Enters every message that is not in the index yet, resting after each step as long as it took. */
export async function fillChatSearch(database: SearchDatabase, signal?: AbortSignal): Promise<void> {
  while (!signal?.aborted) {
    const began = performance.now()
    if (!(await step(database))) return
    const rest = Math.max(LEAST_REST_MS, performance.now() - began)
    await new Promise<void>((resolve) => void setTimeout(resolve, rest).unref())
  }
}

/** Fills the index a while after the start. No step begins after `stop`, which comes before the database closes. */
export function startChatSearchFill(
  database: SearchDatabase,
  log: (message: string) => void,
  afterMs = START_AFTER_MS,
): { stop(): void } {
  const stopping = new AbortController()
  const timer = setTimeout(() => {
    fillChatSearch(database, stopping.signal).catch((error: unknown) => {
      // not-copy: A line that goes only to the server's log.
      if (!stopping.signal.aborted)
        log(`The search index was not filled, and is tried again at the next start: ${String(error)}`)
    })
  }, afterMs)
  timer.unref()
  return {
    stop() {
      stopping.abort()
      clearTimeout(timer)
    },
  }
}
