import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import type { SharedPlaceRecord, SharedPlaces } from '../../../packages/studio-protocol/src/places'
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

/** Paired machines that answer `places.list` with what each holds, and keep what `places.record` tells them. */
function machines(names: string[], away: Set<string>) {
  const holds = new Map(names.map((name) => [name, [] as SharedPlaceRecord[]]))
  let reached: ((id: string) => void) | null = null
  const peers: SharedPlacesPeers = {
    list: () => names.map((id) => ({ id, machineName: id, scopes: ['machine:operate'] })),
    async ask(id, work) {
      if (away.has(id)) throw new Error('away')
      return work({
        supports: () => true,
        request: (async (method: string, params: { kind: 'revoke' | 'forget'; id: string; at: number }) => {
          if (method === 'places.record') holds.get(id)!.push({ ...params, by: id })
          return { lists: [], records: holds.get(id)! }
        }) as never,
      })
    },
    onReached(listener) {
      reached = listener
      return () => undefined
    },
  }
  return { peers, holds, reach: (id: string) => reached?.(id) }
}

test('a revoke written here is acted on, told to every machine that is on, and the rest when each is reached', async () => {
  const away = new Set(['linux-server'])
  const mesh = machines(['build-box', 'linux-server'], away)
  const acted: SharedPlaceRecord[] = []
  const places = createSharedPlacesService({
    dataDir: () => temporary(),
    environmentId: () => LAPTOP,
    peers: () => mesh.peers,
    act: (record) => acted.push(record),
    now: () => 5000,
  })
  places.start()
  await places.record('revoke', 'nPhone1', { spread: true, name: 'android-phone' })
  assert.deepEqual(acted, [{ kind: 'revoke', id: 'nPhone1', at: 5000, by: LAPTOP }])
  assert.deepEqual(mesh.holds.get('build-box')?.[0]?.at, 5000, 'told with the time it was written')
  assert.deepEqual(places.revokes(), [
    {
      id: 'nPhone1',
      name: 'android-phone',
      at: 5000,
      machines: [
        { name: 'build-box', held: true },
        { name: 'linux-server', held: false },
      ],
    },
  ])

  away.clear()
  mesh.reach('linux-server')
  await places.askPeers('linux-server')
  assert.deepEqual(
    places.revokes()[0]?.machines.map((machine) => machine.held),
    [true, true],
  )
  assert.equal(acted.length, 1, 'acted on once')
})

test('a record first heard from another machine is acted on once', async () => {
  const mesh = machines(['desk'], new Set())
  mesh.holds.get('desk')!.push({ kind: 'forget', id: BUILD_BOX, at: 900, by: DESK })
  const acted: string[] = []
  const places = createSharedPlacesService({
    dataDir: () => temporary(),
    environmentId: () => LAPTOP,
    peers: () => mesh.peers,
    act: (record) => acted.push(`${record.kind}:${record.id}`),
    now: () => 1000,
  })
  await places.askPeers()
  await places.askPeers()
  assert.deepEqual(acted, [`forget:${BUILD_BOX}`])
  assert.deepEqual(mesh.holds.get('desk')?.length, 1, 'a record heard from elsewhere is not told back')
})

test('a machine that answers without keeping the record is still waiting, and is told again when it is next reached', async () => {
  const mesh = machines(['linux-server'], new Set())
  // Its clock is far behind, so it drops the record as dated ahead, and answers its list without it.
  let keeps = false
  const peers: SharedPlacesPeers = {
    ...mesh.peers,
    ask: (id, work) =>
      mesh.peers.ask(id, async (client) =>
        work({
          ...client,
          request: (async (method: string, params: never) => {
            const answer = await client.request(method as never, params)
            if (!keeps) mesh.holds.get(id)!.length = 0
            return keeps ? answer : { lists: [], records: [] }
          }) as never,
        }),
      ),
  }
  const places = createSharedPlacesService({
    dataDir: () => temporary(),
    environmentId: () => LAPTOP,
    peers: () => peers,
    now: () => 5000,
  })
  await places.record('revoke', 'nPhone1', { spread: true, name: 'android-phone' })
  assert.deepEqual(places.revokes()[0]?.machines, [{ name: 'linux-server', held: false }])

  keeps = true
  await places.askPeers('linux-server')
  assert.deepEqual(places.revokes()[0]?.machines, [{ name: 'linux-server', held: true }])
})
