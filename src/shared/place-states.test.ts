import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { EnvironmentId } from '../../packages/studio-protocol/src/environment'
import type { SharedPlaceEntry, SharedPlaces } from '../../packages/studio-protocol/src/places'
import type { TailnetScope } from '../../packages/studio-protocol/src/tailnet-types'
import { placeViews } from './place-states'

// How each shared place stands on the device that shows it: the ones that it
// lists already, a tailnet machine that is being introduced or that nothing
// can introduce, an SSH machine that needs this device's own access, a
// container whose machine is not paired, a WSL distribution or an SSH machine
// that the desktop holding it carries the owner's own devices to, and a
// browser tab that opens only the machine that it is on.

const LAPTOP = 'env-laptop' as EnvironmentId
const DESK = 'env-desk' as EnvironmentId
const LINUX = 'env-linux' as EnvironmentId
const BOX = 'env-build-box' as EnvironmentId
const CONTAINER = 'env-container' as EnvironmentId
const DISTRO = 'env-distro' as EnvironmentId

const places: SharedPlaceEntry[] = [
  { id: LINUX, kind: 'tailnet', name: 'linux-server', addedAt: 1, tailnet: '192.0.2.3:7373' },
  { id: BOX, kind: 'ssh', name: 'build-box', addedAt: 1, ssh: 'build-box' },
  { id: CONTAINER, kind: 'container', name: 'Container', addedAt: 1, via: DESK },
  { id: DISTRO, kind: 'wsl', name: 'Ubuntu', addedAt: 1, via: DESK },
]
const shared: SharedPlaces = {
  lists: [
    { addedBy: DESK, at: 1, places },
    { addedBy: LAPTOP, at: 1, places: [{ id: DESK, kind: 'tailnet', name: 'mac-mini', addedAt: 1, tailnet: 'x:1' }] },
  ],
  records: [],
}

const deskPairing = {
  environmentId: DESK,
  endpoint: '192.0.2.2:7373',
  scopes: ['machine:operate'] as TailnetScope[],
  pairedVia: 'request' as const,
  machineName: 'mac-mini',
}

function views(overrides: Partial<Parameters<typeof placeViews>[0]> = {}) {
  const result = placeViews({
    shared,
    self: LAPTOP,
    known: (id) => id === DESK,
    pairings: [deskPairing],
    client: 'desktop',
    nameOf: () => null,
    ...overrides,
  })
  return Object.fromEntries(result.map((view) => [view.place.name, { here: view.here, addedBy: view.addedBy }]))
}

test('a desktop that is paired with the machine that added the places, as the owner’s own', () => {
  assert.deepEqual(views(), {
    // This device's own place: it lists it already, and it added it itself.
    'mac-mini': { here: { kind: 'known' }, addedBy: null },
    'linux-server': { here: { kind: 'introducing' }, addedBy: 'mac-mini' },
    // The container, the SSH machine and the distribution are listed as
    // machines through the paired desk computer, so they are left to those rows.
  })
})

test('a desktop that is less than the owner’s own on the machine that holds them opens an SSH machine with its own SSH, and no distribution', () => {
  const guest = views({ pairings: [{ ...deskPairing, scopes: ['conversation:read'] as TailnetScope[] }] })
  assert.deepEqual(guest['build-box']?.here, { kind: 'needs-set-up' })
  assert.deepEqual(guest.Ubuntu?.here, { kind: 'cannot-open', why: 'elsewhere' })
  // Where the managed policy turns SSH machines off, the row says so and opens nothing.
  const words = 'Acme allows no SSH machines.'
  assert.deepEqual(views({ pairings: [], sshRefused: words })['build-box']?.here, { kind: 'refused', words })
  // Not paired with that machine at all, the distribution waits on the pairing.
  assert.deepEqual(views({ pairings: [] }).Ubuntu?.here, { kind: 'cannot-open', why: 'through' })
})

test('a phone that is the owner’s own on the desktop that holds them opens its distribution and its SSH machine through that desktop', () => {
  const phone = views({ client: 'phone', self: null, known: (id) => id === DESK })
  assert.deepEqual(phone['build-box']?.here, { kind: 'carried' })
  assert.deepEqual(phone.Ubuntu?.here, { kind: 'carried' })
  // A container made by hand is still the desktop's window's to open.
  assert.deepEqual(phone.Container?.here, { kind: 'cannot-open', why: 'elsewhere' })
  // A guest there is carried to neither, and has no SSH of its own.
  const guest = views({
    client: 'phone',
    self: null,
    known: (id) => id === DESK,
    pairings: [{ ...deskPairing, scopes: ['conversation:read'] as TailnetScope[] }],
  })
  assert.deepEqual(guest['build-box']?.here, { kind: 'cannot-open', why: 'ssh' })
  assert.deepEqual(guest.Ubuntu?.here, { kind: 'cannot-open', why: 'elsewhere' })
})

test('nothing introduces a tailnet machine through a pairing that is not the owner’s, or that was itself an introduction', () => {
  for (const pairing of [
    { ...deskPairing, scopes: [] as TailnetScope[] },
    { ...deskPairing, pairedVia: 'introduction' as const },
  ]) {
    const shown = views({ pairings: [pairing] })
    assert.deepEqual(shown['linux-server']?.here, { kind: 'cannot-open', why: 'pair' })
  }
})

test('a container whose machine this device is not paired with waits on that pairing', () => {
  const shown = views({ pairings: [] })
  assert.deepEqual(shown.Container?.here, { kind: 'cannot-open', why: 'through' })
  // With no pairing, the machine that added them goes by the name that the list gives it.
  assert.equal(shown.Container?.addedBy, 'mac-mini')
})

test('a place that this device lists already is known, whatever its kind', () => {
  const shown = views({ known: () => true })
  for (const name of ['linux-server', 'build-box', 'Container', 'Ubuntu'])
    assert.deepEqual(shown[name]?.here, { kind: 'known' })
})

test('a browser tab opens none but the machine that it is on, and says so of an SSH machine', () => {
  const shown = views({ client: 'browser', pairings: [], self: DESK, known: () => false })
  assert.deepEqual(shown['build-box'], { here: { kind: 'cannot-open', why: 'ssh' }, addedBy: null })
  assert.deepEqual(shown['linux-server']?.here, { kind: 'cannot-open', why: 'browser' })
  // The tab's own server is not one of its places.
  assert.equal(shown['mac-mini'], undefined)
  assert.equal(views({ client: 'browser', pairings: [], self: DESK }).Ubuntu?.addedBy, null)
})

test('a place of a kind that this version does not know is left out', () => {
  const newer = {
    lists: [{ addedBy: DESK, at: 1, places: [{ id: 'env-new', kind: 'cloud', name: 'cloud-box', addedAt: 1 }] }],
    records: [],
  } as unknown as SharedPlaces
  for (const client of ['desktop', 'browser'] as const) assert.deepEqual(views({ shared: newer, client }), {})
})
