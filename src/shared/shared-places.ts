import { isEnvironmentId, type EnvironmentId } from '../../packages/studio-protocol/src/environment'
import type {
  SharedPlace,
  SharedPlaceList,
  SharedPlaceRecord,
  SharedPlaces,
} from '../../packages/studio-protocol/src/places'

// Merging the shared list of places (`places.list`): pure, so a desktop's
// server and the phone merge the same way.
//
// Each list has one owner, the machine that added its places, and only that
// machine writes it. Two copies of one owner's list are two ages of the same
// list, so the newer one wins whole: a place that its owner removed goes with
// the older copy. Records are all kept, and for one id the newest one wins.
// The result does not depend on the order in which the copies arrive, so
// every device that has heard the same copies holds the same list.

/** Which of two copies of one owner's list is kept: the newer, and on a tie the one that sorts last, so every device picks the same one. */
function newerList(a: SharedPlaceList, b: SharedPlaceList): SharedPlaceList {
  if (a.at !== b.at) return a.at > b.at ? a : b
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b
}

/** Which of two records of one id is kept: the newer, and on a tie the one that its writer's id sorts last. */
function newerRecord(a: SharedPlaceRecord, b: SharedPlaceRecord): SharedPlaceRecord {
  if (a.at !== b.at) return a.at > b.at ? a : b
  return a.by >= b.by ? a : b
}

/** A record's id in its own kind: a device and a place never share one. */
function recordKey(entry: Pick<SharedPlaceRecord, 'kind' | 'id'>): string {
  return `${entry.kind}:${entry.id}`
}

/**
 * Every copy merged into one shared list: one list for each owner, the
 * newest that was heard, and one record for each id, the newest. Sorted by
 * owner and by record, so two merges of the same copies are equal.
 */
export function mergeSharedPlaces(...copies: readonly SharedPlaces[]): SharedPlaces {
  const lists = new Map<string, SharedPlaceList>()
  const records = new Map<string, SharedPlaceRecord>()
  for (const copy of copies) {
    for (const list of copy.lists) {
      const known = lists.get(list.addedBy)
      lists.set(list.addedBy, known ? newerList(known, list) : list)
    }
    for (const entry of copy.records) {
      const key = recordKey(entry)
      const known = records.get(key)
      records.set(key, known ? newerRecord(known, entry) : entry)
    }
  }
  return {
    lists: [...lists.values()].sort((a, b) => compare(a.addedBy, b.addedBy)),
    records: [...records.entries()].sort(([a], [b]) => compare(a, b)).map(([, entry]) => entry),
  }
}

/**
 * The places that a device shows, from a merged list: each place once,
 * whichever machines list it, and none that a newer forget record hides. Of
 * two machines that list one place, the copy that was added last is shown,
 * and on a tie the one whose machine's id sorts first.
 */
export function sharedPlacesOf(shared: SharedPlaces): SharedPlace[] {
  const forgotten = new Map<string, number>()
  for (const entry of shared.records)
    if (entry.kind === 'forget') forgotten.set(entry.id, Math.max(entry.at, forgotten.get(entry.id) ?? 0))
  const byId = new Map<string, SharedPlace>()
  for (const list of shared.lists)
    for (const entry of list.places) {
      // A place added again after it was forgotten shows again: the newer word wins.
      if ((forgotten.get(entry.id) ?? 0) >= entry.addedAt) continue
      const place: SharedPlace = { ...entry, addedBy: list.addedBy }
      const known = byId.get(entry.id)
      if (
        !known ||
        place.addedAt > known.addedAt ||
        (place.addedAt === known.addedAt && compare(place.addedBy, known.addedBy) < 0)
      )
        byId.set(entry.id, place)
    }
  return [...byId.values()].sort((a, b) => compare(a.name, b.name) || compare(a.id, b.id))
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** The kinds of place that a desktop reaches through the desktop that holds it. */
export const CARRIED_PLACE_KINDS = ['container', 'wsl', 'ssh'] as const
export type CarriedPlaceKind = (typeof CARRIED_PLACE_KINDS)[number]

/**
 * A place that a device learned and reaches through another desktop: a
 * container made by hand, a WSL distribution or an SSH machine, and the
 * desktop that holds it and carries devices to it.
 */
export type LearnedPlace = { id: EnvironmentId; name: string; kind: CarriedPlaceKind; through: EnvironmentId }

/**
 * The places that a merged list names for a desktop to reach through the
 * desktop that holds each: a container made by hand through the desktop that
 * listed it, which holds its record, whether it runs there or on an SSH
 * machine of that desktop's; a WSL distribution through the desktop that runs
 * it (`via`); and an SSH machine through the desktop that listed it (owner
 * ruling 2026-12-18). The places that this desktop holds itself are left out:
 * it reaches those itself.
 */
export function learnedPlacesOf(shared: SharedPlaces, self: EnvironmentId): LearnedPlace[] {
  return sharedPlacesOf(shared).flatMap((place): LearnedPlace[] => {
    if (place.kind === 'tailnet') return []
    const through = place.kind === 'wsl' ? place.via : place.addedBy
    return through === self || place.addedBy === self
      ? []
      : [{ id: place.id, name: place.name, kind: place.kind, through }]
  })
}

/** The learned places as the server sent them to the shell: entries in the shape above, anything else dropped. */
export function readLearnedPlaces(value: unknown): LearnedPlace[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown) => {
    const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null
    if (!record || !isEnvironmentId(record.id) || !isEnvironmentId(record.through)) return []
    if (typeof record.name !== 'string' || !record.name.trim()) return []
    if (!(CARRIED_PLACE_KINDS as readonly unknown[]).includes(record.kind)) return []
    return [
      {
        id: record.id,
        name: record.name.slice(0, 200),
        kind: record.kind as CarriedPlaceKind,
        through: record.through,
      },
    ]
  })
}
