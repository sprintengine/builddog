import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { SharedPlaceList, SharedPlaces } from '../../packages/studio-protocol/src/places'
import { learnedPlacesOf, mergeSharedPlaces, readLearnedPlaces, sharedPlacesOf } from './shared-places'

// The merge of the shared list: one list for each owner, the newest copy
// winning whole; every record kept, the newest for each id winning; and the
// places a device shows, each once, without the forgotten ones.

const DESK = 'env-desk'
const SECOND = 'env-second'
const BUILD_BOX = 'env-build-box'
const CONTAINER = 'env-container'

function deskList(at: number, places: SharedPlaceList['places']): SharedPlaces {
  return { lists: [{ addedBy: DESK, at, places }], records: [] }
}

const sshBox = { id: BUILD_BOX, kind: 'ssh' as const, name: 'build-box', addedAt: 10, ssh: 'build-box' }
const container = { id: CONTAINER, kind: 'container' as const, name: 'Container', addedAt: 10, via: DESK }

test('the newer copy of an owner’s list wins whole, in whichever order the copies arrive', () => {
  const older = deskList(100, [sshBox, container])
  const newer = deskList(200, [sshBox])
  assert.deepEqual(mergeSharedPlaces(older, newer), newer)
  assert.deepEqual(mergeSharedPlaces(newer, older), newer)
  // The container that its owner removed leaves the list.
  assert.deepEqual(
    sharedPlacesOf(mergeSharedPlaces(older, newer)).map((place) => place.id),
    [BUILD_BOX],
  )
})

test('a list passed on by another machine is the same list: a stale copy does not bring a removed place back', () => {
  const heardFromDesk = deskList(200, [sshBox])
  // The second desktop still carries the desk computer's older list.
  const passedOn: SharedPlaces = {
    lists: [
      { addedBy: DESK, at: 100, places: [sshBox, container] },
      { addedBy: SECOND, at: 50, places: [] },
    ],
    records: [],
  }
  const merged = mergeSharedPlaces(heardFromDesk, passedOn)
  assert.deepEqual(
    merged.lists.map((list) => [list.addedBy, list.at]),
    [
      [DESK, 200],
      [SECOND, 50],
    ],
  )
  assert.deepEqual(
    sharedPlacesOf(merged).map((place) => place.id),
    [BUILD_BOX],
  )
})

test('a place that two machines list is shown once, with the machine that added it last', () => {
  const merged = mergeSharedPlaces(deskList(100, [sshBox]), {
    lists: [{ addedBy: SECOND, at: 100, places: [{ ...sshBox, ssh: 'dev@build-box', addedAt: 20 }] }],
    records: [],
  })
  const places = sharedPlacesOf(merged)
  assert.equal(places.length, 1)
  assert.deepEqual(places[0], { ...sshBox, ssh: 'dev@build-box', addedAt: 20, addedBy: SECOND })
})

test('two copies with the same time settle the same way on every device', () => {
  const a = deskList(100, [sshBox])
  const b = deskList(100, [container])
  assert.deepEqual(mergeSharedPlaces(a, b), mergeSharedPlaces(b, a))
})

test('records are all kept, and for one id the newest wins', () => {
  const merged = mergeSharedPlaces(
    {
      lists: [],
      records: [
        { kind: 'revoke', id: 'device-laptop', at: 100, by: 'device-phone' },
        { kind: 'forget', id: CONTAINER, at: 50, by: 'device-phone' },
      ],
    },
    {
      lists: [],
      records: [
        { kind: 'revoke', id: 'device-laptop', at: 300, by: DESK },
        { kind: 'revoke', id: 'device-old-tablet', at: 10, by: DESK },
      ],
    },
  )
  assert.deepEqual(merged.records, [
    { kind: 'forget', id: CONTAINER, at: 50, by: 'device-phone' },
    { kind: 'revoke', id: 'device-laptop', at: 300, by: DESK },
    { kind: 'revoke', id: 'device-old-tablet', at: 10, by: DESK },
  ])
  // A revoke and a forget never share an id: a place and a device are two things.
  const both = mergeSharedPlaces({
    lists: [],
    records: [
      { kind: 'revoke', id: 'same-id', at: 1, by: DESK },
      { kind: 'forget', id: 'same-id', at: 2, by: DESK },
    ],
  })
  assert.equal(both.records.length, 2)
})

test('a forgotten place is hidden, and shows again once it is added again', () => {
  const forget = { kind: 'forget' as const, id: CONTAINER, at: 500, by: 'device-phone' }
  const forgotten = mergeSharedPlaces(deskList(100, [sshBox, container]), { lists: [], records: [forget] })
  assert.deepEqual(
    sharedPlacesOf(forgotten).map((place) => place.id),
    [BUILD_BOX],
  )
  // The owner removed it and later added it again: its entry is newer than the record.
  const addedAgain = mergeSharedPlaces(forgotten, deskList(900, [sshBox, { ...container, addedAt: 800 }]))
  assert.deepEqual(
    sharedPlacesOf(addedAgain)
      .map((place) => place.id)
      .sort(),
    [BUILD_BOX, CONTAINER].sort(),
  )
})

test('the containers made by hand, WSL distributions and SSH machines that other desktops list are reached through the desktop that holds each', () => {
  const sandbox = { id: CONTAINER, kind: 'container' as const, name: 'Sandbox', addedAt: 10, via: BUILD_BOX }
  const mine = { id: 'env-mine', kind: 'container' as const, name: 'Mine', addedAt: 10, via: SECOND }
  const ubuntu = { id: 'env-ubuntu', kind: 'wsl' as const, name: 'Ubuntu', addedAt: 10, via: DESK }
  const myDistro = { id: 'env-my-distro', kind: 'wsl' as const, name: 'Debian', addedAt: 10, via: SECOND }
  const linux = { id: 'env-linux', kind: 'tailnet' as const, name: 'linux-server', addedAt: 10, tailnet: 'x:1' }
  const shared: SharedPlaces = {
    lists: [
      { addedBy: DESK, at: 20, places: [sandbox, sshBox, ubuntu, linux] },
      { addedBy: SECOND, at: 20, places: [mine, myDistro] },
    ],
    records: [],
  }
  const learned = learnedPlacesOf(shared, SECOND)
  // A machine on the tailnet is introduced, not carried, and this desktop's own places are its own to reach.
  assert.deepEqual(learned, [
    { id: CONTAINER, name: 'Sandbox', kind: 'container', through: DESK },
    { id: 'env-ubuntu', name: 'Ubuntu', kind: 'wsl', through: DESK },
    { id: BUILD_BOX, name: 'build-box', kind: 'ssh', through: DESK },
  ])
  assert.deepEqual(
    readLearnedPlaces([
      ...learned,
      { id: 'not an id', name: 'x', kind: 'wsl', through: DESK },
      { id: 'env-other', name: 'x', kind: 'tailnet', through: DESK },
      null,
    ]),
    learned,
  )
})
