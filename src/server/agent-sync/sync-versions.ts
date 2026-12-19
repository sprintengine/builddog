import { createHash, randomBytes } from 'node:crypto'

import {
  AGENT_SYNC_MAX_LINEAGE,
  type AgentSyncAncestor,
  type AgentSyncVersion,
} from '../../../packages/studio-protocol/src/agent-sync'

// How one machine's version of an item stands against another's.
//
// Each version has an id of its own, made when the version is, so a file that
// goes back to an earlier text is a new version and not the old one again.
// The checksum says what the text is: two versions with the same checksum
// hold the same text, whatever their ids. Two machines that find they hold
// the same text each record the other's id as another name for their own
// version (`alignedVersion`), so whatever either does next descends from
// both. Each version carries the ones before it (its lineage, parent first),
// and that is all the history kept. No older text is stored, except the files
// that a machine loses to a setup that was changed apart from its own
// (replaced-files.ts).
//
// The owner's design named a version's checksum and its parent. The parent
// alone tells only one step: a machine that missed two edits while it slept
// could not tell an update from a version changed on both machines. So the
// advertised version carries a bounded lineage as well.
//
// How two versions that differ are settled (`settleWith`, owner ruling
// 2026-12-19, which replaced the ruling of 2026-12-13 that the later edit
// wins). Time decides none of it:
// - An update, a version that descends from this machine's, is taken.
// - A machine that joins takes the setup of the machines that already sync.
//   Its own version was never shared with another machine, and theirs was
//   (`shared`). What it loses is kept (replaced-files.ts).
// - Two versions that were never shared, and that differ, are the first
//   meeting of two machines, whatever either edited meanwhile. No one
//   guesses: the person chooses which machine is the source, once.
// - Two shared versions that were both changed from the same point, or that
//   are too far apart to tell, are a conflict. The person keeps one side or
//   the other.
// Whether a version was shared is recorded, not read from its lineage: a
// machine that edits after sync first read it has a lineage of its own, and
// has still shared nothing. A version is shared once it is taken from another
// machine, found the same as another's, or settled with another's, and an
// edit of a shared version is shared too.
// Until the person answers, each machine keeps its own and the item does not
// sync. The answer is a version that descends from both (`settledVersion`), so
// every machine that holds either side takes it as an update.

/** The SHA-256 of a file's bytes, in hex. */
export function checksumOf(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** A new version's id. */
export function newVersionId(): string {
  return randomBytes(16).toString('hex')
}

/** The version as an ancestor of whatever follows it: one entry, with its other names beside its id. */
function asAncestors(version: AgentSyncVersion): AgentSyncAncestor[] {
  const { id, checksum, aliases } = version
  return [aliases.length > 0 ? { id, checksum, aliases: [...aliases] } : { id, checksum }]
}

function namesOf(version: AgentSyncVersion): Set<string> {
  return new Set([version.id, ...version.aliases])
}

/** Whether `later` came after `earlier`: one of the names `earlier` goes by is in `later`'s lineage. */
export function descendsFrom(later: AgentSyncVersion, earlier: AgentSyncVersion): boolean {
  const names = namesOf(earlier)
  return later.lineage.some(
    (ancestor) => names.has(ancestor.id) || (ancestor.aliases ?? []).some((alias) => names.has(alias)),
  )
}

/**
 * How another machine's version stands against this machine's:
 * - `equal`: the same text;
 * - `older`: this machine already moved past it;
 * - `newer`: it descends from this machine's version, so this machine has an update;
 * - `conflict`: both changed from the same point, or this machine is too far behind to tell.
 *
 * A machine with no version yet (it has never had the file) takes any other's
 * as newer. A first version, one that nothing came before on its machine (it
 * was there when sync was turned on), whose text is in the other's lineage is
 * that much behind it: the other is newer, or, the other way round, older.
 */
export function relateVersions(
  mine: AgentSyncVersion | null,
  theirs: AgentSyncVersion,
): 'equal' | 'older' | 'newer' | 'conflict' {
  if (!mine) return 'newer'
  if (theirs.checksum === mine.checksum) return 'equal'
  if (descendsFrom(mine, theirs)) return 'older'
  if (descendsFrom(theirs, mine)) return 'newer'
  if (mine.lineage.length === 0 && theirs.lineage.some((ancestor) => ancestor.checksum === mine.checksum))
    return 'newer'
  if (theirs.lineage.length === 0 && mine.lineage.some((ancestor) => ancestor.checksum === theirs.checksum))
    return 'older'
  return 'conflict'
}

/**
 * Several lineages as one, each version once (with every other name it was
 * given), in order, without `except`, at most the bound. Only versions count
 * toward the bound, not their other names.
 */
function mergeLineage(lists: ReadonlyArray<ReadonlyArray<AgentSyncAncestor>>, except: string): AgentSyncAncestor[] {
  const merged: AgentSyncAncestor[] = []
  for (const list of lists)
    for (const ancestor of list) {
      if (ancestor.id === except) continue
      const known = merged.find((entry) => entry.id === ancestor.id)
      if (known) {
        const aliases = [...new Set([...(known.aliases ?? []), ...(ancestor.aliases ?? [])])]
        if (aliases.length > 0) known.aliases = aliases.slice(-AGENT_SYNC_MAX_LINEAGE)
        continue
      }
      if (merged.length === AGENT_SYNC_MAX_LINEAGE) continue
      merged.push(ancestor.aliases ? { ...ancestor, aliases: [...ancestor.aliases] } : { ...ancestor })
    }
  return merged
}

/** The version a changed file makes: it replaced `previous`, which goes to the front of its lineage. */
export function nextVersion(
  previous: AgentSyncVersion | null,
  checksum: string,
  at: number,
  id: string = newVersionId(),
): AgentSyncVersion {
  if (!previous) return { id, checksum, lineage: [], aliases: [], at }
  // An edit of a version that was shared with another machine is shared too: it follows what the machines held.
  return {
    id,
    checksum,
    lineage: mergeLineage([asAncestors(previous), previous.lineage], id),
    aliases: [],
    at,
    ...(previous.shared ? { shared: true as const } : {}),
  }
}

/**
 * What this machine does with another machine's version of an item:
 * - `take` it: it is an update, or this machine joins with a version that
 *   was never shared and the other's was;
 * - `keep` its own: the same text, already past it, or the other machine is
 *   the one that joins;
 * - `choose`: neither version was ever shared, so this is the first meeting
 *   of the two machines, and the person picks the machine that is the source,
 *   whatever either machine edited meanwhile;
 * - `conflict`: both were shared and then changed apart, and the person
 *   keeps one side.
 */
export type Settling = 'take' | 'keep' | 'choose' | 'conflict'

export function settleWith(mine: AgentSyncVersion | null, theirs: AgentSyncVersion): Settling {
  const relation = relateVersions(mine, theirs)
  if (relation === 'newer') return 'take'
  if (relation !== 'conflict' || !mine) return 'keep'
  if (!mine.shared && !theirs.shared) return 'choose'
  if (!mine.shared) return 'take'
  if (!theirs.shared) return 'keep'
  return 'conflict'
}

/** Whether this machine takes another machine's version over its own without asking the person. */
export function takesOver(mine: AgentSyncVersion | null, theirs: AgentSyncVersion): boolean {
  return settleWith(mine, theirs) === 'take'
}

/**
 * The version that the person's answer makes, on the machine where they gave
 * it: the side they kept, as a new version that descends from both, so that a
 * machine on either side takes it as an update.
 */
export function settledVersion(
  kept: AgentSyncVersion,
  other: AgentSyncVersion,
  at: number,
  id: string = newVersionId(),
): AgentSyncVersion {
  return {
    id,
    checksum: kept.checksum,
    lineage: mergeLineage([asAncestors(kept), asAncestors(other), kept.lineage, other.lineage], id),
    aliases: [],
    at,
    shared: true,
  }
}

/**
 * The version this machine holds once it took another machine's. A plain
 * update is that version as it is. Taking a version that was changed beside
 * this machine's is a new version that descends from both, so a machine
 * still on either one takes it as an update.
 */
export function takenVersion(
  local: AgentSyncVersion | null,
  incoming: AgentSyncVersion,
  at: number,
  id: string = newVersionId(),
): AgentSyncVersion {
  if (!local || relateVersions(local, incoming) !== 'conflict') return { ...incoming, shared: true }
  return settledVersion(incoming, local, at, id)
}

/**
 * This machine's version once it found another machine holding the same text
 * under another id. When the other's came after this machine's (a file that
 * went back to an earlier text), this machine takes it whole: it is where the
 * file stands now, and what came between is behind it. When this machine's
 * came after the other's, nothing changes. Only two versions that neither
 * came after are the same version under two names: the other's names are
 * recorded as this one's, so whatever the other machine does next descends
 * from it. Either way the version is shared now. Null when there is nothing
 * to change.
 */
export function alignedVersion(mine: AgentSyncVersion, theirs: AgentSyncVersion): AgentSyncVersion | null {
  if (mine.checksum !== theirs.checksum) return null
  if (descendsFrom(theirs, mine)) return { ...theirs, shared: true }
  // Two machines hold the same text, so it is shared now, whichever way it got there.
  const shared: AgentSyncVersion = mine.shared ? mine : { ...mine, shared: true }
  if (descendsFrom(mine, theirs)) return shared === mine ? null : shared
  const known = namesOf(mine)
  const added = [theirs.id, ...theirs.aliases].filter((id) => !known.has(id))
  if (added.length === 0) return shared === mine ? null : shared
  return { ...shared, aliases: [...mine.aliases, ...added].slice(-AGENT_SYNC_MAX_LINEAGE) }
}
