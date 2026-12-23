import assert from 'node:assert/strict'
import { test } from 'vitest'

import { formatEnvironmentRoute } from '../../packages/studio-protocol/src/environment'
import {
  environmentRouteOfHostId,
  environmentRouteOfMeshConnection,
  hostIdOfEnvironmentRoute,
  localEnvironmentSource,
  meshConnectionIdOfEnvironmentRoute,
  meshEnvironmentSource,
  sshEnvironmentSource,
  wslEnvironmentSources,
} from './environment-keys'
import { emptyExecutionHostSettings, LOCAL_HOST_ID, wslHostId, type ExecutionHostId } from './execution-host'
import { machineIdOf } from './machine-identity'

const LOCAL_ID = '6f1c2a9e-4b7d-4e2f-9a1b-0c3d5e7f9a1b'
const PAIRED_ID = '3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a'

test('a host id is a route on this computer, and back', () => {
  assert.equal(formatEnvironmentRoute(environmentRouteOfHostId(LOCAL_HOST_ID)), 'local')
  assert.equal(formatEnvironmentRoute(environmentRouteOfHostId(wslHostId('Ubuntu-22.04'))), 'wsl:Ubuntu-22.04')
  // A route string for this computer's machines is the host id itself.
  for (const hostId of [LOCAL_HOST_ID, wslHostId('Ubuntu'), wslHostId('Debian')] as ExecutionHostId[]) {
    const route = environmentRouteOfHostId(hostId)
    assert.equal(formatEnvironmentRoute(route), hostId)
    assert.equal(hostIdOfEnvironmentRoute(route), hostId)
  }
  assert.equal(hostIdOfEnvironmentRoute({ kind: 'ssh', machine: 'm1' }), null)
  assert.equal(hostIdOfEnvironmentRoute({ kind: 'tailnet', connection: 'tnc_1' }), null)
})

test('a pairing id is a route, and comes back', () => {
  const route = environmentRouteOfMeshConnection('tnc_AbC123')
  assert.equal(formatEnvironmentRoute(route), 'tailnet:tnc_AbC123')
  assert.equal(meshConnectionIdOfEnvironmentRoute(route), 'tnc_AbC123')
  assert.equal(meshConnectionIdOfEnvironmentRoute({ kind: 'local' }), null)
})

test("today's records are sources, and each machine's mark id follows from its source", () => {
  const local = localEnvironmentSource(LOCAL_ID, 'darwin')
  assert.deepEqual(local, {
    route: { kind: 'local' },
    displayName: 'This Mac',
    machine: { kind: 'local' },
    environmentId: LOCAL_ID,
  })
  assert.equal(machineIdOf(local.machine), null)

  const hosts = {
    [wslHostId('Ubuntu')]: { ...emptyExecutionHostSettings(), enabled: true },
    [wslHostId('Debian')]: { ...emptyExecutionHostSettings(), enabled: false },
    [LOCAL_HOST_ID]: { ...emptyExecutionHostSettings(), enabled: true },
  }
  const wsl = wslEnvironmentSources(hosts, 'win32')
  assert.deepEqual(
    wsl.map((source) => [formatEnvironmentRoute(source.route), source.displayName, machineIdOf(source.machine)]),
    [['wsl:Ubuntu', 'WSL: Ubuntu', 'wsl:Ubuntu']],
  )
  assert.deepEqual(wslEnvironmentSources(hosts, 'darwin'), [], 'no WSL off Windows')

  const ssh = sshEnvironmentSource({
    id: 'ssh_k3J9x',
    label: 'Build box',
    destination: 'dev@build-box',
    resolved: { hostname: 'build-box.example.ts.net', user: 'dev', port: 2222, proxyJump: null },
    environmentId: PAIRED_ID,
  })
  assert.equal(formatEnvironmentRoute(ssh.route), 'ssh:ssh_k3J9x')
  assert.equal(ssh.displayName, 'Build box')
  assert.equal(ssh.environmentId, PAIRED_ID)
  assert.equal(machineIdOf(ssh.machine), 'ssh:build-box.example.ts.net:2222')
  const unresolved = sshEnvironmentSource({
    id: 'm2',
    label: 'm2',
    destination: 'dev@mac-mini',
    resolved: null,
    environmentId: null,
  })
  assert.equal(machineIdOf(unresolved.machine), 'ssh:mac-mini')
  // The long-lived agents' container is marked, so that a window lists neither it nor its chats.
  const agents = sshEnvironmentSource({
    id: 'm3',
    label: "The agents' computer",
    destination: 'builddog-0123456789abcdef',
    resolved: null,
    environmentId: null,
    container: {
      host: { kind: 'local' },
      name: 'builddog-0123456789abcdef',
      image: 'builddog-agent:0123456789ab',
      createdAt: 0,
      residents: true,
      stopped: true,
    },
  })
  assert.deepEqual(agents.chatContainer, { stopped: true, residents: true })
  assert.equal(unresolved.environmentId, null)

  const paired = meshEnvironmentSource({
    id: 'tnc_1',
    machineName: 'mac-mini.example.ts.net',
    environmentId: PAIRED_ID,
  })
  assert.equal(formatEnvironmentRoute(paired.route), 'tailnet:tnc_1')
  assert.equal(paired.environmentId, PAIRED_ID)
  assert.equal(machineIdOf(paired.machine), 'tailnet:mac-mini')
  assert.equal(meshEnvironmentSource({ id: 'tnc_2', machineName: 'build-box' }).environmentId, null)
  // A desktop where this one holds `machine:operate` is the owner's own; any other is a guest's.
  assert.equal(paired.guest, true)
  const owners = meshEnvironmentSource({ id: 'tnc_3', machineName: 'mac-mini', scopes: ['machine:operate'] })
  assert.equal(owners.guest, undefined)
})
