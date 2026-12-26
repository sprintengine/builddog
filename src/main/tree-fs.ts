import { lstat, readdir, rm, rmdir, unlink } from 'fs/promises'
import { join } from 'path'

/**
 * How many of the app's tree walks' file system calls run at once, over every
 * walk together. Node answers file calls on four threads. A copy or a delete
 * of a dependency folder is tens of thousands of calls, and when it queues
 * them all, opening a file or listing a folder waits behind every one. Three
 * keeps one thread for the rest of the app, and is as fast: more only queue.
 */
export const TREE_FS_CONCURRENCY = 3

type Turn = { start(): void; next: Turn | null }

// The calls waiting, as a linked list: a big folder queues tens of thousands,
// and taking the first from an array that long moves all the others.
let active = 0
let first: Turn | null = null
let last: Turn | null = null

function takeTurn(): Promise<void> {
  if (active < TREE_FS_CONCURRENCY) {
    active += 1
    return Promise.resolve()
  }
  return new Promise((start) => {
    const turn: Turn = { start, next: null }
    if (last) last.next = turn
    else first = turn
    last = turn
  })
}

function endTurn(): void {
  if (!first) {
    active -= 1
    return
  }
  // Handed straight to the next in line, so `active` still counts it.
  const turn = first
  first = turn.next
  if (!first) last = null
  turn.start()
}

/** Runs one file system call of a tree walk when its turn comes. */
export async function treeFsCall<T>(call: () => Promise<T>): Promise<T> {
  await takeTurn()
  try {
    return await call()
  } finally {
    endTurn()
  }
}

/**
 * Deletes a file or folder, as `rm` with `recursive` and `force` does, without
 * holding up the app's other file reads. A link is removed, never followed.
 */
export async function removeTree(root: string): Promise<void> {
  const removeFolder = async (path: string): Promise<void> => {
    const entries = await treeFsCall(() => readdir(path, { withFileTypes: true }))
    // Settled, so one file held open does not leave the rest running behind.
    await Promise.allSettled(
      entries.map((entry) => {
        const at = join(path, entry.name)
        return entry.isDirectory() ? remove(at) : treeFsCall(() => unlink(at))
      }),
    )
    await treeFsCall(() => rmdir(path))
  }
  // A folder is looked at again just before it is descended into: it is
  // walked only while it still is one, never a link put in its place.
  const remove = async (path: string): Promise<void> => {
    const info = await treeFsCall(() => lstat(path))
    if (info.isDirectory()) await removeFolder(path)
    else await treeFsCall(() => unlink(path))
  }
  await remove(root).catch(() => undefined)
  // Whatever would not go: retried, as Windows briefly refuses a file that a
  // scanner or indexer has open, and reported when it still will not.
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
