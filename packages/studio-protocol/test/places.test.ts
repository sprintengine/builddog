import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_CAPABILITIES, STUDIO_SHARED_PLACES_CAPABILITY } from '../src/handshake'
import { parseStudioMethodParams, STUDIO_METHODS, STUDIO_TOPICS } from '../src/methods'
import { readPlaceAdmission, readPlaceIntroduction, readSharedPlaceEntry, readSharedPlaces } from '../src/places'

// The shared list as another machine sends it: what reads, what is left
// out, and how the list and its push are held.

test('the list is open to every client, and its push to an owner only', () => {
  assert.ok(STUDIO_CAPABILITIES.includes(STUDIO_SHARED_PLACES_CAPABILITY))
  assert.equal(STUDIO_METHODS['places.list'].scope, null)
  assert.equal(STUDIO_METHODS['places.list'].owner, undefined)
  assert.equal(STUDIO_METHODS['places.list'].mutation, false)
  assert.equal(typeof STUDIO_TOPICS['places.changed'].owner, 'string')
})

test('an entry of each kind reads, with what it does not define dropped', () => {
  const base = { id: 'env-a', name: 'build-box', addedAt: 5 }
  assert.deepEqual(readSharedPlaceEntry({ ...base, kind: 'ssh', ssh: 'build-box', key: 'secret' }), {
    ...base,
    kind: 'ssh',
    ssh: 'build-box',
  })
  assert.deepEqual(readSharedPlaceEntry({ ...base, kind: 'tailnet', tailnet: 'mac-mini.example.ts.net:4123' }), {
    ...base,
    kind: 'tailnet',
    tailnet: 'mac-mini.example.ts.net:4123',
  })
  assert.deepEqual(readSharedPlaceEntry({ ...base, kind: 'container', via: 'env-desk' }), {
    ...base,
    kind: 'container',
    via: 'env-desk',
  })
  assert.deepEqual(readSharedPlaceEntry({ ...base, kind: 'wsl', via: 'env-desk' }), {
    ...base,
    kind: 'wsl',
    via: 'env-desk',
  })
})

test('an entry that does not read is left out', () => {
  const base = { id: 'env-a', name: 'build-box', addedAt: 5 }
  // An SSH destination that ssh would read as an option, or that holds a space.
  assert.equal(readSharedPlaceEntry({ ...base, kind: 'ssh', ssh: '-oProxyCommand=touch' }), null)
  assert.equal(readSharedPlaceEntry({ ...base, kind: 'ssh', ssh: 'build-box rm' }), null)
  assert.equal(readSharedPlaceEntry({ ...base, kind: 'ssh', ssh: 'build\u0007box' }), null)
  assert.equal(readSharedPlaceEntry({ ...base, kind: 'container', via: 'env-a' }), null)
  assert.equal(readSharedPlaceEntry({ ...base, kind: 'tailnet' }), null)
  assert.equal(readSharedPlaceEntry({ ...base, kind: 'printer', via: 'env-desk' }), null)
  assert.equal(readSharedPlaceEntry({ ...base, id: 'not an id', kind: 'ssh', ssh: 'x' }), null)
  assert.equal(readSharedPlaceEntry({ ...base, addedAt: -1, kind: 'ssh', ssh: 'x' }), null)
})

test('a whole answer reads list by list and record by record', () => {
  const read = readSharedPlaces({
    lists: [
      {
        addedBy: 'env-desk',
        at: 100,
        places: [
          { id: 'env-a', kind: 'ssh', name: 'a', addedAt: 1, ssh: 'a' },
          // A second copy of an id, and the machine itself, are left out.
          { id: 'env-a', kind: 'ssh', name: 'again', addedAt: 1, ssh: 'a' },
          { id: 'env-desk', kind: 'tailnet', name: 'desk', addedAt: 1, tailnet: 'desk:1' },
        ],
      },
      { addedBy: 'env-desk', at: 'yesterday', places: [] },
    ],
    records: [
      { kind: 'forget', id: 'env-a', at: 3, by: 'device-1' },
      { kind: 'erase', id: 'env-a', at: 3, by: 'device-1' },
    ],
  })
  assert.deepEqual(read, {
    lists: [{ addedBy: 'env-desk', at: 100, places: [{ id: 'env-a', kind: 'ssh', name: 'a', addedAt: 1, ssh: 'a' }] }],
    records: [{ kind: 'forget', id: 'env-a', at: 3, by: 'device-1' }],
  })
  assert.deepEqual(readSharedPlaces(null), { lists: [], records: [] })
})

test('an introduction is an owner’s, never only a window’s, and carried out once per command id', () => {
  for (const method of ['places.introduce', 'places.admit'] as const) {
    const spec = STUDIO_METHODS[method]
    assert.equal(spec.scope, null)
    assert.equal(spec.mutation, true)
    assert.equal(typeof spec.owner, 'string')
    // A device asks for it, so a window-only gate would make it unreachable.
    assert.equal(spec.window, undefined)
    assert.equal(spec.capability, STUDIO_SHARED_PLACES_CAPABILITY)
  }
  assert.equal(parseStudioMethodParams('places.introduce', { placeId: 'env-a' }).ok, false)
  assert.equal(parseStudioMethodParams('places.introduce', { commandId: 'c1', placeId: 'not an id' }).ok, false)
  assert.equal(parseStudioMethodParams('places.introduce', { commandId: 'c1', placeId: 'env-a' }).ok, true)
  const node = { stableNodeId: 'nodeA1', name: 'mac-mini', loginName: null }
  assert.equal(parseStudioMethodParams('places.admit', { commandId: 'c1', deviceName: 'Phone', node }).ok, true)
  assert.equal(
    parseStudioMethodParams('places.admit', {
      commandId: 'c1',
      deviceName: 'Phone',
      node: { ...node, stableNodeId: '' },
    }).ok,
    false,
  )
})

test('an admission is taken only when it grants machine:operate and nothing else', () => {
  const admission = {
    endpoint: 'studio-box.example.ts.net:4123',
    deviceId: 'tnd_abc',
    deviceName: 'Phone',
    deviceToken: `mctn_${'a'.repeat(43)}`,
    scopes: ['machine:operate'],
  }
  assert.deepEqual(readPlaceAdmission({ ...admission, extra: 1 }), admission)
  assert.equal(readPlaceAdmission({ ...admission, scopes: ['machine:operate', 'workspace:read'] }), null)
  assert.equal(readPlaceAdmission({ ...admission, scopes: ['conversation:read'] }), null)
  assert.equal(readPlaceAdmission({ ...admission, deviceToken: 'not a token' }), null)
  assert.equal(readPlaceAdmission({ ...admission, endpoint: '-oProxyCommand=x' }), null)
  const introduction = { ...admission, placeId: 'env-c', machineName: 'studio-box' }
  assert.deepEqual(readPlaceIntroduction(introduction, 'env-c'), introduction)
  // An answer for another place than the one asked about is not taken.
  assert.equal(readPlaceIntroduction(introduction, 'env-d'), null)
})
