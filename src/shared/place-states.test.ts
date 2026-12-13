import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { EnvironmentId } from '../../packages/studio-protocol/src/environment'
import type { SharedPlaceEntry, SharedPlaces } from '../../packages/studio-protocol/src/places'
import type { TailnetScope } from '../../packages/studio-protocol/src/tailnet-types'
import { placeViews } from './place-states'

// How each shared place stands on the device that shows it: the ones that it
// lists already, a tailnet machine that is being introduced or that nothing
// can introduce, an SSH machine that needs this device's own access, a
// container whose machine is not paired, and a browser tab that opens only
// the machine that it is on.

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

test('a desktop that is paired with the machine that added the places', () => {
  assert.deepEqual(views(), {
    // This device's own place: it lists it already, and it added it itself.
    'mac-mini': { here: { kind: 'known' }, addedBy: null },
    'linux-server': { here: { kind: 'introducing' }, addedBy: 'mac-mini' },
    'build-box': { here: { kind: 'needs-set-up' }, addedBy: 'mac-mini' },
    // The container is listed as a machine through the paired desk computer, so it is left to that row.
    Ubuntu: { here: { kind: 'cannot-open', why: 'elsewhere' }, addedBy: 'mac-mini' },
  })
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
