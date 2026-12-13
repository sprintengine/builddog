import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import type { SharedPlaces } from '../../../packages/studio-protocol/src/places'
import {
  SHARED_PLACES_FILE,
  createSharedPlacesService,
  type SharedPlacesPeer,
  type SharedPlacesPeers,
} from './shared-places-service'

// The shared list on one machine: its own places as the shell says them, the
// lists it learns from the owner's other machines, and the cache that keeps
// both over a restart.

const LAPTOP = 'env-laptop'
const DESK = 'env-desk'
const BUILD_BOX = 'env-build-box'

const sshBox = { id: BUILD_BOX, kind: 'ssh' as const, name: 'build-box', ssh: 'build-box' }

function service(dataDir: string, options: { peers?: SharedPlacesPeers; clock?: { t: number } } = {}) {
  const clock = options.clock ?? { t: 1000 }
  return createSharedPlacesService({
    dataDir: () => dataDir,
    environmentId: () => LAPTOP,
    ...(options.peers ? { peers: () => options.peers! } : {}),
    now: () => clock.t,
  })
}

function temporary(): string {
  return mkdtempSync(join(tmpdir(), 'shared-places-'))
}

function peersAnswering(
  answers: Record<string, unknown>,
  scopes: Record<string, string[]>,
): SharedPlacesPeers & { asked: string[]; reach(id: string): void } {
  const asked: string[] = []
  let reached: ((id: string) => void) | null = null
  return {
    asked,
    reach: (id) => reached?.(id),
    list: () => Object.keys(scopes).map((id): SharedPlacesPeer => ({ id, machineName: id, scopes: scopes[id]! })),
    async ask(id, work) {
      asked.push(id)
      return work({
        supports: () => answers[id] !== undefined,
        request: (async () => answers[id]) as never,
      })
    },
    onReached(listener) {
      reached = listener
      return () => {
        reached = null
      }
    },
  }
}

test('its own places are kept with the time each was added, and the list moves forward only when it changes', async () => {
  const clock = { t: 1000 }
  const places = service(temporary(), { clock })
  const heard: SharedPlaces[] = []
  places.onChanged((shared) => heard.push(shared))

  await places.setOwn([sshBox])
  assert.deepEqual(places.list().lists, [{ addedBy: LAPTOP, at: 1000, places: [{ ...sshBox, addedAt: 1000 }] }])
  assert.equal(heard.length, 1)

  // The same places again: nothing changes, nothing is pushed.
  clock.t = 2000
  await places.setOwn([sshBox])
  assert.equal(heard.length, 1)

  // A renamed place keeps the time it was added; the list's time moves on.
  clock.t = 3000
  await places.setOwn([{ ...sshBox, name: 'Build box' }])
  assert.deepEqual(places.list().lists[0], {
    addedBy: LAPTOP,
    at: 3000,
    places: [{ ...sshBox, name: 'Build box', addedAt: 1000 }],
  })
  // A clock that went back still moves the list forward.
  clock.t = 10
  await places.setOwn([])
  assert.equal(places.list().lists[0]!.at, 3001)
  assert.equal(heard.length, 3)
})

test('it learns from a paired machine where it is the owner’s own, and never another copy of its own list', async () => {
  const deskAnswer: SharedPlaces = {
    lists: [
      { addedBy: DESK, at: 500, places: [{ ...sshBox, addedAt: 400 }] },
      // A stale copy of this machine's own list, passed on by the desk computer.
      { addedBy: LAPTOP, at: 99_999, places: [] },
    ],
    records: [{ kind: 'forget', id: 'env-old', at: 7, by: 'device-phone' }],
  }
  const peers = peersAnswering(
    { 'pairing-desk': deskAnswer, 'pairing-guest': deskAnswer },
    { 'pairing-desk': ['machine:operate'], 'pairing-guest': ['conversation:read'] },
  )
  const places = service(temporary(), { peers })
  await places.setOwn([])
  await places.askPeers()

  // A pairing where this machine is only a guest is not asked.
  assert.deepEqual(peers.asked, ['pairing-desk'])
  assert.deepEqual(places.list(), {
    lists: [
      { addedBy: DESK, at: 500, places: [{ ...sshBox, addedAt: 400 }] },
      { addedBy: LAPTOP, at: 1000, places: [] },
    ],
    records: [{ kind: 'forget', id: 'env-old', at: 7, by: 'device-phone' }],
  })
})

test('a machine that is reached is asked again, and a newer list of its own replaces the older one', async () => {
  const answers: Record<string, unknown> = {
    'pairing-desk': { lists: [{ addedBy: DESK, at: 500, places: [{ ...sshBox, addedAt: 400 }] }], records: [] },
  }
  const peers = peersAnswering(answers, { 'pairing-desk': ['machine:operate'] })
  const places = service(temporary(), { peers })
  places.start()
  await new Promise((resolve) => setImmediate(resolve))
  await places.whenLoaded()
  assert.equal(places.list().lists[0]!.places.length, 1)

  // The desk computer removed its SSH machine.
  answers['pairing-desk'] = { lists: [{ addedBy: DESK, at: 600, places: [] }], records: [] }
  const changed = new Promise<SharedPlaces>((resolve) => places.onChanged(resolve))
  peers.reach('pairing-desk')
  assert.deepEqual((await changed).lists, [{ addedBy: DESK, at: 600, places: [] }])
  places.stop()
})

test('what it knows survives a restart, and its own list is answered before the shell says it again', async () => {
  const dir = temporary()
  const first = service(dir, {
    peers: peersAnswering(
      { 'pairing-desk': { lists: [{ addedBy: DESK, at: 500, places: [] }], records: [] } },
      { 'pairing-desk': ['machine:operate'] },
    ),
  })
  await first.setOwn([sshBox])
  await first.askPeers()
  const written = JSON.parse(readFileSync(join(dir, SHARED_PLACES_FILE), 'utf8'))
  assert.equal(written.version, 1)
  // No key, token or login is ever part of what is kept.
  assert.doesNotMatch(JSON.stringify(written), /token|key|password/iu)

  const restarted = service(dir)
  // Nothing is answered before the cache has been read.
  assert.deepEqual(restarted.list(), { lists: [], records: [] })
  await restarted.whenLoaded()
  assert.deepEqual(restarted.list(), first.list())
})

test('a machine with nothing from the shell yet answers only what it learned', () => {
  const places = service(temporary())
  assert.deepEqual(places.list(), { lists: [], records: [] })
})

test('a list or a record dated ahead of this clock is not taken, so it cannot beat the true updates after it', async () => {
  const clock = { t: 1_000_000 }
  const answers: Record<string, unknown> = {
    'pairing-desk': {
      lists: [
        // A third machine's list, dated as far ahead as a number goes.
        { addedBy: 'env-third', at: Number.MAX_SAFE_INTEGER, places: [] },
        // One whose place says it was added in the future.
        { addedBy: 'env-fourth', at: 900_000, places: [{ ...sshBox, addedAt: Number.MAX_SAFE_INTEGER }] },
        // A clock a little fast is still taken.
        { addedBy: DESK, at: 1_000_000 + 60_000, places: [] },
      ],
      records: [
        { kind: 'forget', id: BUILD_BOX, at: Number.MAX_SAFE_INTEGER, by: 'device-phone' },
        { kind: 'revoke', id: 'device-old', at: 999_000, by: 'device-phone' },
      ],
    },
  }
  const peers = peersAnswering(answers, { 'pairing-desk': ['machine:operate'] })
  const places = service(temporary(), { peers, clock })
  await places.askPeers()
  assert.deepEqual(places.list(), {
    lists: [{ addedBy: DESK, at: 1_060_000, places: [] }],
    records: [{ kind: 'revoke', id: 'device-old', at: 999_000, by: 'device-phone' }],
  })

  // The third machine's true list, when it comes, is taken.
  answers['pairing-desk'] = { lists: [{ addedBy: 'env-third', at: 1_000_500, places: [] }], records: [] }
  await places.askPeers()
  assert.deepEqual(
    places.list().lists.map((list) => list.addedBy),
    [DESK, 'env-third'],
  )
})
