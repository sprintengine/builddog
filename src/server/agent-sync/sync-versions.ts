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
// and that is all the history kept: no older text is stored, and nothing can
// be restored.
//
// The owner's design named a version's checksum and its parent. The parent
// alone tells only one step: a machine that missed two edits while it slept
// could not tell an update from a conflict. So the advertised version carries
// a bounded lineage as well; a machine further behind than the bound reads as
// a conflict, which is never applied without the person.

/** The SHA-256 of a file's bytes, in hex. */
export function checksumOf(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** A new version's id. */
export function newVersionId(): string {
  return randomBytes(16).toString('hex')
}

/** The version and every other name for it, as ancestors of whatever follows it. */
function asAncestors(version: AgentSyncVersion): AgentSyncAncestor[] {
  return [version.id, ...version.aliases].map((id) => ({ id, checksum: version.checksum }))
}

function namesOf(version: AgentSyncVersion): Set<string> {
  return new Set([version.id, ...version.aliases])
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
  const theirNames = namesOf(theirs)
  if (mine.lineage.some((ancestor) => theirNames.has(ancestor.id))) return 'older'
  const myNames = namesOf(mine)
  if (theirs.lineage.some((ancestor) => myNames.has(ancestor.id))) return 'newer'
  if (mine.lineage.length === 0 && theirs.lineage.some((ancestor) => ancestor.checksum === mine.checksum))
    return 'newer'
  if (theirs.lineage.length === 0 && mine.lineage.some((ancestor) => ancestor.checksum === theirs.checksum))
    return 'older'
  return 'conflict'
}

/** Several lineages as one, each version once, in order, without `except`, at most the bound. */
function mergeLineage(lists: ReadonlyArray<ReadonlyArray<AgentSyncAncestor>>, except: string): AgentSyncAncestor[] {
  const merged: AgentSyncAncestor[] = []
  for (const list of lists)
    for (const ancestor of list) {
      if (ancestor.id === except || merged.some((known) => known.id === ancestor.id)) continue
      merged.push(ancestor)
      if (merged.length === AGENT_SYNC_MAX_LINEAGE) return merged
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
  return { id, checksum, lineage: mergeLineage([asAncestors(previous), previous.lineage], id), aliases: [], at }
}

/**
 * The version this machine holds once it took another machine's. A plain
 * update is that version as it is. Taking the other side of a conflict is a
 * new version that descends from both sides, so a machine still on either
 * one takes it as an update. Were it the other machine's version as it is, a
 * conflict settled each way on the two machines would swap their files and
 * leave each one looking older than the other.
 */
export function takenVersion(
  local: AgentSyncVersion | null,
  incoming: AgentSyncVersion,
  at: number,
  id: string = newVersionId(),
): AgentSyncVersion {
  if (!local || relateVersions(local, incoming) !== 'conflict') return incoming
  return {
    id,
    checksum: incoming.checksum,
    lineage: mergeLineage([asAncestors(incoming), asAncestors(local), incoming.lineage, local.lineage], id),
    aliases: [],
    at,
  }
}

/**
 * The version a conflict settled in this machine's favour makes: this
 * machine's text again, as a new version that descends from both sides, so
 * the other machine (and every one behind either side) takes it as a plain
 * update.
 */
export function keptVersion(
  local: AgentSyncVersion,
  incoming: AgentSyncVersion,
  at: number,
  id: string = newVersionId(),
): AgentSyncVersion {
  return {
    id,
    checksum: local.checksum,
    lineage: mergeLineage([asAncestors(local), asAncestors(incoming), local.lineage, incoming.lineage], id),
    aliases: [],
    at,
  }
}

/**
 * This machine's version once it found another machine holding the same text
 * under another id: the same version, with the other's names recorded as its
 * own, so whatever the other machine does next descends from it. Null when
 * there is nothing new to record.
 */
export function alignedVersion(mine: AgentSyncVersion, theirs: AgentSyncVersion): AgentSyncVersion | null {
  if (mine.checksum !== theirs.checksum) return null
  const known = namesOf(mine)
  const added = [theirs.id, ...theirs.aliases].filter((id) => !known.has(id))
  if (added.length === 0) return null
  return { ...mine, aliases: [...mine.aliases, ...added].slice(-AGENT_SYNC_MAX_LINEAGE) }
}
