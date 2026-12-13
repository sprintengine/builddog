import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { isEnvironmentId } from '../../../packages/studio-protocol/src/environment'
import { writeFileAtomic } from '../platform/atomic-file'

// The machines that the person removed on this device: the environment id of
// each, so that the background introducer (introduction-driver.ts) does not
// pair this device with one again while another machine still lists it. Only
// a removal by the person is kept here, through the tailnet's own forget
// methods (`mesh.forget` and `tailnet.forgetMachine`). A forget record, or a
// machine that answered as another BuildDog, is not.
//
// The list never names a machine that this device is paired with, so pairing
// with one again by hand takes it out once that machine has said which
// BuildDog it is (`release`). It is kept in the data folder, in its own small
// file, because the mesh's table holds one row for each connection.

export const REMOVED_PLACES_FILE = 'removed-places.json'

export type RemovedPlaces = {
  /** The ids, once the file has been read. */
  list(): Promise<ReadonlySet<string>>
  /** Remember a machine that the person removed on this device. */
  remember(environmentId: string): Promise<void>
  /** Take out every id that this device is paired with again. */
  release(held: Iterable<string>): Promise<void>
}

export function createRemovedPlaces(options: {
  dataDir: () => string
  log?: (message: string) => void
}): RemovedPlaces {
  const file = () => join(options.dataDir(), REMOVED_PLACES_FILE)
  let ids = new Set<string>()
  let loading: Promise<void> | null = null
  // Each change is made in turn, after the file was read, and written in the same turn.
  let queue: Promise<void> = Promise.resolve()

  function load(): Promise<void> {
    loading ??= readFile(file(), 'utf8').then(
      (text) => {
        ids = parseIds(text)
      },
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          options.log?.(`Could not read ${REMOVED_PLACES_FILE}: ${message(error)}`)
      },
    )
    return loading
  }

  function inTurn(change: () => Set<string> | null): Promise<void> {
    const next = queue.then(load).then(async () => {
      const changed = change()
      if (!changed) return
      ids = changed
      try {
        await mkdir(options.dataDir(), { recursive: true })
        await writeFileAtomic(file(), `${JSON.stringify({ version: 1, ids: [...ids] }, null, 2)}\n`, { mode: 0o600 })
      } catch (error) {
        options.log?.(`Could not write ${REMOVED_PLACES_FILE}: ${message(error)}`)
      }
    })
    queue = next.catch(() => undefined)
    return queue
  }

  return {
    list: async () => {
      await load()
      return ids
    },
    remember: (environmentId) =>
      inTurn(() =>
        !isEnvironmentId(environmentId) || ids.has(environmentId) ? null : new Set([...ids, environmentId]),
      ),
    release: (held) =>
      inTurn(() => {
        const next = new Set(ids)
        for (const id of held) next.delete(id)
        return next.size === ids.size ? null : next
      }),
  }
}

function parseIds(text: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(text)
    const ids = (parsed as { ids?: unknown } | null)?.ids
    return new Set(Array.isArray(ids) ? ids.filter(isEnvironmentId) : [])
  } catch {
    return new Set()
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
