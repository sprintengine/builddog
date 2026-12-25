import type { StudioDatabase } from './database'

// Gives the disk back what deleted chats took. SQLite keeps the pages that a
// deletion empties and fills them with later records, so without this the
// file stays as large as it ever was. The database is made for shrinking a
// little at a time (`auto_vacuum = INCREMENTAL`, `database.ts`), which leaves
// it to the server to ask.
//
// It runs beside people's work and yields to it: a few pages in one short
// transaction, then a rest several times as long as that took, so a chat's
// write queued meanwhile waits for one step at most. Nothing depends on it
// finishing, so a stop or an error ends it, and the next pass carries on.

/** How long after a start or a deletion the look for free space comes: a sweep of many chats is one pass. */
const CHECK_AFTER_MS = 2 * 60_000
/** Free pages below this are left alone (16 MB of 4 KB pages): new records use them soon enough. */
const WORTH_RECLAIMING_PAGES = 4096
/** What is left free after a pass (4 MB), for the records about to be written. */
const KEEP_FREE_PAGES = 1024
/** Pages freed in one transaction. */
const STEP_PAGES = 64
/** The rest after each step, as a multiple of how long the writer was held, and its least. */
const REST_FACTOR = 4
const LEAST_REST_MS = 25

type FreeSpaceDatabase = Pick<StudioDatabase, 'get' | 'transaction'>

/**
 * Looks for free space a while after each `soon`, which the server says as it
 * starts and when a chat is deleted; an idle server is not woken for it. No
 * step begins after `stop`, which comes before the database closes.
 */
export function createFreeSpaceReclaimer(
  database: FreeSpaceDatabase,
  log: (message: string) => void,
  afterMs = CHECK_AFTER_MS,
): { soon(): void; stop(): void } {
  const stopping = new AbortController()
  const { signal } = stopping
  let timer: NodeJS.Timeout | null = null
  let pass: Promise<unknown> = Promise.resolve()
  return {
    soon() {
      if (timer || signal.aborted) return
      timer = setTimeout(() => {
        timer = null
        pass = pass
          .then(() => reclaimFreeSpace(database, { signal }))
          .catch((error: unknown) => {
            // not-copy: A line that goes only to the server's log.
            if (!signal.aborted) log(`Free space in the database was not given back: ${String(error)}`)
          })
      }, afterMs)
      timer.unref()
    },
    stop() {
      stopping.abort()
      if (timer) clearTimeout(timer)
    },
  }
}

/** One pass: free pages go back to the disk, a step at a time, down to what is kept. Answers how many steps it took. */
export async function reclaimFreeSpace(
  database: FreeSpaceDatabase,
  options: { signal?: AbortSignal; rest?: (ms: number) => Promise<void> } = {},
): Promise<number> {
  const rest = options.rest ?? pause
  if (options.signal?.aborted) return 0
  let free = await freePages(database)
  if (free < WORTH_RECLAIMING_PAGES) return 0
  let steps = 0
  while (free > KEEP_FREE_PAGES && !options.signal?.aborted) {
    const heldMs = await database.transaction(async (tx) => {
      const began = performance.now()
      // Read to its end with `all`: the statement frees one page for each row
      // it is stepped through, and `run` stops after the first.
      await tx.all(`PRAGMA incremental_vacuum(${STEP_PAGES})`)
      return performance.now() - began
    })
    steps += 1
    await rest(Math.max(LEAST_REST_MS, heldMs * REST_FACTOR))
    if (options.signal?.aborted) break
    const left = await freePages(database)
    // Nothing gained: a file that cannot shrink, or a deletion as fast as this. The next pass tries again.
    if (left >= free) break
    free = left
  }
  return steps
}

async function freePages(database: FreeSpaceDatabase): Promise<number> {
  return (await database.get<{ freelist_count: number }>('PRAGMA freelist_count'))?.freelist_count ?? 0
}

/** Unref'd: a pass at rest never keeps a stopping process up. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => void setTimeout(resolve, ms).unref())
}
