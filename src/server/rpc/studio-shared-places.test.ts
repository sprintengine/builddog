import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'

import type { SharedPlaces } from '../../../packages/studio-protocol/src/public'
import { STUDIO_SCOPES } from '../../../packages/studio-protocol/src/scopes'
import { createSharedPlacesService } from '../places/shared-places-service'
import { connectLineClient, hello, OWNER_TOKEN, pairFakeClient, startTestServer } from './studio-rpc.test-helper'

// `places.list` and `places.changed` over the owner socket: the owner and the
// owner's own device are told the list, a read-only pairing is answered with
// an empty one, and a BuildDog without the list does not offer it.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function places() {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'shared-places-rpc-'))
  return createSharedPlacesService({ dataDir: () => dir, environmentId: () => 'env-desk', now: () => 1000 })
}

async function serverWith(sharedPlaces?: ReturnType<typeof createSharedPlacesService>) {
  const started = await startTestServer(sharedPlaces ? { sharedPlaces } : {})
  cleanups.push(() => started.dispose())
  return started
}

async function client(path: string, token: string) {
  const line = await connectLineClient(path)
  cleanups.push(() => line.close())
  line.send(hello({ token }))
  const welcome = await line.next((frame) => frame.t === 'welcome')
  let seq = 0
  const request = async (method: string, params: unknown) => {
    const id = `r${++seq}`
    line.send({ t: 'req', id, method, params })
    return line.next((frame) => frame.t === 'res' && frame.id === id)
  }
  return { line, welcome, request }
}

const resultOf = <T>(frame: { t: string; ok?: boolean; result?: unknown }) =>
  frame.t === 'res' && frame.ok ? (frame.result as T) : null
const codeOf = (frame: { t: string; ok?: boolean; error?: { code: string } }) =>
  frame.t === 'res' && !frame.ok ? frame.error?.code : null

const sshBox = { id: 'env-build-box', kind: 'ssh' as const, name: 'build-box', ssh: 'build-box' }

test('the owner and the owner’s own device are told the list, and hear it change', async () => {
  const shared = places()
  await shared.setOwn([sshBox])
  const started = await serverWith(shared)
  const owner = await client(started.path, OWNER_TOKEN)
  assert.equal(owner.welcome.t === 'welcome' && owner.welcome.capabilities.includes('shared-places'), true)
  const expected: SharedPlaces = {
    lists: [{ addedBy: 'env-desk', at: 1000, places: [{ ...sshBox, addedAt: 1000 }] }],
    records: [],
  }
  assert.deepEqual(resultOf(await owner.request('places.list', {})), expected)

  // A paired device that holds `machine:operate` holds an owner's grant.
  const token = pairFakeClient(started.auth, 'laptop', [...STUDIO_SCOPES])
  started.auth.grants.set('laptop', { ...started.auth.grants.get('laptop')!, owner: true })
  const laptop = await client(started.path, token)
  assert.deepEqual(resultOf(await laptop.request('places.list', {})), expected)

  laptop.line.send({ t: 'sub', id: 's1', topic: 'places.changed', params: {} })
  // A request after it is answered after the subscription is in place.
  await laptop.request('server.ping', {})
  await shared.setOwn([])
  const pushed = await laptop.line.next((frame) => frame.t === 'push')
  assert.deepEqual(pushed.t === 'push' && (pushed.payload as SharedPlaces).lists[0]?.places, [])
})

test('a read-only pairing is answered with an empty list, and may not follow it', async () => {
  const shared = places()
  await shared.setOwn([sshBox])
  const started = await serverWith(shared)
  const phone = await client(started.path, pairFakeClient(started.auth, 'phone', ['conversation:read']))
  assert.deepEqual(resultOf(await phone.request('places.list', {})), { lists: [], records: [] })
  phone.line.send({ t: 'sub', id: 's1', topic: 'places.changed', params: {} })
  const refused = await phone.line.next((frame) => frame.t !== 'push')
  assert.notEqual(refused.t, 'push')
  assert.equal(JSON.stringify(refused).includes('owner_required'), true)
})

test('a BuildDog without the list does not offer it, and answers unavailable', async () => {
  const started = await serverWith()
  const owner = await client(started.path, OWNER_TOKEN)
  assert.equal(owner.welcome.t === 'welcome' && owner.welcome.capabilities.includes('shared-places'), false)
  assert.equal(codeOf(await owner.request('places.list', {})), 'unavailable')
})
