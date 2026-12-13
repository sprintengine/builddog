import assert from 'node:assert/strict'
import { test } from 'vitest'

import { StudioError, type StudioClient } from '../../../packages/client-runtime/src/public'
import type {
  MeshConnection,
  StudioGrant,
  TailnetDevice,
  TailnetDeviceOrigin,
  TailnetScope,
} from '../../../packages/studio-protocol/src/public'
import { createIntroductions, type IntroductionDevices, type IntroductionMesh } from './introductions'

// Introductions on one machine: who may ask it to introduce a device to a
// third machine, and who may ask it to admit one.

const TOKEN = `mctn_${'a'.repeat(43)}`
const NODE = { stableNodeId: 'nodeL1', name: 'mac-mini', loginName: 'dev@example.com' }

function device(id: string, scopes: TailnetScope[], origin: TailnetDeviceOrigin = { kind: 'code', by: null }) {
  return {
    id,
    name: `${id} device`,
    scopes,
    createdAt: '2026-12-01T00:00:00.000Z',
    lastSeenAt: null,
    lastPeerNode: null,
    origin,
  } satisfies TailnetDevice
}

function grant(clientId: string, owner = true): StudioGrant {
  return { clientId, name: clientId, owner, scopes: [], ceiling: 'bypass' }
}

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

function setup(
  options: {
    devices?: Record<string, { device: TailnetDevice; node: typeof NODE | null }>
    connections?: MeshConnection[]
    far?: { environmentId?: string; supports?: boolean; answer?: unknown; refuse?: StudioError }
  } = {},
) {
  const admitted: unknown[] = []
  const asked: unknown[] = []
  const devices: IntroductionDevices = {
    introductionOf: (deviceId) => options.devices?.[deviceId] ?? null,
    admit: (input) => {
      admitted.push(input)
      return {
        device: device('tnd_new', ['machine:operate'], {
          kind: 'introduced',
          by: 'desk',
          introducer: input.introducerId,
        }),
        deviceToken: TOKEN,
        endpoint: 'studio-box.example.ts.net:4123',
      }
    },
  }
  const far = options.far ?? {}
  const client = {
    welcome: { environment: { id: far.environmentId ?? 'env-c' } },
    supports: () => far.supports ?? true,
    request: async (method: string, params: unknown) => {
      asked.push({ method, params })
      if (far.refuse) throw far.refuse
      return (
        far.answer ?? {
          endpoint: 'studio-box.example.ts.net:4123',
          deviceId: 'tnd_new',
          deviceName: 'tnd_l device',
          deviceToken: TOKEN,
          scopes: ['machine:operate'],
        }
      )
    },
  } as unknown as StudioClient
  const mesh: IntroductionMesh = {
    listConnections: () => options.connections ?? [connection('to-c', 'env-c')],
    askStudio: (_id, work) => work(client) as never,
  }
  return { introductions: createIntroductions({ devices: () => devices, mesh: () => mesh }), admitted, asked }
}

const OWNERS_DEVICE = { tnd_l: { device: device('tnd_l', ['machine:operate']), node: NODE } }

test('the owner’s own device is introduced, bound to its node, and told the new device', async () => {
  const { introductions, asked } = setup({ devices: OWNERS_DEVICE })
  const answer = await introductions.introduce(grant('tailnet:tnd_l'), 'env-c')
  assert.deepEqual(answer, {
    ok: true,
    result: {
      endpoint: 'studio-box.example.ts.net:4123',
      deviceId: 'tnd_new',
      deviceName: 'tnd_l device',
      deviceToken: TOKEN,
      scopes: ['machine:operate'],
      placeId: 'env-c',
      machineName: 'to-c-machine',
    },
  })
  assert.equal(asked.length, 1)
  const { method, params } = asked[0] as { method: string; params: { deviceName: string; node: unknown } }
  assert.equal(method, 'places.admit')
  assert.equal(params.deviceName, 'tnd_l device')
  assert.deepEqual(params.node, NODE)
})

test('a browser tab, a window, a carried device and a guest device are not introduced', async () => {
  const { introductions, asked } = setup({
    devices: { ...OWNERS_DEVICE, tnd_guest: { device: device('tnd_guest', ['conversation:operate']), node: NODE } },
  })
  for (const asking of [
    grant('web:session'),
    grant('owner'),
    grant('carried:tnd_l'),
    grant('tailnet:tnd_guest'),
    grant('tailnet:tnd_l', false),
    grant('tailnet:tnd_unknown'),
  ]) {
    const answer = await introductions.introduce(asking, 'env-c')
    assert.equal(answer.ok, false)
    assert.equal(!answer.ok && answer.error.code, 'owner_required')
  }
  assert.equal(asked.length, 0)
})

test('a device that was introduced cannot be introduced on, and one with no node is not introduced', async () => {
  const { introductions, asked } = setup({
    devices: {
      tnd_intro: {
        device: device('tnd_intro', ['machine:operate'], { kind: 'introduced', by: 'desk', introducer: 'tnd_desk' }),
        node: NODE,
      },
      tnd_unbound: { device: device('tnd_unbound', ['machine:operate']), node: null },
    },
  })
  const chained = await introductions.introduce(grant('tailnet:tnd_intro'), 'env-c')
  assert.equal(!chained.ok && chained.error.code, 'owner_required')
  const unbound = await introductions.introduce(grant('tailnet:tnd_unbound'), 'env-c')
  assert.equal(!unbound.ok && unbound.error.code, 'conflict')
  assert.equal(asked.length, 0)
})

test('only a direct pairing as the owner introduces, and only to the place that it answers as', async () => {
  const introduced = setup({
    devices: OWNERS_DEVICE,
    connections: [connection('to-c', 'env-c', { pairedVia: 'introduction' })],
  })
  const viaIntroduction = await introduced.introductions.introduce(grant('tailnet:tnd_l'), 'env-c')
  assert.equal(!viaIntroduction.ok && viaIntroduction.error.code, 'not_found')
  const guest = setup({
    devices: OWNERS_DEVICE,
    connections: [connection('to-c', 'env-c', { scopes: ['conversation:operate'] })],
  })
  const asGuest = await guest.introductions.introduce(grant('tailnet:tnd_l'), 'env-c')
  assert.equal(!asGuest.ok && asGuest.error.code, 'not_found')
  const moved = setup({ devices: OWNERS_DEVICE, far: { environmentId: 'env-other' } })
  const answer = await moved.introductions.introduce(grant('tailnet:tnd_l'), 'env-c')
  assert.equal(!answer.ok && answer.error.code, 'conflict')
  assert.equal(moved.asked.length, 0)
})

test('a refusal over there is passed on, and an answer that grants more is not', async () => {
  const refused = setup({
    devices: OWNERS_DEVICE,
    far: { refuse: new StudioError('owner_required', 'Not this machine.') },
  })
  const answer = await refused.introductions.introduce(grant('tailnet:tnd_l'), 'env-c')
  assert.deepEqual(answer, { ok: false, error: { code: 'owner_required', message: 'Not this machine.' } })
  const wider = setup({
    devices: OWNERS_DEVICE,
    far: {
      answer: {
        endpoint: 'studio-box.example.ts.net:4123',
        deviceId: 'tnd_new',
        deviceName: 'x',
        deviceToken: TOKEN,
        scopes: ['machine:operate', 'workspace:read'],
      },
    },
  })
  const widened = await wider.introductions.introduce(grant('tailnet:tnd_l'), 'env-c')
  assert.equal(!widened.ok && widened.error.code, 'unavailable')
})

test('a machine paired directly as the owner is admitted a device with machine:operate alone', () => {
  const { introductions, admitted } = setup({
    devices: { tnd_desk: { device: device('tnd_desk', ['machine:operate']), node: NODE } },
  })
  const answer = introductions.admit(grant('tailnet:tnd_desk'), { deviceName: 'Laptop', node: NODE })
  assert.equal(answer.ok, true)
  assert.deepEqual(answer.ok && answer.result.scopes, ['machine:operate'])
  assert.deepEqual(admitted, [{ introducerId: 'tnd_desk', deviceName: 'Laptop', node: NODE }])
})

test('an introduced machine, a guest and a browser tab cannot admit anyone', () => {
  const { introductions, admitted } = setup({
    devices: {
      tnd_intro: {
        device: device('tnd_intro', ['machine:operate'], { kind: 'introduced', by: 'desk', introducer: 'tnd_desk' }),
        node: NODE,
      },
      tnd_guest: { device: device('tnd_guest', ['workspace:operate']), node: NODE },
    },
  })
  for (const asking of [grant('tailnet:tnd_intro'), grant('tailnet:tnd_guest'), grant('web:session'), grant('owner')]) {
    const answer = introductions.admit(asking, { deviceName: 'Laptop', node: NODE })
    assert.equal(!answer.ok && answer.error.code, 'owner_required')
  }
  assert.equal(admitted.length, 0)
})
