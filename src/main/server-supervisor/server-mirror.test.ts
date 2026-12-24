import assert from 'node:assert/strict'
import { test } from 'vitest'

import { createControlRpc, type ControlRpc } from '../../server/bootstrap/control-rpc'
import { SERVER_EVENTS, SERVER_METHODS, type ServerMirrorState } from '../../server/desktop/server-methods'
import { emptyAgentLaunchSettings } from '../../shared/launch-settings'
import { installGitHostResolver } from '../git-run'
import { installHostRegistry } from '../hosts/host-registry'
import { createRemoteCore } from './remote-core'
import { createServerStateMirror } from './server-mirror'

// What the shell reads of the server out of process: the mirror, fed by the
// server's snapshot and its pushes, and the core proxy over it.

function pair(): { shell: ControlRpc; server: ControlRpc } {
  const shell: ControlRpc = createControlRpc((frame) => setImmediate(() => server.receive(frame)))
  const server: ControlRpc = createControlRpc((frame) => setImmediate(() => shell.receive(frame)))
  return { shell, server }
}

const workspace = (id: string) => ({ id, name: id, folderPath: `/Users/dev/${id}`, agents: {} }) as never

function snapshotWith(ids: string[], cli = 'claude-code'): ServerMirrorState {
  const state = {
    workspaces: ids.map(workspace),
    chatViews: [],
    activeChat: null,
    workspaceWindows: [],
    primaryWorkspaceWindowId: 'primary',
    lastAppliedWorkspaceSyncSequence: ids.length,
  }
  const { lastAppliedWorkspaceSyncSequence: _sequence, ...snapshotState } = state
  return {
    state,
    snapshot: { sequence: ids.length, state: snapshotState },
    launchSettings: {
      settings: { ...emptyAgentLaunchSettings(), lastSelectedCli: cli },
      record: { schemaVersion: 1, revision: 1, settings: emptyAgentLaunchSettings() } as never,
    },
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve)).then(() => new Promise((r) => setImmediate(r)))

test('the mirror is empty until the server answers, then reads its snapshot synchronously', async () => {
  const { shell, server } = pair()
  server.handle(SERVER_METHODS.mirrorSnapshot, () => snapshotWith(['acme']))
  const mirror = createServerStateMirror({ rpc: shell })
  assert.deepEqual(mirror.workspaceSync.getSnapshot().state.workspaces, [])
  await mirror.load()
  await mirror.whenLoaded()
  assert.deepEqual(
    mirror.workspaceSync.getSnapshot().state.workspaces.map((record) => record.folderPath),
    ['/Users/dev/acme'],
  )
  assert.equal(mirror.launchSettings.get().lastSelectedCli, 'claude-code')
})

test('pushes keep it current and reach its subscribers', async () => {
  const { shell, server } = pair()
  server.handle(SERVER_METHODS.mirrorSnapshot, () => snapshotWith([]))
  const mirror = createServerStateMirror({ rpc: shell })
  await mirror.load()
  const seen: string[] = []
  mirror.workspaceSync.subscribeEvents((event) => seen.push(`event:${(event as { type: string }).type}`))
  const records: number[] = []
  mirror.launchSettings.subscribe((record) => records.push(record.revision))
  const next = snapshotWith(['acme', 'build-box'], 'codex')
  server.emit(SERVER_EVENTS.mirrorRegistry, { state: next.state, snapshot: next.snapshot, needsHydration: false })
  server.emit(SERVER_EVENTS.mirrorWorkspaceEvent, { type: 'workspace.created' })
  server.emit(SERVER_EVENTS.mirrorLaunchSettings, {
    settings: next.launchSettings.settings,
    record: { schemaVersion: 1, revision: 2, settings: next.launchSettings.settings },
  })
  await settle()
  assert.deepEqual(seen, ['event:workspace.created'])
  assert.deepEqual(
    mirror.workspaceSync.getSnapshot().state.workspaces.map((record) => record.id),
    ['acme', 'build-box'],
  )
  assert.deepEqual(records, [2])
  assert.equal(mirror.launchSettings.get().lastSelectedCli, 'codex')
})

test("the server's paired desktops reach the shell, from the snapshot and then from each push", async () => {
  const { shell, server } = pair()
  const mini = {
    id: 'tnc_1',
    machineName: 'mac-mini',
    endpoint: '100.64.0.2:8443',
    deviceId: 'dev_1',
    deviceName: 'build-box',
    scopes: ['workspace:read'],
    pairedAt: '2026-11-01T00:00:00.000Z',
    lastConnectedAt: null,
    pairedVia: 'link',
  }
  server.handle(SERVER_METHODS.mirrorSnapshot, () => ({ ...snapshotWith([]), meshConnections: [mini] }) as never)
  const mirror = createServerStateMirror({ rpc: shell })
  assert.deepEqual(mirror.meshConnections.list(), [])
  let heard = 0
  mirror.meshConnections.onChanged(() => (heard += 1))
  await mirror.load()
  assert.deepEqual(
    mirror.meshConnections.list().map((connection) => connection.id),
    ['tnc_1'],
  )
  const environmentId = '3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a'
  server.emit(SERVER_EVENTS.mirrorMeshConnections, [{ ...mini, environmentId }])
  await settle()
  assert.equal(mirror.meshConnections.list()[0]?.environmentId, environmentId)
  // A server with no mesh sends none: nothing is paired, rather than a stale list.
  server.emit(SERVER_EVENTS.mirrorMeshConnections, null)
  await settle()
  assert.deepEqual(mirror.meshConnections.list(), [])
  assert.equal(heard, 3)
})

test('whether each paired desktop answers reaches the shell, from the snapshot and then from each push', async () => {
  const { shell, server } = pair()
  const reach = {
    connectionId: 'tnc_1',
    machineName: 'mac-mini',
    checking: false,
    reachable: true,
    unauthorized: false,
    checkedAt: 10,
    lastReachedAt: 10,
    detail: null,
  }
  server.handle(SERVER_METHODS.mirrorSnapshot, () => ({ ...snapshotWith([]), meshReachability: [reach] }) as never)
  const mirror = createServerStateMirror({ rpc: shell })
  let heard = 0
  mirror.meshReachability.onChanged(() => (heard += 1))
  await mirror.load()
  assert.equal(mirror.meshReachability.list()[0]?.reachable, true)
  server.emit(SERVER_EVENTS.mirrorMeshReachability, [{ ...reach, reachable: false, detail: 'Timed out.' }])
  await settle()
  assert.equal(mirror.meshReachability.list()[0]?.reachable, false)
  // A server with no mesh sends none.
  server.emit(SERVER_EVENTS.mirrorMeshReachability, null)
  await settle()
  assert.deepEqual(mirror.meshReachability.list(), [])
  assert.equal(heard, 3)
})

test("the shell's core is its slice: the mirror, the machines, and the chats' folders", () => {
  const { shell } = pair()
  const mirror = createServerStateMirror({ rpc: shell })
  const core = createRemoteCore({
    rpc: shell,
    mirror,
    whenServing: async () => true,
    isServing: () => true,
    onServing: () => () => undefined,
    shellTransport: () => async () => {
      throw new Error('not in this test')
    },
  })
  assert.equal(core.workspaceSyncService.getSnapshot().state.workspaces.length, 0)
  // The chats and terminals are the server's: the shell's slice holds only their process roots.
  assert.deepEqual(core.processes.lastRoots(), [])
  assert.deepEqual(Object.keys(core).sort(), [
    'agentLaunchSettings',
    'processes',
    'workspaceSyncService',
  ])
  installHostRegistry(null)
  installGitHostResolver(null)
})

test("Diagnostics reads the server's terminal and chat process roots, one poll behind; the browser asks now", async () => {
  const { shell, server } = pair()
  const roots = [
    { sessionId: 'terminal-1', rootPid: 4141, workspaceId: 'acme' },
    { sessionId: 'chat-1', rootPid: 4242, workspaceId: 'acme' },
  ]
  server.handle(SERVER_METHODS.liveRoots, () => roots)
  let serving = true
  const core = createRemoteCore({
    rpc: shell,
    mirror: createServerStateMirror({ rpc: shell }),
    whenServing: async () => serving,
    isServing: () => serving,
    onServing: () => () => undefined,
    shellTransport: () => async () => {
      throw new Error('not in this test')
    },
  })
  assert.deepEqual(core.processes.lastRoots(), [])
  await settle()
  assert.deepEqual(core.processes.lastRoots(), roots)
  assert.deepEqual(await core.processes.roots(), roots)
  // A server that is not serving has no processes to attribute.
  serving = false
  assert.deepEqual(core.processes.lastRoots(), [])
  assert.deepEqual(await core.processes.roots(), [])
  installHostRegistry(null)
  installGitHostResolver(null)
})
