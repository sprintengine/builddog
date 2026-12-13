import assert from 'node:assert/strict'
import { test } from 'vitest'

import { StudioError, type StudioClient } from '../../../packages/client-runtime/src/public'
import type {
  MeshConnection,
  PlaceIntroduction,
  SharedPlaceEntry,
  SharedPlaces,
} from '../../../packages/studio-protocol/src/public'
import { createIntroductionDriver, type IntroductionDriverMesh } from './introduction-driver'

// The background half of introductions: which places it asks about, through
// which machine, and that it stays quiet after a refusal.

const SELF = 'env-l'
const TOKEN = `mctn_${'a'.repeat(43)}`

function connection(id: string, environmentId: string, extra: Partial<MeshConnection> = {}): MeshConnection {
  return {
    id,
    machineName: `${id}-machine`,
    endpoint: `${id}.example.ts.net:4123`,
    deviceId: 'tnd_here',
    deviceName: 'here',
    scopes: ['machine:operate'],
    pairedAt: '2026-12-01T00:00:00.000Z',
    lastConnectedAt: null,
    pairedVia: 'link',
    environmentId,
    ...extra,
  }
}

const tailnet = (id: string): SharedPlaceEntry => ({
  id,
  kind: 'tailnet',
  name: id,
  addedAt: 1,
  tailnet: `${id}.example.ts.net:4123`,
})

function setup(
  options: {
    places?: SharedPlaceEntry[]
    answer?: () => unknown
    connections?: MeshConnection[]
    removed?: string[]
  } = {},
) {
  let shared: SharedPlaces = {
    lists: [{ addedBy: 'env-b', at: 1, places: options.places ?? [tailnet('env-c')] }],
    records: [],
  }
  const changed = new Set<() => void>()
  const reached = new Set<(id: string) => void>()
  const connections = [...(options.connections ?? [connection('to-b', 'env-b')])]
  const asked: Array<{ through: string; params: unknown }> = []
  const adopted: PlaceIntroduction[] = []
  const answer =
    options.answer ??
    (() => ({
      endpoint: 'env-c.example.ts.net:4123',
      deviceId: 'tnd_new',
      deviceName: 'laptop',
      deviceToken: TOKEN,
      scopes: ['machine:operate'],
      placeId: 'env-c',
      machineName: 'studio-box',
    }))
  const mesh: IntroductionDriverMesh = {
    listConnections: () => connections,
    askStudio: async (id, work) => {
      const client = {
        welcome: { environment: { id: connections.find((entry) => entry.id === id)?.environmentId } },
        supports: () => true,
        request: async (_method: string, params: unknown) => {
          asked.push({ through: id, params })
          return answer()
        },
      } as unknown as StudioClient
      return work(client)
    },
    adoptIntroduction: (introduction) => {
      adopted.push(introduction)
      const kept = connection('to-c', introduction.placeId, { pairedVia: 'introduction' })
      connections.push(kept)
      return kept
    },
    forget: () => undefined,
    onMachineReached: (listener) => {
      reached.add(listener)
      return () => reached.delete(listener)
    },
  }
  const driver = createIntroductionDriver({
    environmentId: () => SELF,
    places: {
      list: () => shared,
      onChanged: (listener) => {
        changed.add(listener)
        return () => changed.delete(listener)
      },
    },
    mesh: () => mesh,
    removed: async () => new Set(options.removed ?? []),
  })
  return {
    driver,
    asked,
    adopted,
    setShared: (next: SharedPlaces) => {
      shared = next
    },
    reach: () => {
      for (const listener of reached) listener('to-b')
    },
  }
}

test('a machine on the tailnet that the list names is introduced through the machine that listed it', async () => {
  const { driver, asked, adopted } = setup()
  await driver.run()
  assert.equal(asked.length, 1)
  assert.equal(asked[0]!.through, 'to-b')
  assert.equal((asked[0]!.params as { placeId: string }).placeId, 'env-c')
  assert.equal(adopted.length, 1)
  // Paired now: nothing is asked again.
  await driver.run()
  assert.equal(asked.length, 1)
})

test('this machine, a place it reaches, and a place no owner pairing listed are never asked about', async () => {
  const { driver, asked } = setup({
    places: [tailnet(SELF), tailnet('env-d'), tailnet('env-e')],
    connections: [connection('to-b', 'env-b', { scopes: ['conversation:read'] }), connection('to-d', 'env-d')],
  })
  await driver.run()
  // env-e is listed only by a machine where this one is a guest.
  assert.equal(asked.length, 0)
})

test('a refusal is remembered until the list changes', async () => {
  const { driver, asked, setShared, reach } = setup({
    answer: () => {
      throw new StudioError('owner_required', 'No.')
    },
  })
  await driver.run()
  await driver.run()
  reach()
  await driver.run()
  assert.equal(asked.length, 1)
  setShared({ lists: [{ addedBy: 'env-b', at: 2, places: [tailnet('env-c')] }], records: [] })
  await driver.run()
  assert.equal(asked.length, 2)
})

test('an introducer that was away is asked again when a machine is next reached, not before', async () => {
  const { driver, asked, reach } = setup({
    answer: () => {
      throw new StudioError('unavailable', 'Away.')
    },
  })
  await driver.run()
  await driver.run()
  assert.equal(asked.length, 1)
  driver.start()
  // Starting runs a pass, which skips the place: nothing changed.
  await driver.run()
  assert.equal(asked.length, 1)
  reach()
  await driver.run()
  assert.equal(asked.length, 2)
  driver.stop()
})

test('a machine that the person removed on this device is not asked about while another machine lists it', async () => {
  const { driver, asked, adopted } = setup({ removed: ['env-c'] })
  await driver.run()
  assert.equal(asked.length, 0)
  assert.equal(adopted.length, 0)
})
