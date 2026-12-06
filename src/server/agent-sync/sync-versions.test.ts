import assert from 'node:assert/strict'
import { test } from 'vitest'

import { AGENT_SYNC_MAX_LINEAGE, type AgentSyncVersion } from '../../../packages/studio-protocol/src/agent-sync'
import { checksumOf, keptVersion, nextVersion, relateVersions, takenVersion } from './sync-versions'

// The parent chain: how one machine's version of a file stands against
// another's, by checksum and the checksums before it.

const sum = (text: string) => checksumOf(Buffer.from(text, 'utf8'))

/** Versions made one after another on one machine, from a list of texts. */
function chain(texts: string[], machine = 'mac-mini'): AgentSyncVersion[] {
  const versions: AgentSyncVersion[] = []
  for (const [index, text] of texts.entries())
    versions.push(nextVersion(versions.at(-1) ?? null, sum(text), machine, index + 1))
  return versions
}

test('a checksum is the SHA-256 of the bytes', () => {
  assert.equal(sum(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(checksumOf('a'), sum('a'))
})

test('a new version records the one it replaced as its parent, and the ones before that', () => {
  const [first, second, third] = chain(['one', 'two', 'three'])
  assert.equal(first!.parent, null)
  assert.deepEqual(first!.lineage, [])
  assert.equal(second!.parent, sum('one'))
  assert.deepEqual(third!.lineage, [sum('two'), sum('one')])
  assert.equal(third!.machine, 'mac-mini')
  assert.equal(third!.at, 3)
})

test('the same checksum is the same version, whoever made it', () => {
  const [mine] = chain(['same'], 'mac-mini')
  const [theirs] = chain(['same'], 'build-box')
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
  const mine = nextVersion(base!, sum('mine'), 'mac-mini', 2)
  const theirs = nextVersion(base!, sum('theirs'), 'build-box', 2)
  assert.equal(relateVersions(mine, theirs), 'conflict')
  assert.equal(relateVersions(theirs, mine), 'conflict')
  // Two first versions of different text have no common parent and conflict too.
  const [a] = chain(['a'], 'mac-mini')
  const [b] = chain(['b'], 'build-box')
  assert.equal(relateVersions(a!, b!), 'conflict')
})

test('a machine with no version takes any other’s as newer', () => {
  const [theirs] = chain(['theirs'])
  assert.equal(relateVersions(null, theirs!), 'newer')
})

test('the lineage is bounded, and a machine further behind than it reads as a conflict', () => {
  const versions = chain(Array.from({ length: AGENT_SYNC_MAX_LINEAGE + 3 }, (_, index) => `v${index}`))
  const last = versions.at(-1)!
  assert.equal(last.lineage.length, AGENT_SYNC_MAX_LINEAGE)
  assert.equal(relateVersions(versions[0]!, last), 'conflict')
  assert.equal(relateVersions(versions[3]!, last), 'newer')
})

test('a text that comes back is not its own ancestor', () => {
  const versions = chain(['x', 'y', 'x'])
  assert.deepEqual(versions[2]!.lineage, [sum('y')])
  assert.equal(relateVersions(versions[0]!, versions[2]!), 'equal')
})

test('settling a conflict makes a version both sides, and machines behind either, take as an update', () => {
  const [base] = chain(['base'])
  const mine = nextVersion(base!, sum('mine'), 'mac-mini', 2)
  const theirs = nextVersion(base!, sum('theirs'), 'build-box', 2)

  // Keeping this machine's text: a new version whose parent is theirs.
  const kept = keptVersion(mine, theirs, 'mac-mini', 3)
  assert.equal(kept.checksum, mine.checksum)
  assert.equal(kept.parent, theirs.checksum)
  assert.equal(relateVersions(theirs, kept), 'newer')
  assert.equal(relateVersions(base!, kept), 'newer')
  assert.equal(relateVersions(mine, kept), 'equal')

  // Taking theirs: their version, with this machine's old one behind it too.
  const taken = takenVersion(mine, theirs)
  assert.equal(taken.checksum, theirs.checksum)
  assert.equal(relateVersions(theirs, taken), 'equal')
  const third = mine // a machine still on this machine's old version
  assert.equal(relateVersions(third, taken), 'newer')

  // A plain update is taken as it is.
  const update = nextVersion(mine, sum('later'), 'build-box', 4)
  assert.deepEqual(takenVersion(mine, update), update)
})
