import type { ControlRpc } from '../../server/bootstrap/control-rpc'
import {
  SERVER_EVENTS,
  SERVER_METHODS,
  type ServerMirrorLaunchSettings,
  type ServerMirrorRegistry,
  type ServerMirrorState,
} from '../../server/desktop/server-methods'
import {
  emptyAgentLaunchSettings,
  type AgentLaunchSettings,
  type AgentLaunchSettingsRecord,
} from '../../shared/launch-settings'
import type { WorkspaceSyncEvent, WorkspaceSyncSnapshot } from '../../shared/workspace-sync'
import type { MeshConnection, MeshMachineReachability } from '../../shared/tailnet-mesh'

// The shell's read-only copy of what the Studio server owns and the shell
// reads synchronously (phase 6 spec, section 5): the workspace registry, the
// launch settings, and the desktops the server's mesh is paired with. A
// terminal launch, the plugin pass over every workspace and the tours all ask
// these in the middle of their own work, so the answer has to be here already.
// The server pushes each change as it is accepted, and the mirror starts over
// from a fresh snapshot after every server restart.
//
// Reads only: the server writes its own records.

export type ServerStateMirror = {
  /** Load a fresh snapshot (the first `ready`, and every restart's). */
  load(): Promise<void>
  /** Resolves once a snapshot has arrived. */
  whenLoaded(): Promise<void>
  readonly workspaceSync: {
    getSnapshot(): WorkspaceSyncSnapshot
    subscribeEvents(listener: (event: WorkspaceSyncEvent) => void): () => void
  }
  readonly launchSettings: {
    get(): AgentLaunchSettings
    subscribe(listener: (record: AgentLaunchSettingsRecord) => void): () => void
  }
  /** The paired desktops, without credentials, as the environment registry reads them. */
  readonly meshConnections: {
    list(): MeshConnection[]
    onChanged(listener: () => void): () => void
  }
  /** Whether each paired desktop answers, as the environment registry reads their connections. */
  readonly meshReachability: {
    list(): MeshMachineReachability[]
    onChanged(listener: () => void): () => void
  }
}

const EMPTY_SNAPSHOT: WorkspaceSyncSnapshot = {
  sequence: 0,
  state: {
    workspaces: [],
    chatViews: [],
    activeChat: null,
    workspaceWindows: [],
    primaryWorkspaceWindowId: 'primary',
  },
}

export function createServerStateMirror(deps: {
  rpc: Pick<ControlRpc, 'call' | 'on'>
  log?: (line: string) => void
}): ServerStateMirror {
  let snapshot = EMPTY_SNAPSHOT
  let launch: ServerMirrorLaunchSettings = { settings: emptyAgentLaunchSettings(), record: null }
  let meshConnections: MeshConnection[] = []
  let meshReachability: MeshMachineReachability[] = []
  let markLoaded: () => void = () => undefined
  const loaded = new Promise<void>((resolve) => {
    markLoaded = resolve
  })

  // A listener that throws is logged and keeps none of the others from hearing.
  const channel = <T>() => {
    const listeners = new Set<(value: T) => void>()
    return {
      send(value: T): void {
        for (const listener of [...listeners]) {
          try {
            listener(value)
          } catch (error) {
            deps.log?.(`a mirror listener threw: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
      },
      subscribe(listener: (value: T) => void): () => void {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    }
  }
  const events = channel<WorkspaceSyncEvent>()
  const launchRecords = channel<AgentLaunchSettingsRecord>()
  const connectionsChanged = channel<void>()
  const reachabilityChanged = channel<void>()

  const applyRegistry = (next: unknown): void => {
    snapshot = (next as ServerMirrorRegistry).snapshot
  }
  const applyLaunch = (next: unknown): void => {
    const before = launch.record?.revision
    launch = next as ServerMirrorLaunchSettings
    if (launch.record && launch.record.revision !== before) launchRecords.send(launch.record)
  }
  // A server with no mesh sends none.
  const applyConnections = (next: unknown): void => {
    meshConnections = Array.isArray(next) ? (next as MeshConnection[]) : []
    connectionsChanged.send()
  }
  const applyReachability = (next: unknown): void => {
    meshReachability = Array.isArray(next) ? (next as MeshMachineReachability[]) : []
    reachabilityChanged.send()
  }
  deps.rpc.on(SERVER_EVENTS.mirrorRegistry, applyRegistry)
  deps.rpc.on(SERVER_EVENTS.mirrorWorkspaceEvent, (payload) => events.send(payload as WorkspaceSyncEvent))
  deps.rpc.on(SERVER_EVENTS.mirrorLaunchSettings, applyLaunch)
  deps.rpc.on(SERVER_EVENTS.mirrorMeshConnections, applyConnections)
  deps.rpc.on(SERVER_EVENTS.mirrorMeshReachability, applyReachability)

  return {
    async load() {
      const state = await deps.rpc.call<ServerMirrorState>(SERVER_METHODS.mirrorSnapshot)
      applyRegistry(state)
      applyLaunch(state.launchSettings)
      applyConnections(state.meshConnections)
      applyReachability(state.meshReachability)
      markLoaded()
    },
    whenLoaded: () => loaded,
    workspaceSync: { getSnapshot: () => snapshot, subscribeEvents: events.subscribe },
    launchSettings: { get: () => launch.settings, subscribe: launchRecords.subscribe },
    meshConnections: {
      list: () => meshConnections.map((connection) => ({ ...connection, scopes: [...connection.scopes] })),
      onChanged: connectionsChanged.subscribe,
    },
    meshReachability: {
      list: () => meshReachability.map((entry) => ({ ...entry })),
      onChanged: reachabilityChanged.subscribe,
    },
  }
}
