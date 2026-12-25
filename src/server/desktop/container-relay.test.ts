import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { test } from 'vitest'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { carriedDistribution, carriedMachineOfRoutes, containerNamed, createContainerRelay } from './container-relay'

// The desktop's side of carrying a device to a server that it holds, on its
// own: what it does when the server there does not answer, and which of its
// places an id's routes name.

const ENV = '7d1e2f30-4a5b-4c6d-8e9f-0a1b2c3d4e5f'

test('a container server that answers but never mints the ticket is given up on, in words', async () => {
  const silent = {
    welcome: { environment: { id: ENV } },
    supports: () => true,
    request: () => new Promise(() => undefined),
  } as unknown as StudioClient
  const relay = createContainerRelay({
    containerOf: (id) =>
      id === ENV
        ? { machine: 'chat0123456789ab', environmentId: ENV, workspaceId: 'w', stopped: false, place: null }
        : null,
    start: async () => ({ ok: true }),
    owner: async () => ({ client: silent }),
    openWindowStream: async () => assert.fail('no stream is opened'),
    used: () => undefined,
    ticketTimeoutMs: 20,
  })
  const minted = await relay.ticket(ENV, {
    deviceId: 'phone-1',
    name: 'android-phone',
    owner: false,
    scopes: ['conversation:read'],
  })
  assert.equal(minted.ok, false)
  assert.ok(!minted.ok && minted.code === 'unavailable')
  assert.match(!minted.ok ? minted.message : '', /it didn’t let the device in within 30 seconds/u)
})

test("an id's routes name this desktop's distribution or SSH machine, and never a container or another computer's server", () => {
  const none = new Set<string>()
  assert.deepEqual(carriedMachineOfRoutes(['wsl:Ubuntu'], none), { kind: 'wsl', distro: 'Ubuntu' })
  assert.deepEqual(carriedMachineOfRoutes(['ssh:build-box'], none), { kind: 'ssh', machine: 'build-box' })
  // The best route that is this desktop's own wins; a paired desktop's or a relayed one is passed over.
  assert.deepEqual(carriedMachineOfRoutes(['tailnet:pair-1', `relay:pair-1.${ENV}`, 'ssh:build-box'], none), {
    kind: 'ssh',
    machine: 'build-box',
  })
  // A container's `ssh:` route is the container's, carried by its own rules.
  assert.equal(carriedMachineOfRoutes(['ssh:chat0123456789ab'], new Set(['chat0123456789ab'])), null)
  // This desktop itself, an unknown id, or a route that does not parse, is no place to carry a device to.
  for (const routes of [['local'], [], ['not a route'], [42]]) assert.equal(carriedMachineOfRoutes(routes, none), null)
})

test('an environment id that two containers both report names neither of them', () => {
  const container = { machine: 'chat0123456789ab', environmentId: ENV, workspaceId: 'w', stopped: false, place: null }
  assert.equal(containerNamed([container], ENV), container)
  assert.equal(containerNamed([container], '99999999-2222-3333-4444-555555555555'), null)
  assert.equal(containerNamed([], ENV), null)
  // An agent in the other container made its server say this one's id.
  assert.equal(containerNamed([container, { ...container, machine: 'fedcba9876543210' }], ENV), null)
})

/** A distribution's manager that records its holds; `running` is whether its server runs. */
function heldManager(open: () => Promise<PassThrough>) {
  const holds = new Set<string>()
  const state = { running: true }
  const connection = { owner: { state: 'open' }, open }
  const manager = {
    current: () => (state.running ? connection : null),
    hold: (_distro: string, key: string) => void holds.add(key),
    release: (_distro: string, key: string) => void holds.delete(key),
  } as unknown as Parameters<typeof carriedDistribution>[0]
  return { manager, holds, state }
}

test('a distribution is held once for each open device socket, however each one ends', async () => {
  const { manager, holds } = heldManager(async () => new PassThrough())
  const server = carriedDistribution(manager, 'Ubuntu')!
  const ends: Array<(stream: PassThrough) => void> = [
    (stream) => void stream.resume().end(),
    (stream) => void stream.destroy(),
    (stream) => void stream.on('error', () => undefined).destroy(new Error('reset')),
  ]
  const streams = await Promise.all(ends.map(() => server.open() as Promise<PassThrough>))
  assert.equal(holds.size, 3)
  for (const [index, end] of ends.entries()) {
    const closed = new Promise((resolve) => streams[index]!.once('close', resolve))
    end(streams[index]!)
    await closed
    assert.equal(holds.size, 2 - index)
  }
})

test('a distribution is not left held by a socket that never opened, and a stopped one is not held at all', async () => {
  const refused = heldManager(async () => Promise.reject(new Error('no answer')))
  await assert.rejects(carriedDistribution(refused.manager, 'Ubuntu')!.open(), /no answer/u)
  assert.equal(refused.holds.size, 0)
  const gone = heldManager(async () => {
    const stream = new PassThrough()
    stream.destroy()
    return stream
  })
  await carriedDistribution(gone.manager, 'Ubuntu')!.open()
  assert.equal(gone.holds.size, 0)
  // A hold starts a stopped server, and nothing is started from afar.
  const stopped = heldManager(async () => assert.fail('nothing is opened'))
  const server = carriedDistribution(stopped.manager, 'Ubuntu')!
  stopped.state.running = false
  await assert.rejects(server.open())
  assert.equal(carriedDistribution(stopped.manager, 'Ubuntu'), null)
  assert.equal(stopped.holds.size, 0)
})
