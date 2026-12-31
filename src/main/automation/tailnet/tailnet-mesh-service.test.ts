import { removeTestFolder, testDatabaseAt } from '../../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test, vi } from 'vitest'

import type { EnvironmentId } from '../../../../packages/studio-protocol/src/environment'
import type { TailnetScope } from '../../../shared/tailnet'
import { meshListChanged, type MeshConnection, type MeshEvent } from '../../../shared/tailnet-mesh'
import { setMachinePolicyForTests } from '../../../server/policy/machine-policy'
import { createPowerActivity, type PowerActivity } from '../../power-activity'
import { environmentStatus } from '../../../../packages/client-runtime/src/environments/environmentStatus'
import { meshConnection } from '../../../shared/environment-connections'
import { createTailnetMeshService, type TailnetMeshService } from './tailnet-mesh-service'
import type { StoredMeshConnection, TailnetMeshStore } from './tailnet-mesh-store'

// The mesh's own clocks, with the wire stood in for: when each paired machine
// is asked whether it answers. The loopback suites next door cover the wire.

const wire = vi.hoisted(() => ({
  readRemoteIdentity: vi.fn(),
  pairWithMachine: vi.fn(),
  requestPairingFromMachine: vi.fn(),
  collectPairingFromMachine: vi.fn(),
}))

vi.mock('./tailnet-remote-client', async (original) => ({
  ...(await original<typeof import('./tailnet-remote-client')>()),
  readRemoteIdentity: wire.readRemoteIdentity,
  pairWithMachine: wire.pairWithMachine,
  requestPairingFromMachine: wire.requestPairingFromMachine,
  collectPairingFromMachine: wire.collectPairingFromMachine,
}))

// A machine that answers its identity is asked which machines it relays, on
// its Studio socket: here it serves no list, at once, with no socket opened.
vi.mock('./tailnet-peer-studio', async (original) => ({
  ...(await original<typeof import('./tailnet-peer-studio')>()),
  createPeerStudios: () => ({
    ask: async (_target: unknown, work: (client: { supports(capability: string): boolean }) => unknown) =>
      work({ supports: () => false }),
    forget: () => undefined,
    closeAll: () => undefined,
  }),
}))

const connection: StoredMeshConnection = {
  id: 'tnc_mini',
  machineName: 'mac-mini',
  endpoint: 'mac-mini.tail1234.ts.net:8443',
  deviceId: 'dev_air',
  deviceName: 'dev-macbook-air',
  deviceToken: 'token',
  scopes: ['conversation:read'],
  pairedAt: '2026-09-01T00:00:00.000Z',
  lastConnectedAt: null,
  pairedVia: 'link',
}

function memoryStore(initial: StoredMeshConnection[]): TailnetMeshStore {
  let connections = [...initial]
  let added = 0
  const publicView = ({ deviceToken: _token, ...rest }: StoredMeshConnection): MeshConnection => rest
  return {
    list: () => connections.map(publicView),
    find: (id) => connections.find((entry) => entry.id === id) ?? null,
    add(input) {
      added += 1
      const stored: StoredMeshConnection = {
        ...input,
        id: `tnc_new${added}`,
        pairedAt: '2026-09-01T00:00:00.000Z',
        lastConnectedAt: null,
      }
      connections = [...connections, stored]
      return publicView(stored)
    },
    updateScopes(id, scopes) {
      const found = connections.find((entry) => entry.id === id)
      if (!found || JSON.stringify(found.scopes) === JSON.stringify(scopes)) return false
      connections = connections.map((entry) => (entry.id === id ? { ...entry, scopes: [...scopes] } : entry))
      return true
    },
    markConnected: () => undefined,
    noteEnvironment(id, environmentId) {
      const found = connections.find((entry) => entry.id === id)
      if (!found || !environmentId || found.environmentId === environmentId) return false
      connections = connections.map((entry) => (entry.id === id ? { ...entry, environmentId } : entry))
      return true
    },
    flush: async () => undefined,
    forget(id) {
      const before = connections.length
      connections = connections.filter((entry) => entry.id !== id)
      return connections.length < before
    },
  }
}

const identity = {
  ok: true,
  value: {
    deviceId: 'dev_air',
    deviceName: 'dev-macbook-air',
    scopes: ['conversation:read'],
    transportVersion: 3,
  },
}

type Harness = {
  mesh: TailnetMeshService
  activity: PowerActivity
  events: MeshEvent[]
  looking: { value: boolean }
  store: TailnetMeshStore
}

let dir = ''
let harness: Harness | null = null

beforeEach(() => {
  vi.useFakeTimers()
  dir = mkdtempSync(join(tmpdir(), 'mesh-service-'))
  wire.readRemoteIdentity.mockReset()
  wire.pairWithMachine.mockReset()
  wire.requestPairingFromMachine.mockReset()
  wire.collectPairingFromMachine.mockReset()
})

afterEach(async () => {
  harness?.mesh.shutdown()
  harness = null
  vi.useRealTimers()
  await removeTestFolder(dir)
})

function startMesh(connections: StoredMeshConnection[] = [connection]): Harness {
  const activity = createPowerActivity({ focused: false })
  const events: MeshEvent[] = []
  const looking = { value: true }
  const store = memoryStore(connections)
  const mesh = createTailnetMeshService({
    database: testDatabaseAt(dir),
    resolveDeviceName: () => 'dev-macbook-air',
    resolvePeerName: async () => null,
    createStore: () => store,
    hasWindow: () => looking.value,
    activity,
    onEvent: (event) => events.push(event),
  })
  harness = { mesh, activity, events, looking, store }
  return harness
}

test('the reachability timer runs only while a machine is paired', async () => {
  wire.readRemoteIdentity.mockResolvedValue(identity)
  const empty = startMesh([])
  empty.mesh.start()
  assert.equal(vi.getTimerCount(), 0, 'nothing paired, nothing armed')
  empty.mesh.shutdown()

  const h = startMesh()
  h.mesh.start()
  await vi.advanceTimersByTimeAsync(0)
  assert.ok(vi.getTimerCount() > 0)
  h.mesh.forget(connection.id)
  assert.equal(vi.getTimerCount(), 0, 'forgetting the last machine stops the timer')
})

// ── A pairing that has just been made ───────────────────────────────────────

const BUILD_BOX = 'build-box.tail1234.ts.net:8443'
const BUILD_BOX_ID = '7f1d9c2e-0b4a-4c1e-9d3f-2a6b8e5c4d10'
const approved = {
  deviceId: 'dev_box',
  deviceName: 'dev-macbook-air',
  deviceToken: 'box-token',
  scopes: ['machine:operate'] as TailnetScope[],
}

/** Each way a pairing is made, each returning the connection that it made. */
const pairings: Array<[string, (mesh: TailnetMeshService) => Promise<MeshConnection | null>]> = [
  [
    'by a link',
    async (mesh) => {
      wire.pairWithMachine.mockResolvedValue({ ok: true, value: approved })
      const paired = await mesh.pair({
        pairingUrl: `builddog-tailnet://pair?endpoint=${BUILD_BOX}&token=pairing-token`,
      })
      return paired.ok ? paired.connection : null
    },
  ],
  [
    'by a request that is approved',
    async (mesh) => {
      wire.requestPairingFromMachine.mockResolvedValue({
        ok: true,
        value: { requestId: 'req_1', comparisonCode: '123456', expiresAt: '2099-01-01T00:00:00.000Z' },
      })
      wire.collectPairingFromMachine.mockResolvedValue({ ok: true, value: { status: 'approved', ...approved } })
      const asked = await mesh.requestPairing({ endpoint: BUILD_BOX })
      assert.ok(asked.ok)
      // The mesh asks again by itself until the other machine has answered.
      await vi.advanceTimersByTimeAsync(2_000)
      return mesh.listConnections()[0] ?? null
    },
  ],
  [
    'by the reverse half of an approved request',
    async (mesh) =>
      mesh.adoptReverseGrant({
        grant: { endpoint: BUILD_BOX, machineName: 'build-box', ...approved },
        askerName: 'build-box',
        peerNode: 'build-box',
      }),
  ],
  [
    'by an introduction',
    async (mesh) =>
      mesh.adoptIntroduction({
        endpoint: BUILD_BOX,
        machineName: 'build-box',
        placeId: BUILD_BOX_ID as EnvironmentId,
        ...approved,
      }),
  ],
]

for (const [how, makePairing] of pairings) {
  test(`a machine that is paired ${how} is checked at once, though the screen is locked`, async () => {
    wire.readRemoteIdentity.mockResolvedValue({ ok: true, value: { ...identity.value, environmentId: BUILD_BOX_ID } })
    const h = startMesh([])
    // Nobody is looking: the screen is locked and no window is up.
    h.activity.noteScreenLocked(true)
    h.looking.value = false
    const reached: string[] = []
    h.mesh.onMachineReached((connectionId) => reached.push(connectionId))
    h.mesh.start()

    const made = await makePairing(h.mesh)
    assert.ok(made, 'the pairing was made')
    await vi.advanceTimersByTimeAsync(0)

    assert.equal(wire.readRemoteIdentity.mock.calls.length, 1, 'the new machine was asked who it is once')
    assert.deepEqual(reached, [made.id])
    assert.equal(h.store.find(made.id)?.environmentId, BUILD_BOX_ID)
  })
}

test('a machine that is paired by a link and says who it is is identified to every window', async () => {
  wire.readRemoteIdentity.mockResolvedValue({ ok: true, value: { ...identity.value, environmentId: BUILD_BOX_ID } })
  wire.pairWithMachine.mockResolvedValue({ ok: true, value: approved })
  const h = startMesh([])
  h.activity.noteScreenLocked(true)
  const paired = await h.mesh.pair({
    pairingUrl: `builddog-tailnet://pair?endpoint=${BUILD_BOX}&token=pairing-token`,
  })
  assert.ok(paired.ok)
  await vi.advanceTimersByTimeAsync(0)
  assert.ok(
    h.events.some(
      (event) =>
        event.kind === 'machine-identified' &&
        event.connectionId === paired.connection.id &&
        event.environmentId === BUILD_BOX_ID,
    ),
  )
})

test('a paired machine that grants this one other scopes is told to every window, once', async () => {
  // The far desktop made this one the owner's own there after it was paired.
  wire.readRemoteIdentity.mockResolvedValue({ ok: true, value: { ...identity.value, scopes: ['machine:operate'] } })
  const h = startMesh([connection])
  await h.mesh.checkReachability(connection.id)
  const told = h.events.filter((event) => event.kind === 'machine-scopes')
  assert.deepEqual(
    told.map((event) => event.kind === 'machine-scopes' && [event.connectionId, event.scopes]),
    [[connection.id, ['machine:operate']]],
  )
  assert.ok(meshListChanged(told[0]!), 'the window reads the list of paired desktops again')
  // Asked again with the same answer, nothing is told.
  await h.mesh.checkReachability(connection.id)
  assert.equal(h.events.filter((event) => event.kind === 'machine-scopes').length, 1)
})

test('the five-minute check still waits for someone to look, after a new pairing is checked', async () => {
  wire.readRemoteIdentity.mockResolvedValue({ ok: true, value: { ...identity.value, environmentId: BUILD_BOX_ID } })
  wire.pairWithMachine.mockResolvedValue({ ok: true, value: approved })
  const h = startMesh([])
  h.activity.noteScreenLocked(true)
  h.mesh.start()
  const paired = await h.mesh.pair({
    pairingUrl: `builddog-tailnet://pair?endpoint=${BUILD_BOX}&token=pairing-token`,
  })
  assert.ok(paired.ok)
  await vi.advanceTimersByTimeAsync(0)
  assert.equal(wire.readRemoteIdentity.mock.calls.length, 1)

  // Locked: the interval comes round twice and asks nothing.
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  assert.equal(wire.readRemoteIdentity.mock.calls.length, 1)

  // Unlocked: the next interval asks again.
  h.activity.noteScreenLocked(false)
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  assert.equal(wire.readRemoteIdentity.mock.calls.length, 2)
})

test('a new pairing that does not answer at once is recorded as not answering, and checked when next reached', async () => {
  wire.readRemoteIdentity.mockResolvedValue({ ok: false, code: 'unavailable', message: 'build-box is asleep.' })
  wire.pairWithMachine.mockResolvedValue({ ok: true, value: approved })
  const h = startMesh([])
  h.activity.noteScreenLocked(true)
  const reached: string[] = []
  h.mesh.onMachineReached((connectionId) => reached.push(connectionId))
  const paired = await h.mesh.pair({
    pairingUrl: `builddog-tailnet://pair?endpoint=${BUILD_BOX}&token=pairing-token`,
  })
  assert.ok(paired.ok)
  await vi.advanceTimersByTimeAsync(0)
  assert.deepEqual(reached, [])
  assert.equal(h.store.find(paired.connection.id)?.environmentId, undefined)

  // It wakes, and the next check (a Retry, a wake) learns who it is.
  wire.readRemoteIdentity.mockResolvedValue({ ok: true, value: { ...identity.value, environmentId: BUILD_BOX_ID } })
  await h.mesh.checkReachability(paired.connection.id)
  assert.deepEqual(reached, [paired.connection.id])
  assert.equal(h.store.find(paired.connection.id)?.environmentId, BUILD_BOX_ID)
})

// ── A managed policy that turns remote control off ──────────────────────────

test('with remote control off by policy, no paired machine is asked, and the pairing works again once it is allowed', async () => {
  wire.readRemoteIdentity.mockResolvedValue(identity)
  const why =
    'Acme has turned off remote control on this machine, so it can’t connect to your other machines over Tailscale.'
  const h = startMesh([connection])
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { remoteControl: { enabled: false } } },
    fingerprint: 'test',
  } as Parameters<typeof setMachinePolicyForTests>[0])
  try {
    h.mesh.start()
    h.mesh.onWake()
    const live = await h.mesh.checkReachability(connection.id)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    assert.equal(wire.readRemoteIdentity.mock.calls.length, 0, 'the machine was not asked')

    const reach = live.reachability[0]!
    assert.deepEqual([reach.reachable, reach.unauthorized, reach.detail, reach.notAllowed], [false, false, why, true])
    const shown = environmentStatus({
      connection: meshConnection(reach),
      compatibility: 'compatible',
      displayName: 'mac-mini',
    })
    assert.deepEqual([shown.words, shown.action], [why, null], 'a list of machines says why, and offers no Retry')

    let asked = false
    await assert.rejects(
      h.mesh.askStudio(connection.id, async () => void (asked = true)),
      { message: why },
    )
    assert.equal(asked, false)
    assert.deepEqual(await h.mesh.windowTicket(connection.id, 'file://'), {
      ok: false,
      code: 'unavailable',
      message: why,
    })
    assert.deepEqual(await h.mesh.readUsage({ connectionId: connection.id, args: {} }), {
      ok: false,
      status: 'offline',
      message: why,
      notAllowed: true,
    })
    assert.deepEqual(
      h.mesh.listConnections().map((each) => each.id),
      [connection.id],
      'the pairing is kept',
    )
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
  const after = await h.mesh.checkReachability(connection.id)
  assert.equal(after.reachability[0]!.reachable, true)
  assert.equal('notAllowed' in after.reachability[0]!, false)
})
