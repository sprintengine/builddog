import assert from 'node:assert/strict'
import { test } from 'vitest'

import { AGENT_SYNC_MAX_LINEAGE, type AgentSyncVersion } from '../../../packages/studio-protocol/src/agent-sync'
import {
  alignedVersion,
  checksumOf,
  newVersionId,
  nextVersion,
  relateVersions,
  settledVersion,
  settleWith,
  takenVersion,
  takesOver,
} from './sync-versions'

// The parent chain: how one machine's version of a file stands against
// another's, by the ids of the versions before it, and by checksum for the
// text itself.

const sum = (text: string) => checksumOf(Buffer.from(text, 'utf8'))

/** A version as it is once another machine has held it too. */
const shared = (version: AgentSyncVersion): AgentSyncVersion => ({ ...version, shared: true })

/** Versions made one after another on one machine, from a list of texts. */
function chain(texts: string[], from: AgentSyncVersion | null = null): AgentSyncVersion[] {
  const versions: AgentSyncVersion[] = []
  for (const [index, text] of texts.entries()) versions.push(nextVersion(versions.at(-1) ?? from, sum(text), index + 1))
  return versions
}

const ids = (version: AgentSyncVersion) => version.lineage.map((ancestor) => ancestor.id)

test('a checksum is the SHA-256 of the bytes, and a version id is 32 hex digits of its own', () => {
  assert.equal(sum(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(checksumOf('a'), sum('a'))
  assert.match(newVersionId(), /^[0-9a-f]{32}$/)
  assert.notEqual(newVersionId(), newVersionId())
})

test('a new version records the one it replaced as its parent, and the ones before that', () => {
  const [first, second, third] = chain(['one', 'two', 'three'])
  assert.deepEqual(first!.lineage, [])
  assert.deepEqual(second!.lineage, [{ id: first!.id, checksum: sum('one') }])
  assert.deepEqual(ids(third!), [second!.id, first!.id])
  assert.equal(third!.at, 3)
})

test('the same text is equal, whatever ids the two machines gave it', () => {
  const [mine] = chain(['same'])
  const [theirs] = chain(['same'])
  assert.notEqual(mine!.id, theirs!.id)
  assert.equal(relateVersions(mine!, theirs!), 'equal')
})

test('a version that descends from this machine’s is newer, however many steps ahead', () => {
  const versions = chain(['one', 'two', 'three', 'four'])
  assert.equal(relateVersions(versions[0]!, versions[1]!), 'newer')
  assert.equal(relateVersions(versions[0]!, versions[3]!), 'newer')
})

test('a version this machine has moved past is older', () => {
  const versions = chain(['one', 'two', 'three'])
  assert.equal(relateVersions(versions[2]!, versions[0]!), 'older')
  assert.equal(relateVersions(versions[2]!, versions[1]!), 'older')
})

test('two machines that changed the file from the same parent are in conflict', () => {
  const [base] = chain(['base'])
  const mine = nextVersion(base!, sum('mine'), 2)
  const theirs = nextVersion(base!, sum('theirs'), 2)
  assert.equal(relateVersions(mine, theirs), 'conflict')
  assert.equal(relateVersions(theirs, mine), 'conflict')
  // Two first versions of different text have no common parent and conflict too.
  const [a] = chain(['a'])
  const [b] = chain(['b'])
  assert.equal(relateVersions(a!, b!), 'conflict')
})

test('a machine with no version takes any other’s as newer', () => {
  const [theirs] = chain(['theirs'])
  assert.equal(relateVersions(null, theirs!), 'newer')
})

test('a first version whose text another machine has moved past is behind it', () => {
  // B turned sync on with the text A had two edits ago.
  const onA = chain(['old', 'middle', 'now'])
  const [onB] = chain(['old'])
  assert.equal(relateVersions(onB!, onA[2]!), 'newer')
  assert.equal(relateVersions(onA[2]!, onB!), 'older')
  // Once B has a history of its own, the text alone says nothing.
  const [, edited] = chain(['old', 'b edit'])
  assert.equal(relateVersions(edited!, onA[2]!), 'conflict')
})

test('the lineage is bounded, and a machine further behind than it reads as a conflict', () => {
  const versions = chain(Array.from({ length: AGENT_SYNC_MAX_LINEAGE + 3 }, (_, index) => `v${index}`))
  const last = versions.at(-1)!
  assert.equal(last.lineage.length, AGENT_SYNC_MAX_LINEAGE)
  assert.equal(relateVersions(versions[1]!, last), 'conflict')
  assert.equal(relateVersions(versions[3]!, last), 'newer')
})

test('a file that goes back to an earlier text is a newer version, on both machines', () => {
  // A goes X, Y, then back to X; B took Y.
  const [x, y, xAgain] = chain(['x', 'y', 'x'])
  const onB = takenVersion(x!, y!, 2)
  // Taken as it is, and shared now that two machines hold it.
  assert.deepEqual(onB, { ...y!, shared: true })
  assert.notEqual(xAgain!.id, x!.id)
  assert.equal(relateVersions(onB, xAgain!), 'newer')
  assert.equal(relateVersions(xAgain!, onB), 'older')
})

test('a newer version always takes over, and an older or equal one never does', () => {
  const [first, second] = chain(['one', 'two'])
  assert.equal(takesOver(first!, second!), true)
  assert.equal(takesOver(second!, first!), false)
  assert.equal(takesOver(second!, second!), false)
  assert.equal(takesOver(null, first!), true)
})

test('two changes made beside each other are a conflict on both machines, however far apart in time', () => {
  const base = shared(chain(['base'])[0]!)
  const earlier = nextVersion(base!, sum('earlier'), 2)
  const later = nextVersion(base!, sum('later'), 9_999)
  assert.equal(settleWith(earlier, later), 'conflict')
  assert.equal(settleWith(later, earlier), 'conflict')
  assert.equal(takesOver(earlier, later), false)
  assert.equal(takesOver(later, earlier), false)
})

test('two first versions that differ wait for the person to choose the source, whichever was made first', () => {
  const older = nextVersion(null, sum('older'), 1)
  const newer = nextVersion(null, sum('newer'), 9)
  assert.equal(settleWith(older, newer), 'choose')
  assert.equal(settleWith(newer, older), 'choose')
  // The same text needs no choice.
  assert.equal(settleWith(older, nextVersion(null, sum('older'), 5)), 'keep')
})

test('an edit made while the choice waits leaves it waiting: a lineage of its own is not a shared version', () => {
  const [onA, editedOnA] = chain(['from a', 'from a, edited'])
  const onB = nextVersion(null, sum('from b'), 3)
  assert.equal(editedOnA!.shared, undefined)
  assert.equal(settleWith(editedOnA!, onB), 'choose')
  assert.equal(settleWith(onB, editedOnA!), 'choose')
  assert.equal(settleWith(onA!, onB), 'choose')
})

test('a machine that joins takes the setup of the machines that already sync, however late or often it edited', () => {
  const [fleet] = chain(['fleet'])
  const edited = nextVersion(shared(fleet!), sum('edited'), 2)
  // An edit of a shared version is shared too.
  assert.equal(edited.shared, true)
  const joining = nextVersion(null, sum('joining'), 9_999)
  assert.equal(settleWith(joining, edited), 'take')
  assert.equal(settleWith(edited, joining), 'keep')
  assert.equal(settleWith(null, edited), 'take')
  // A machine that edited after it turned sync on, and never shared, still joins.
  const [, joinedAndEdited] = chain(['joining', 'joining, edited'])
  assert.equal(settleWith(joinedAndEdited!, edited), 'take')
  assert.equal(settleWith(edited, joinedAndEdited!), 'keep')
})

test('a version is shared once it is taken, found the same, or settled, and an older build sends none', () => {
  const [mine] = chain(['text'])
  const theirs = nextVersion(null, sum('text'), 2)
  assert.equal(alignedVersion(mine!, theirs)?.shared, true)
  assert.equal(takenVersion(null, mine!, 3).shared, true)
  assert.equal(settledVersion(mine!, nextVersion(null, sum('other'), 1), 4).shared, true)
  // Once shared and given the other's name, there is nothing left to record.
  const aligned = alignedVersion(mine!, theirs)!
  assert.equal(alignedVersion(aligned, theirs), null)
})

test('the answer to a choice or a conflict descends from both sides, so either side takes it as an update', () => {
  const [base] = chain(['base'])
  const onA = nextVersion(base!, sum('a'), 2)
  const onB = nextVersion(base!, sum('b'), 3)
  const keptA = settledVersion(onA, onB, 4)
  assert.equal(keptA.checksum, onA.checksum)
  assert.equal(settleWith(onB, keptA), 'take')
  assert.equal(relateVersions(onA, keptA), 'equal')
  assert.equal(settleWith(keptA, onB), 'keep')
  // The same for two first versions: a machine that meets either one later takes the answer.
  const firstA = nextVersion(null, sum('a'), 1)
  const firstB = nextVersion(null, sum('b'), 1)
  const keptB = settledVersion(firstB, firstA, 2)
  assert.equal(settleWith(firstA, keptB), 'take')
  assert.equal(settleWith(firstB, keptB), 'keep')
})

test('taking the other side of a conflict is a new version that descends from both', () => {
  const base = shared(chain(['base'])[0]!)
  const mine = nextVersion(base!, sum('mine'), 2)
  const theirs = nextVersion(base!, sum('theirs'), 2)
  const taken = takenVersion(mine, theirs, 3)
  assert.equal(taken.checksum, theirs.checksum)
  assert.notEqual(taken.id, theirs.id)
  assert.equal(relateVersions(theirs, taken), 'equal')
  assert.equal(relateVersions(mine, taken), 'newer')
  // A plain update is taken as it is.
  const update = nextVersion(mine, sum('later'), 4)
  assert.deepEqual(takenVersion(mine, update, 5), shared(update))
})

test('once one side takes the other, neither machine takes anything back', () => {
  const [base] = chain(['base'])
  const onA = nextVersion(base!, sum('a'), 2)
  const onB = nextVersion(base!, sum('b'), 3)
  const aTookB = takenVersion(onA, onB, 4)
  assert.equal(relateVersions(onB, aTookB), 'equal')
  assert.equal(takesOver(onB, aTookB), false)
  assert.equal(takesOver(aTookB, onB), false)
})

test('two machines with the same text record each other’s id, and what either does next descends from both', () => {
  const [onA] = chain(['same'])
  const [, onB] = chain(['before', 'same'])
  const alignedB = alignedVersion(onB!, onA!)
  assert.ok(alignedB)
  assert.equal(alignedB.id, onB!.id)
  assert.deepEqual(alignedB.aliases, [onA!.id])
  // Once is enough.
  assert.equal(alignedVersion(alignedB, onA!), null)
  // Only B has recorded it, and still A's next edit is an update for B, and B's for A.
  const editOnA = nextVersion(onA!, sum('a edit'), 5)
  assert.equal(relateVersions(alignedB, editOnA), 'newer')
  assert.equal(relateVersions(editOnA, alignedB), 'older')
  const editOnB = nextVersion(alignedB, sum('b edit'), 5)
  assert.equal(relateVersions(onA!, editOnB), 'newer')
  // Without it, B, which has a history of its own, could not tell.
  assert.equal(relateVersions(onB!, editOnA), 'conflict')
  // Different text is never aligned.
  const [other] = chain(['other'])
  assert.equal(alignedVersion(onA!, other!), null)
})

test('a version that came after another of the same text is taken whole, not given a second name', () => {
  const [x, y, xAgain] = chain(['x', 'y', 'x'])
  // A machine still on the first version meets the revert: it takes the revert.
  assert.deepEqual(alignedVersion(x!, xAgain!), shared(xAgain!))
  // The machine with the revert meets the first version: nothing changes but that the text is shared.
  assert.deepEqual(alignedVersion(xAgain!, x!), shared(xAgain!))
  assert.equal(alignedVersion(shared(xAgain!), x!), null)
  // And the edit in between stays behind it, on every machine.
  assert.equal(relateVersions(xAgain!, y!), 'older')
})

test('other names count toward no bound, and keep the versions before them', () => {
  const [root] = chain(['same'])
  let named = root!
  for (let index = 0; index < AGENT_SYNC_MAX_LINEAGE; index += 1)
    named = alignedVersion(named, nextVersion(null, sum('same'), 1)) ?? named
  assert.equal(named.aliases.length, AGENT_SYNC_MAX_LINEAGE)
  const after = chain(['one', 'two'], named)
  assert.equal(after[1]!.lineage.length, 2)
  assert.equal(after[1]!.lineage[1]!.id, named.id)
  // A machine known by one of those names takes what followed as an update.
  const other = { ...nextVersion(null, sum('same'), 1), id: named.aliases[0]! }
  assert.equal(relateVersions(other, after[1]!), 'newer')
})
