import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { EnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import type { EnvironmentEntry } from '../../shared/environments'
import { UNKNOWN_CONNECTION } from '../../shared/environments'
import { ownSharedPlaces } from './own-places'

// This desktop's own places, from its registry and the records that name
// each machine: what it shares, by which id, and how each is reached.

const LOCAL = 'env-local'

function entry(id: string | null, routes: EnvironmentRoute[], displayName = 'machine'): EnvironmentEntry {
  return {
    environmentId: id,
    displayName,
    routes,
    machine: { kind: 'local' },
    descriptor: null,
    connection: UNKNOWN_CONNECTION,
    compatibility: 'unknown',
  }
}

const environments: EnvironmentEntry[] = [
  entry(LOCAL, [{ kind: 'local' }], 'This Mac'),
  entry('env-ubuntu', [{ kind: 'wsl', distro: 'Ubuntu' }], 'Ubuntu'),
  // Paired, and saved as an SSH machine too: one place.
  entry(
    'env-desk',
    [
      { kind: 'tailnet', connection: 'pairing-desk' },
      { kind: 'ssh', machine: 'saved-desk' },
    ],
    'mac-mini',
  ),
  entry('env-guest', [{ kind: 'tailnet', connection: 'pairing-guest' }]),
  entry('env-introduced', [{ kind: 'tailnet', connection: 'pairing-introduced' }]),
  entry('env-build-box', [{ kind: 'ssh', machine: 'saved-box' }]),
  entry(null, [{ kind: 'ssh', machine: 'saved-never-reached' }]),
  entry('env-hand-made', [{ kind: 'ssh', machine: 'saved-hand-made' }]),
  entry('env-on-box', [{ kind: 'ssh', machine: 'saved-on-box' }]),
  entry('env-residents', [{ kind: 'ssh', machine: 'saved-residents' }]),
  entry('env-chat-container', [{ kind: 'ssh', machine: 'saved-chat-container' }]),
]

test('a machine that the owner named is shared under that name, and a paired desktop under its host name', () => {
  const places = ownSharedPlaces({
    localEnvironmentId: LOCAL,
    environments: [
      {
        ...entry('env-ubuntu', [{ kind: 'wsl', distro: 'Ubuntu' }], 'WSL: Ubuntu'),
        machine: { kind: 'wsl', hostId: 'wsl:Ubuntu' },
      },
      {
        ...entry('env-build-box', [{ kind: 'ssh', machine: 'saved-box' }]),
        machine: { kind: 'ssh', host: 'build-box' },
      },
      {
        ...entry('env-desk', [{ kind: 'tailnet', connection: 'pairing-desk' }]),
        machine: { kind: 'paired', name: 'mac-mini' },
      },
    ],
    mesh: [
      {
        id: 'pairing-desk',
        machineName: 'mac-mini',
        endpoint: 'mac-mini.example.ts.net:4123',
        scopes: ['machine:operate'],
        pairedVia: 'link',
      },
    ],
    ssh: [{ id: 'saved-box', label: 'build-box', destination: 'dev@build-box' }],
    marks: {
      local: { name: 'Studio Mac' },
      'wsl:Ubuntu': { name: 'Linux side' },
      'ssh:build-box': { name: 'Builder' },
      'tailnet:mac-mini': { name: 'Office Mac' },
    },
  })
  assert.deepEqual(
    places.map((place) => place.name),
    ['Linux side', 'mac-mini', 'Builder'],
  )
})

const container = (host: { kind: 'local' } | { kind: 'ssh'; machine: string }, chat?: boolean) => ({
  host,
  name: 'builddog-x',
  image: 'image',
  createdAt: 1,
  ...(chat ? { chat: { workspaceId: 'chat-1' } } : {}),
})

test('it shares its distributions, its own paired machines, its SSH machines and its hand-made containers', () => {
  const places = ownSharedPlaces({
    localEnvironmentId: LOCAL,
    environments,
    mesh: [
      {
        id: 'pairing-desk',
        machineName: 'mac-mini',
        endpoint: 'mac-mini.example.ts.net:4123',
        scopes: ['machine:operate'],
        pairedVia: 'link',
      },
      {
        id: 'pairing-guest',
        machineName: 'build-box',
        endpoint: 'build-box.example.ts.net:4123',
        scopes: ['conversation:read'],
        pairedVia: 'request',
      },
      // Another machine introduced this one there, and lists it itself.
      {
        id: 'pairing-introduced',
        machineName: 'studio-box',
        endpoint: 'studio-box.example.ts.net:4123',
        scopes: ['machine:operate'],
        pairedVia: 'introduction',
      },
    ],
    ssh: [
      { id: 'saved-desk', label: 'Desk', destination: 'mac-mini' },
      { id: 'saved-box', label: 'build-box', destination: 'dev@build-box' },
      { id: 'saved-never-reached', label: 'new', destination: 'new-box' },
      {
        id: 'saved-hand-made',
        label: 'Sandbox',
        destination: 'builddog-a',
        container: container({ kind: 'local' }),
      },
      {
        id: 'saved-on-box',
        label: 'On the box',
        destination: 'builddog-b',
        container: container({ kind: 'ssh', machine: 'saved-box' }),
      },
      {
        id: 'saved-chat-container',
        label: 'Chat',
        destination: 'builddog-c',
        container: container({ kind: 'local' }, true),
      },
      {
        id: 'saved-residents',
        label: "The agents' computer",
        destination: 'builddog-d',
        container: { ...container({ kind: 'local' }), residents: true as const },
      },
    ],
  })
  assert.deepEqual(places, [
    { id: 'env-ubuntu', kind: 'wsl', name: 'Ubuntu', via: LOCAL },
    { id: 'env-desk', kind: 'tailnet', name: 'mac-mini', tailnet: 'mac-mini.example.ts.net:4123' },
    { id: 'env-build-box', kind: 'ssh', name: 'build-box', ssh: 'dev@build-box' },
    { id: 'env-hand-made', kind: 'container', name: 'Sandbox', via: LOCAL },
    { id: 'env-on-box', kind: 'container', name: 'On the box', via: 'env-build-box' },
  ])
})
