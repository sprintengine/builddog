import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { EnvironmentId } from '../../../packages/studio-protocol/src/environment'
import { STUDIO_SHARED_PLACES_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import {
  readSharedPlaceList,
  readSharedPlaceRecord,
  readSharedPlaces,
  type SharedPlaceEntry,
  type SharedPlaceList,
  type SharedPlaceRecord,
  type SharedPlaceRecordKind,
  type SharedPlaceRevoke,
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
// Records (a revoked device, a forgotten place) are written on the machine
// where the owner acted, and acted on there and on every machine that first
// hears them (`act`). The machine where one is written tells every paired
// machine that it can reach at once (`places.record`), and each other machine
// when it is next reached, until that machine holds it. It keeps which
// machines hold each revoke for the list of devices. The rest hear a record as
// the list spreads.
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
  /** What a record does on this machine, once, when it is written here or first heard. */
  act?: (record: SharedPlaceRecord) => void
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
  /**
   * Write a record here and act on it. `spread` is for a record that the owner
   * wrote here: each paired machine is told it, now or when it is next reached.
   * `at` keeps the time of a record that another machine wrote.
   */
  record(
    kind: SharedPlaceRecordKind,
    id: string,
    options: { spread: boolean; at?: number; name?: string },
  ): Promise<SharedPlaces>
  /** The revokes written here, and which paired machines hold each. */
  revokes(): SharedPlaceRevoke[]
  /** Every change to `list()`. Returns the unsubscriber. */
  onChanged(listener: (shared: SharedPlaces) => void): () => void
  /** Ask the paired machines now, and each time one is reached. */
  start(): void
  stop(): void
  /** Introductions to and from the paired machines, where this machine serves them. */
  introductions?: Introductions
}

/** A record that the owner wrote on this machine, which this machine tells the others. */
type Written = { kind: SharedPlaceRecordKind; id: string; at: number; name: string | null }
type Kept = { own: SharedPlaceList | null; learned: SharedPlaces; written: Written[] }

/** The most records that this machine keeps telling the others. */
const MAX_WRITTEN = 256

export function createSharedPlacesService(options: SharedPlacesServiceOptions): SharedPlacesService {
  const now = options.now ?? Date.now
  const listeners = new Set<(shared: SharedPlaces) => void>()
  const file = () => join(options.dataDir(), SHARED_PLACES_FILE)
  let kept: Kept = { own: null, learned: { lists: [], records: [] }, written: [] }
  // The paired machines that hold each record written here, by record: learned
  // from what each answers, so it is not kept across a restart.
  const held = new Map<string, Set<string>>()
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

  /** Act on each record that is newer in `next` than in `before`. */
  function actOnNew(before: SharedPlaces, next: SharedPlaces): void {
    const known = new Map(before.records.map((entry) => [keyOf(entry), entry.at]))
    for (const entry of next.records) {
      if ((known.get(keyOf(entry)) ?? 0) >= entry.at) continue
      try {
        options.act?.(entry)
      } catch (error) {
        options.log?.(`A ${entry.kind} record could not be acted on: ${message(error)}`)
      }
    }
  }

  /** Note that a machine holds each written record that its answer holds; true when that is news. */
  function noteHeld(peerId: string, records: readonly SharedPlaceRecord[]): boolean {
    let changed = false
    for (const written of kept.written) {
      if (!records.some((entry) => keyOf(entry) === keyOf(written) && entry.at >= written.at)) continue
      const holders = held.get(keyOf(written)) ?? new Set<string>()
      if (holders.has(peerId)) continue
      held.set(keyOf(written), holders.add(peerId))
      changed = true
    }
    return changed
  }

  function hear(answer: unknown, peerId?: string): Promise<void> {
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
      const nowHeld = peerId !== undefined && noteHeld(peerId, others.records)
      if (JSON.stringify(learned) === JSON.stringify(current.learned)) {
        if (nowHeld) emit()
        return
      }
      await write({ ...current, learned })
      actOnNew(current.learned, learned)
      emit()
    })
  }

  async function askOne(peer: SharedPlacesPeer, reach: SharedPlacesPeers): Promise<void> {
    // A machine where this one is not the owner's own refuses the list: nothing to ask.
    if (!tailnetDeviceIsOwners(peer.scopes)) return
    try {
      const answer = await reach.ask(peer.id, async (client) =>
        // A BuildDog from before the shared list knows nothing to share.
        client.supports(STUDIO_SHARED_PLACES_CAPABILITY) ? client.request('places.list', {}) : null,
      )
      if (answer) await hear(answer, peer.id)
      // What the owner wrote here and the machine does not hold yet, it is told now.
      for (const written of kept.written) if (!held.get(keyOf(written))?.has(peer.id)) await tell(peer, reach, written)
    } catch (error) {
      // Away, or refused: what was heard before stands until it answers again.
      options.log?.(`Could not ask ${peer.machineName} for its places: ${message(error)}`)
    }
  }

  /** Tell one machine a record written here; it holds the record once it answers. */
  async function tell(peer: SharedPlacesPeer, reach: SharedPlacesPeers, written: Written): Promise<void> {
    const answered = await reach.ask(peer.id, async (client) =>
      client.supports(STUDIO_SHARED_PLACES_CAPABILITY)
        ? client.request('places.record', {
            commandId: randomUUID(),
            kind: written.kind,
            id: written.id,
            at: written.at,
          })
        : null,
    )
    // It holds the record only when its answer does: a machine whose clock is
    // far behind drops it as dated ahead, and is told again when next reached.
    if (answered && noteHeld(peer.id, readSharedPlaces(answered).records)) emit()
  }

  function record(
    kind: SharedPlaceRecordKind,
    id: string,
    given: { spread: boolean; at?: number; name?: string },
  ): Promise<SharedPlaces> {
    let written: Written | null = null
    return inTurn(async () => {
      const at = given.at ?? now()
      // A time far ahead of this clock would beat every record after it.
      if (at > now() + SHARED_PLACES_CLOCK_SKEW_MS) return
      const entry = readSharedPlaceRecord({ kind, id, at, by: options.environmentId() })
      if (!entry) return
      const current = kept
      const learned = mergeSharedPlaces(current.learned, { lists: [], records: [entry] })
      if (given.spread) written = { kind, id, at, name: given.name ?? null }
      const next = written
        ? [...current.written.filter((other) => keyOf(other) !== keyOf(entry)), written].slice(-MAX_WRITTEN)
        : current.written
      if (JSON.stringify(learned) === JSON.stringify(current.learned) && next === current.written) return
      held.delete(keyOf(entry))
      await write({ ...current, learned, written: next })
      actOnNew(current.learned, learned)
      emit()
    })
      .then(async () => {
        // Every machine that can be reached now is told at once; the rest when each is next reached.
        const reach = options.peers?.()
        const told = written
        if (!reach || !told) return
        await Promise.all(
          reach
            .list()
            .filter((peer) => tailnetDeviceIsOwners(peer.scopes))
            .map((peer) =>
              tell(peer, reach, told).catch((error: unknown) =>
                options.log?.(`Could not tell ${peer.machineName} of a ${told.kind}: ${message(error)}`),
              ),
            ),
        )
      })
      .then(list)
  }

  function revokes(): SharedPlaceRevoke[] {
    const peers = (options.peers?.()?.list() ?? []).filter((peer) => tailnetDeviceIsOwners(peer.scopes))
    return kept.written
      .filter((written) => written.kind === 'revoke')
      .map((written) => ({
        id: written.id,
        name: written.name ?? written.id,
        at: written.at,
        machines: peers.map((peer) => ({
          name: peer.machineName,
          held: held.get(keyOf(written))?.has(peer.id) ?? false,
        })),
      }))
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
    record,
    revokes,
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

function keyOf(entry: Pick<SharedPlaceRecord, 'kind' | 'id'>): string {
  return `${entry.kind}:${entry.id}`
}

/** The records written here, as the cache kept them: what does not read is dropped. */
function readWritten(value: unknown): Written[] {
  if (!Array.isArray(value)) return []
  return value.slice(-MAX_WRITTEN).flatMap((entry: unknown) => {
    const read = readSharedPlaceRecord({ ...(entry as object), by: 'self' })
    if (!read) return []
    const name = (entry as { name?: unknown }).name
    return [{ kind: read.kind, id: read.id, at: read.at, name: typeof name === 'string' ? name.slice(0, 200) : null }]
  })
}

/** The cache as any build wrote it: what does not read is dropped, and a list that is not this machine's is not its own. */
function parseKept(text: string | null, self: EnvironmentId): Kept {
  const empty: Kept = { own: null, learned: { lists: [], records: [] }, written: [] }
  if (text === null) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return empty
  }
  if (typeof parsed !== 'object' || parsed === null) return empty
  const value = parsed as { own?: unknown; learned?: unknown; written?: unknown }
  const own = value.own ? readSharedPlaceList(value.own) : null
  const learned = readSharedPlaces(value.learned)
  return {
    own: own && own.addedBy === self ? own : null,
    learned: mergeSharedPlaces({ ...learned, lists: learned.lists.filter((entry) => entry.addedBy !== self) }),
    written: readWritten(value.written),
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
