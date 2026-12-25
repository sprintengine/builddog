import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { formatEnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import {
  emptyExecutionHostSettings,
  wslHostId,
  type ExecutionHostId,
  type ExecutionHostSettings,
  type ExecutionHostSummary,
} from '../../shared/execution-host'
import type { SshEnvironmentState } from '../../shared/ssh-environments'
import type { MeshMachineReachability } from '../../shared/tailnet-mesh'
import type { LearnedPlace } from '../../shared/shared-places'
import type { TailnetScope } from '../../shared/tailnet'
import { readStudioEnvironmentId } from '../../server/environment/environment-id'
import { meshConnection, sshConnection, wslConnectionReport } from '../../shared/environment-connections'
import { createDesktopEnvironments } from './desktop-environments'

const MINI = '3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a'
const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

/** A list its owner changes, announcing each change as the real owners do. */
function owned<T>(initial: T[]) {
  let items = initial
  const listeners = new Set<() => void>()
  return {
    list: () => items,
    onChanged: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next: T[]) {
      items = next
      for (const listener of listeners) listener()
    },
  }
}

test("the desktop's registry follows each owner: settings, SSH machines and paired desktops", () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-environments-'))
  directories.push(dir)
  let hosts: Partial<Record<ExecutionHostId, ExecutionHostSettings>> = {}
  const hostListeners = new Set<() => void>()
  const ssh = owned<{ id: string; label: string; destination: string; resolved: null; environmentId: string | null }>([
    { id: 'm_box', label: 'build-box', destination: 'dev@build-box', resolved: null, environmentId: null },
  ])
  const mesh = owned<{ id: string; machineName: string; environmentId?: string }>([])
  const environments = createDesktopEnvironments({
    userDataDir: dir,
    platform: 'win32',
    hosts: {
      get: () => hosts,
      onChanged: (listener) => {
        hostListeners.add(listener)
        return () => hostListeners.delete(listener)
      },
    },
    ssh,
    mesh,
  })
  const routes = () => environments.list().map((entry) => entry.routes.map(formatEnvironmentRoute).join(' '))
  // This machine goes by its data directory's id, the one its server says in its welcome.
  assert.equal(environments.list()[0]?.environmentId, readStudioEnvironmentId(dir))
  assert.deepEqual(routes(), ['local', 'ssh:m_box'])

  hosts = { [wslHostId('Ubuntu')]: { ...emptyExecutionHostSettings(), enabled: true } }
  for (const listener of hostListeners) listener()
  mesh.set([{ id: 'tnc_1', machineName: 'mac-mini', environmentId: MINI }])
  assert.deepEqual(routes(), ['local', 'wsl:Ubuntu', 'tailnet:tnc_1', 'ssh:m_box'])

  // The SSH machine turns out to be the paired desktop.
  ssh.set([{ id: 'm_box', label: 'build-box', destination: 'dev@build-box', resolved: null, environmentId: MINI }])
  assert.deepEqual(routes(), ['local', 'wsl:Ubuntu', 'tailnet:tnc_1 ssh:m_box'])
})

test('each owner reports how its machines stand, and Retry asks the owner of the route', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-environments-'))
  directories.push(dir)
  const hosts = { [wslHostId('Ubuntu')]: { ...emptyExecutionHostSettings(), enabled: true } }
  const ssh = owned<{
    id: string
    label: string
    destination: string
    resolved: null
    environmentId: string | null
    state: SshEnvironmentState
    stateText: string
  }>([
    {
      id: 'm_box',
      label: 'build-box',
      destination: 'dev@build-box',
      resolved: null,
      environmentId: null,
      state: 'installing',
      stateText: 'Installing Studio server 0.4.0 (34 MB)',
    },
  ])
  const connected: string[] = []
  const checked: string[] = []
  const refreshed: boolean[] = []
  const mesh = owned<{ id: string; machineName: string; environmentId?: string }>([
    { id: 'tnc_1', machineName: 'mac-mini', environmentId: MINI },
  ])
  const reach = owned<MeshMachineReachability>([
    {
      connectionId: 'tnc_1',
      machineName: 'mac-mini',
      checking: false,
      reachable: false,
      unauthorized: false,
      checkedAt: 20,
      lastReachedAt: 10,
      detail: 'Timed out.',
    },
  ])
  let hostState: ExecutionHostSummary['state'] = 'stopped'
  const hostListeners = new Set<() => void>()
  const environments = createDesktopEnvironments({
    userDataDir: dir,
    platform: 'win32',
    hosts: { get: () => hosts, onChanged: () => () => undefined },
    hostStates: {
      list: async (options) => {
        refreshed.push(options?.refresh === true)
        return {
          hosts: [
            { id: 'local', kind: 'windows', label: 'This PC (Windows)', pathStyle: 'windows', state: 'ready' },
            {
              id: wslHostId('Ubuntu'),
              kind: 'wsl',
              label: 'WSL: Ubuntu',
              pathStyle: 'wsl',
              state: hostState,
              enabled: true,
              wslVersion: 2,
            },
          ],
        }
      },
      subscribe: (listener) => {
        hostListeners.add(listener)
        return () => hostListeners.delete(listener)
      },
    },
    ssh: { ...ssh, connect: async (id) => void connected.push(id) },
    mesh,
    meshReachability: { ...reach, check: async (id) => void checked.push(id) },
  })
  await settle()
  const states = () =>
    environments
      .list()
      .map((entry) => [formatEnvironmentRoute(entry.routes[0]!), entry.connection.state, entry.connection.detail])
  assert.deepEqual(states(), [
    ['local', 'up', 'Always available'],
    ['wsl:Ubuntu', 'unknown', 'Stopped — starts when a workspace needs it · WSL 2'],
    ['tailnet:tnc_1', 'offline', 'Offline'],
    ['ssh:m_box', 'connecting', 'Installing Studio server 0.4.0 (34 MB)'],
  ])

  // Each owner's next word is the list's.
  hostState = 'ready'
  for (const listener of hostListeners) listener()
  reach.set([{ ...reach.list()[0]!, reachable: true, lastReachedAt: 30 }])
  ssh.set([{ ...ssh.list()[0]!, state: 'needs-sign-in', stateText: 'Sign in to build-box' }])
  await settle()
  assert.deepEqual(
    states().map(([route, state]) => [route, state]),
    [
      ['local', 'up'],
      ['wsl:Ubuntu', 'up'],
      ['tailnet:tnc_1', 'up'],
      ['ssh:m_box', 'signed-out'],
    ],
  )
  assert.equal(environments.list()[3]?.connection.remedy, 'Sign in')

  await environments.retry('ssh:m_box')
  await environments.retry('tailnet:tnc_1')
  await environments.retry('wsl:Ubuntu')
  // A route nobody lists is not anyone's to retry.
  await environments.retry('ssh:m_gone')
  assert.deepEqual(connected, ['m_box'])
  assert.deepEqual(checked, ['tnc_1'])
  assert.equal(refreshed.at(-1), true)
})

test('the owners’ states read as connections', () => {
  assert.equal(sshConnection({ state: 'connected', stateText: 'Connected' }).state, 'up')
  assert.equal(sshConnection({ state: 'reconnecting', stateText: 'Reconnecting' }).state, 'connecting')
  assert.equal(sshConnection({ state: 'version-blocked', stateText: 'Runs a newer Studio' }).state, 'offline')
  assert.equal(sshConnection({ state: 'idle', stateText: '' }).state, 'unknown')
  assert.equal(sshConnection({ state: 'idle', stateText: '' }).detail, null)
  assert.deepEqual(sshConnection({ state: 'idle', stateText: 'Acme does not let it.', notAllowed: true }), {
    state: 'offline',
    detail: 'Acme does not let it.',
    lastReachedAt: null,
    notAllowed: true,
  })
  assert.deepEqual(meshConnection(undefined), { state: 'unknown', detail: 'Paired', lastReachedAt: null })
  const reach: MeshMachineReachability = {
    connectionId: 'tnc_1',
    machineName: 'mac-mini',
    checking: true,
    reachable: false,
    unauthorized: false,
    checkedAt: null,
    lastReachedAt: null,
    detail: null,
  }
  assert.equal(meshConnection(reach).state, 'connecting')
  assert.equal(meshConnection({ ...reach, unauthorized: true }).remedy, 'Pair again')
  assert.equal(meshConnection({ ...reach, checking: false, checkedAt: 5, lastReachedAt: 3 }).lastReachedAt, 3)
  const host: ExecutionHostSummary = {
    id: wslHostId('Debian'),
    kind: 'wsl',
    label: 'WSL: Debian',
    pathStyle: 'wsl',
    state: 'unavailable',
    reason: 'This distribution is not installed.',
  }
  assert.deepEqual(wslConnectionReport(host), [
    {
      route: { kind: 'wsl', distro: 'Debian' },
      connection: { state: 'offline', detail: 'This distribution is not installed.', lastReachedAt: null },
    },
  ])
  assert.deepEqual(wslConnectionReport({ ...host, id: 'local', kind: 'windows' }), [])
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test('a machine this desktop holds over SSH is reached by its own route alone, never through a paired desktop', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-environments-'))
  directories.push(dir)
  const BOX = '7d1e2f30-4a5b-4c6d-8e9f-0a1b2c3d4e5f'
  const ssh = owned<{ id: string; label: string; destination: string; resolved: null; environmentId: string | null }>([
    { id: 'm_box', label: 'build-box', destination: 'dev@build-box', resolved: null, environmentId: BOX },
  ])
  const mesh = owned<{ id: string; machineName: string; environmentId?: string }>([
    { id: 'tnc_1', machineName: 'mac-mini', environmentId: MINI },
  ])
  const reach = owned<MeshMachineReachability>([
    {
      connectionId: 'tnc_1',
      machineName: 'mac-mini',
      checking: false,
      reachable: true,
      unauthorized: false,
      checkedAt: 20,
      lastReachedAt: 20,
      detail: null,
    },
  ])
  const environments = createDesktopEnvironments({
    userDataDir: dir,
    platform: 'darwin',
    hosts: { get: () => ({}), onChanged: () => () => undefined },
    ssh,
    mesh,
    meshReachability: { ...reach, check: async () => undefined },
  })
  await settle()
  const box = environments.get(BOX)
  assert.deepEqual(box?.routes.map(formatEnvironmentRoute), ['ssh:m_box'])
  assert.equal(box?.displayName, 'build-box')
  assert.deepEqual(environments.get(MINI)?.routes.map(formatEnvironmentRoute), ['tailnet:tnc_1'])
})

test("a paired desktop's chat containers are listed through it, as chat containers, and never in place of a machine reached here", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-environments-'))
  directories.push(dir)
  const BOX = '7d1e2f30-4a5b-4c6d-8e9f-0a1b2c3d4e5f'
  const CHAT = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d'
  const ssh = owned<{ id: string; label: string; destination: string; resolved: null; environmentId: string | null }>([
    { id: 'm_box', label: 'build-box', destination: 'dev@build-box', resolved: null, environmentId: BOX },
  ])
  const mesh = owned<{ id: string; machineName: string; environmentId?: string }>([
    { id: 'tnc_1', machineName: 'mac-mini', environmentId: MINI },
  ])
  const reach = owned<MeshMachineReachability>([
    {
      connectionId: 'tnc_1',
      machineName: 'mac-mini',
      checking: false,
      reachable: true,
      unauthorized: false,
      checkedAt: 20,
      lastReachedAt: 20,
      detail: null,
      containerChats: [
        { environmentId: CHAT, place: null, stopped: true },
        // What that desktop says of a machine this one reaches itself is not taken.
        { environmentId: BOX, place: 'build-box', stopped: false },
        { environmentId: 'not an id', place: null, stopped: false },
      ],
    },
  ])
  const environments = createDesktopEnvironments({
    userDataDir: dir,
    platform: 'darwin',
    hosts: { get: () => ({}), onChanged: () => () => undefined },
    ssh,
    mesh,
    meshReachability: { ...reach, check: async () => undefined },
  })
  await settle()
  const chat = environments.get(CHAT)
  assert.deepEqual(chat?.routes.map(formatEnvironmentRoute), [`relay:tnc_1.${CHAT}`])
  assert.equal(chat?.displayName, 'Container on mac-mini')
  assert.deepEqual(chat?.chatContainer, { stopped: true })
  assert.equal(chat?.connection.state, 'up')
  assert.deepEqual(environments.get(BOX)?.routes.map(formatEnvironmentRoute), ['ssh:m_box'])
  assert.equal(environments.list().length, 4)
})

test('a container made by hand on a paired desktop is reached through that desktop, under its own name, once the list names it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-environments-'))
  directories.push(dir)
  const SANDBOX = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e'
  const ELSEWHERE = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f'
  const mesh = owned<{ id: string; machineName: string; environmentId?: string }>([
    { id: 'tnc_1', machineName: 'mac-mini', environmentId: MINI },
  ])
  const reach = owned<MeshMachineReachability>([
    {
      connectionId: 'tnc_1',
      machineName: 'mac-mini',
      checking: false,
      reachable: true,
      unauthorized: false,
      checkedAt: 20,
      lastReachedAt: 20,
      detail: null,
    },
  ])
  const learned = owned<LearnedPlace>([])
  const environments = createDesktopEnvironments({
    userDataDir: dir,
    platform: 'darwin',
    hosts: { get: () => ({}), onChanged: () => () => undefined },
    ssh: null,
    mesh,
    meshReachability: { ...reach, check: async () => undefined },
    learnedPlaces: learned,
  })
  await settle()
  assert.equal(environments.get(SANDBOX), null)
  learned.set([
    { id: SANDBOX, name: 'Sandbox', kind: 'container', through: MINI },
    // Made by a desktop that this one is not paired with: nothing reaches it.
    { id: ELSEWHERE, name: 'Other', kind: 'container', through: '3d4e5f6a-7b8c-4d9e-0f1a-2b3c4d5e6f7a' },
  ] as LearnedPlace[])
  await settle()
  const sandbox = environments.get(SANDBOX)
  assert.deepEqual(sandbox?.routes.map(formatEnvironmentRoute), [`relay:tnc_1.${SANDBOX}`])
  assert.equal(sandbox?.displayName, 'Sandbox')
  assert.equal(sandbox?.chatContainer, undefined)
  assert.equal(sandbox?.carriedMachine, undefined)
  assert.equal(sandbox?.connection.state, 'up')
  assert.equal(environments.get(ELSEWHERE), null)
})

test("a paired desktop's WSL distribution and SSH machine are reached through it when this one is the owner's own there, and say what they are", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-environments-'))
  directories.push(dir)
  const DISTRO = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e'
  const BOX = '2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f'
  const MINE = '4e5f6a7b-8c9d-4e0f-1a2b-3c4d5e6f7a8b'
  const GUEST_DESK = '5f6a7b8c-9d0e-4f1a-2b3c-4d5e6f7a8b9c'
  const GUEST_DISTRO = '6a7b8c9d-0e1f-4a2b-3c4d-5e6f7a8b9c0d'
  const mesh = owned<{ id: string; machineName: string; environmentId?: string; scopes?: TailnetScope[] }>([
    { id: 'tnc_1', machineName: 'mac-mini', environmentId: MINI, scopes: ['conversation:operate', 'machine:operate'] },
    // A desktop that granted this one less than the owner's own: it carries this one to none of its machines.
    { id: 'tnc_2', machineName: 'build-box', environmentId: GUEST_DESK, scopes: ['conversation:operate'] },
  ])
  const reach = owned<MeshMachineReachability>(
    ['tnc_1', 'tnc_2'].map((connectionId) => ({
      connectionId,
      machineName: connectionId,
      checking: false,
      reachable: true,
      unauthorized: false,
      checkedAt: 20,
      lastReachedAt: 20,
      detail: null,
    })),
  )
  // This desktop saved one SSH machine itself, and reaches it with its own SSH.
  const ssh = owned([{ id: 'm_mine', label: 'Mine', destination: 'mine', resolved: null, environmentId: MINE }])
  const learned = owned<LearnedPlace>([
    { id: DISTRO, name: 'Ubuntu', kind: 'wsl', through: MINI },
    { id: BOX, name: 'build-box', kind: 'ssh', through: MINI },
    { id: MINE, name: 'Mine there', kind: 'ssh', through: MINI },
    { id: GUEST_DISTRO, name: 'Debian', kind: 'wsl', through: GUEST_DESK },
  ] as LearnedPlace[])
  const environments = createDesktopEnvironments({
    userDataDir: dir,
    platform: 'darwin',
    hosts: { get: () => ({}), onChanged: () => () => undefined },
    ssh,
    mesh,
    meshReachability: { ...reach, check: async () => undefined },
    learnedPlaces: learned,
  })
  await settle()
  const distro = environments.get(DISTRO as never)
  assert.deepEqual(distro?.routes.map(formatEnvironmentRoute), [`relay:tnc_1.${DISTRO}`])
  assert.equal(distro?.displayName, 'Ubuntu')
  assert.equal(distro?.carriedMachine, 'wsl')
  assert.equal(distro?.chatContainer, undefined)
  assert.equal(distro?.connection.state, 'up')
  assert.equal(environments.get(BOX as never)?.carriedMachine, 'ssh')
  // The SSH machine that this desktop reaches itself keeps its own route alone.
  assert.deepEqual(environments.get(MINE as never)?.routes.map(formatEnvironmentRoute), ['ssh:m_mine'])
  assert.equal(environments.get(MINE as never)?.carriedMachine, undefined)
  assert.equal(environments.get(GUEST_DISTRO as never), null)
})
