import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { EnvironmentId } from '../../../packages/studio-protocol/src/environment'
import { STUDIO_SHARED_PLACES_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import {
  readSharedPlaceList,
  readSharedPlaces,
  type SharedPlaceEntry,
  type SharedPlaceList,
  type SharedPlaces,
} from '../../../packages/studio-protocol/src/places'
import { mergeSharedPlaces } from '../../shared/shared-places'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'
import { writeFileAtomic } from '../platform/atomic-file'
import type { Introductions } from './introductions'

// The shared list of places on one machine (`places.list`): the places that
// this machine added itself, the lists that it learned from the owner's other
// machines, and the records of revoked devices and forgotten places.
//
// This machine's own places come from the shell, which holds the registry of
// places (the desktop's main process), whole on every change. Each is kept
// with the time it first appeared here, and the list with the time it last
// changed, which is never earlier than the time before it.
//
// The other lists are learned by asking each paired machine on which this
// machine is the owner's own (`machine:operate`), when the machine is first
// reached and each time it is reached again, and merged by owner
// (`shared-places.ts`). A list that names this machine as its owner is never
// taken from another machine: this machine is the only one that writes it.
//
// Everything is kept in `shared-places.json` in the data folder. It is a
// cache: what a machine says replaces it, and nothing here is the only copy
// of anything. Until the shell has said this machine's places, the list that
// was kept is answered, so a restart never sends out an empty list that
// would remove this machine's places from every other device.

/** The file in the data folder. */
export const SHARED_PLACES_FILE = 'shared-places.json'

/**
 * How far ahead of this machine's clock a time that another machine sent may
 * be. A list or a record dated later than that is not taken: the newest copy
 * wins, so one dated far ahead would beat every true update after it, whether
 * a machine's clock is wrong or a machine meant it.
 */
export const SHARED_PLACES_CLOCK_SKEW_MS = 5 * 60_000

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never

/** One of this machine's own places, as the shell says it: the time it was added is kept here. */
export type OwnSharedPlace = DistributiveOmit<SharedPlaceEntry, 'addedAt'>

/** A paired machine that this one may ask: the pairing's id, its name, and what it granted this machine there. */
export type SharedPlacesPeer = { id: string; machineName: string; scopes: readonly string[] }

/** The paired machines, as the mesh holds them. */
export type SharedPlacesPeers = {
  list(): SharedPlacesPeer[]
  /** Ask one machine's BuildDog; rejects with the reason it could not. */
  ask<T>(connectionId: string, work: (client: Pick<StudioClient, 'supports' | 'request'>) => Promise<T>): Promise<T>
  /** Hear each machine that the mesh has just found reachable. Returns the unsubscriber. */
  onReached?(listener: (connectionId: string) => void): () => void
}

export type SharedPlacesServiceOptions = {
  /** BuildDog's data folder: where the cache is kept. */
  dataDir: () => string
  /** This machine's environment id: the owner of its own list. */
  environmentId: () => EnvironmentId
  /** The paired machines; null where this BuildDog drives none. */
  peers?: () => SharedPlacesPeers | null
  /** Introductions to and from the paired machines (introductions.ts), served beside the list. */
  introductions?: Introductions
  now?: () => number
  log?: (message: string) => void
}

export type SharedPlacesService = {
  /** This machine's own list, the lists it learned, and the records. */
  list(): SharedPlaces
  /** This machine's own places, whole, as the shell says them now. Resolves once they are kept. */
  setOwn(places: readonly OwnSharedPlace[]): Promise<void>
  /** Resolves once the cache has been read and every change before this call is kept. */
  whenLoaded(): Promise<void>
  /** Ask the paired machines (or one) what they know now. */
  askPeers(connectionId?: string): Promise<void>
  /** Every change to `list()`. Returns the unsubscriber. */
  onChanged(listener: (shared: SharedPlaces) => void): () => void
  /** Ask the paired machines now, and each time one is reached. */
  start(): void
  stop(): void
  /** Introductions to and from the paired machines, where this machine serves them. */
  introductions?: Introductions
}

type Kept = { own: SharedPlaceList | null; learned: SharedPlaces }

export function createSharedPlacesService(options: SharedPlacesServiceOptions): SharedPlacesService {
  const now = options.now ?? Date.now
  const listeners = new Set<(shared: SharedPlaces) => void>()
  const file = () => join(options.dataDir(), SHARED_PLACES_FILE)
  let kept: Kept = { own: null, learned: { lists: [], records: [] } }
  let loading: Promise<void> | null = null
  // Every change is made in turn, after the cache was read, and written in the same turn.
  let queue: Promise<void> = Promise.resolve()
  let stopReached: (() => void) | null = null

  /** The cache, read once. Until it is read, the list is empty, and every change waits for it. */
  function load(): Promise<void> {
    loading ??= readText(file(), options.log).then((text) => {
      kept = parseKept(text, options.environmentId())
    })
    return loading
  }

  /** Make one change in turn, once the cache has been read. */
  function inTurn(change: () => Promise<void> | void): Promise<void> {
    const next = queue.then(load).then(change)
    queue = next.catch((error: unknown) => options.log?.(`The shared places could not change: ${message(error)}`))
    return queue
  }

  async function write(next: Kept): Promise<void> {
    kept = next
    try {
      await mkdir(options.dataDir(), { recursive: true })
      await writeFileAtomic(file(), `${JSON.stringify({ version: 1, ...next }, null, 2)}\n`, { mode: 0o600 })
    } catch (error) {
      options.log?.(`Could not write ${SHARED_PLACES_FILE}: ${message(error)}`)
    }
  }

  function list(): SharedPlaces {
    const { own, learned } = kept
    return own ? mergeSharedPlaces(learned, { lists: [own], records: [] }) : learned
  }

  function emit(): void {
    const shared = list()
    for (const listener of [...listeners]) {
      try {
        listener(shared)
      } catch (error) {
        options.log?.(`A listener to the shared places threw: ${message(error)}`)
      }
    }
  }

  function setOwn(given: readonly OwnSharedPlace[]): Promise<void> {
    return inTurn(async () => {
      const current = kept
      const self = options.environmentId()
      const at = now()
      const before = new Map((current.own?.places ?? []).map((entry) => [entry.id, entry]))
      // Read as another machine would read it, so what is sent is what is kept.
      const next = readSharedPlaceList({
        addedBy: self,
        at: Math.max(at, (current.own?.at ?? 0) + 1),
        places: given.map((entry) => ({ ...entry, addedAt: before.get(entry.id)?.addedAt ?? at })),
      })
      if (!next) return
      next.places.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      if (current.own && JSON.stringify(current.own.places) === JSON.stringify(next.places)) return
      await write({ ...current, own: next })
      emit()
    })
  }

  function hear(answer: unknown): Promise<void> {
    return inTurn(async () => {
      const self = options.environmentId()
      const heard = readSharedPlaces(answer)
      const current = kept
      const latest = now() + SHARED_PLACES_CLOCK_SKEW_MS
      // This machine's own list is written here alone, and nothing dated ahead of this clock is taken.
      const others = {
        lists: heard.lists.filter(
          (entry) =>
            entry.addedBy !== self && entry.at <= latest && entry.places.every((place) => place.addedAt <= latest),
        ),
        records: heard.records.filter((entry) => entry.at <= latest),
      }
      const learned = mergeSharedPlaces(current.learned, others)
      if (JSON.stringify(learned) === JSON.stringify(current.learned)) return
      await write({ ...current, learned })
      emit()
    })
  }

  async function askOne(peer: SharedPlacesPeer, reach: SharedPlacesPeers): Promise<void> {
    // A machine where this one is not the owner's own answers an empty list: nothing to ask.
    if (!tailnetDeviceIsOwners(peer.scopes)) return
    try {
      const answer = await reach.ask(peer.id, async (client) =>
        // A BuildDog from before the shared list knows nothing to share.
        client.supports(STUDIO_SHARED_PLACES_CAPABILITY) ? client.request('places.list', {}) : null,
      )
      if (answer) await hear(answer)
    } catch (error) {
      // Away, or refused: what was heard before stands until it answers again.
      options.log?.(`Could not ask ${peer.machineName} for its places: ${message(error)}`)
    }
  }

  async function askPeers(connectionId?: string): Promise<void> {
    const reach = options.peers?.()
    if (!reach) return
    const peers = reach.list().filter((peer) => connectionId === undefined || peer.id === connectionId)
    await Promise.all(peers.map((peer) => askOne(peer, reach)))
  }

  return {
    list,
    setOwn,
    askPeers,
    onChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    whenLoaded: () => inTurn(() => undefined),
    start() {
      if (stopReached) return
      void load()
      stopReached = options.peers?.()?.onReached?.((connectionId) => void askPeers(connectionId)) ?? (() => undefined)
      void askPeers()
    },
    stop() {
      stopReached?.()
      stopReached = null
    },
    ...(options.introductions ? { introductions: options.introductions } : {}),
  }
}

async function readText(path: string, log?: (message: string) => void): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log?.(`Could not read ${path}: ${message(error)}`)
    return null
  }
}

/** The cache as any build wrote it: what does not read is dropped, and a list that is not this machine's is not its own. */
function parseKept(text: string | null, self: EnvironmentId): Kept {
  const empty: Kept = { own: null, learned: { lists: [], records: [] } }
  if (text === null) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return empty
  }
  if (typeof parsed !== 'object' || parsed === null) return empty
  const value = parsed as { own?: unknown; learned?: unknown }
  const own = value.own ? readSharedPlaceList(value.own) : null
  const learned = readSharedPlaces(value.learned)
  return {
    own: own && own.addedBy === self ? own : null,
    learned: mergeSharedPlaces({ ...learned, lists: learned.lists.filter((entry) => entry.addedBy !== self) }),
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
