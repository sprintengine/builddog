import { createHash } from 'node:crypto'

import { AGENT_SYNC_MAX_LINEAGE, type AgentSyncVersion } from '../../../packages/studio-protocol/src/agent-sync'

// How one machine's version of an item stands against another's. A version is
// named by the checksum of the file's bytes, so two machines that hold the
// same text hold the same version, whoever made it. Each version carries the
// checksums before it (its lineage, parent first), and that is all the
// history kept: no older text is stored, and nothing can be restored.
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

/**
 * How another machine's version stands against this machine's:
 * - `equal`: the same file;
 * - `older`: this machine already moved past it;
 * - `newer`: it descends from this machine's version, so this machine has an update;
 * - `conflict`: both changed from the same point, or this machine is too far behind to tell.
 *
 * A machine with no version yet (it has never had the file) takes any other's
 * as newer.
 */
export function relateVersions(
  mine: AgentSyncVersion | null,
  theirs: AgentSyncVersion,
): 'equal' | 'older' | 'newer' | 'conflict' {
  if (!mine) return 'newer'
  if (theirs.checksum === mine.checksum) return 'equal'
  if (mine.lineage.includes(theirs.checksum)) return 'older'
  if (theirs.lineage.includes(mine.checksum)) return 'newer'
  return 'conflict'
}

/** The checksums of several lineages as one, each once, in order, without `except`, at most the bound. */
function mergeLineage(lists: ReadonlyArray<ReadonlyArray<string>>, except?: string): string[] {
  const merged: string[] = []
  for (const list of lists)
    for (const checksum of list) {
      if (checksum === except || merged.includes(checksum)) continue
      merged.push(checksum)
      if (merged.length === AGENT_SYNC_MAX_LINEAGE) return merged
    }
  return merged
}

/** The version a changed file makes: it replaced `previous`, which goes to the front of its lineage. */
export function nextVersion(
  previous: AgentSyncVersion | null,
  checksum: string,
  machine: string,
  at: number,
): AgentSyncVersion {
  if (!previous) return { checksum, parent: null, lineage: [], machine, at }
  return {
    checksum,
    parent: previous.checksum,
    lineage: mergeLineage([[previous.checksum], previous.lineage], checksum),
    machine,
    at,
  }
}

/**
 * The version this machine holds once it took another machine's. A plain
 * update is that version as it is. Taking one side of a conflict keeps the
 * other side's lineage too, so a third machine still on this machine's old
 * version sees the result as an update rather than as another conflict.
 */
export function takenVersion(local: AgentSyncVersion | null, incoming: AgentSyncVersion): AgentSyncVersion {
  if (!local || relateVersions(local, incoming) !== 'conflict') return incoming
  return {
    ...incoming,
    lineage: mergeLineage([incoming.lineage, [local.checksum], local.lineage], incoming.checksum),
  }
}

/**
 * The version a conflict settled in this machine's favour makes: this
 * machine's text again, as a new version whose parent is the other machine's,
 * so that machine (and every one behind either side) takes it as a plain
 * update.
 */
export function keptVersion(
  local: AgentSyncVersion,
  incoming: AgentSyncVersion,
  machine: string,
  at: number,
): AgentSyncVersion {
  return {
    checksum: local.checksum,
    parent: incoming.checksum,
    lineage: mergeLineage([[incoming.checksum], incoming.lineage, local.lineage], local.checksum),
    machine,
    at,
  }
}
