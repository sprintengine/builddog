import { errorMessage } from '../../shared/errors'
import type { StudioClient, StudioClientState } from '../../../packages/client-runtime/src/public'
import { formatEnvironmentRoute, parseEnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import type { StudioCapability } from '../../../packages/studio-protocol/src/handshake'
import type { EnvironmentClients } from '../../shared/environment-clients'
import type { MeshConnection } from '../../shared/tailnet-mesh'
import { copy } from '../../shared/copy'

// A paired desktop's Studio for this computer's own callers (the gateway's
// machine and chat tools), as an SSH machine's is for them
// (`shell-environment-clients.ts`). The connection is the one that the mesh
// already holds to that desktop (`tailnet-mesh-service.ts`): opened with the
// device token that the mesh keeps, on that desktop's tailnet listener, and
// closed by the mesh once it has sat idle. Nothing is opened here.
//
// What a call on it may do is that desktop's grant to this computer, which
// that desktop reads at every request. This side holds no copy of the rule.

/** What these clients ask of the mesh. */
export type PairedDesktopMesh = {
  listConnections(): MeshConnection[]
  askStudio<T>(connectionId: string, work: (client: StudioClient) => Promise<T>, timeoutMs?: number): Promise<T>
  holdStudio(connectionId: string, onState: (state: StudioClientState) => void): () => void
  /** Hear a paired machine that was away answer again. */
  onMachineReached(listener: (connectionId: string) => void): () => void
}

export function createPairedDesktopClients(deps: {
  /** The mesh, once it exists; null on a server that pairs with nothing. */
  mesh: () => PairedDesktopMesh | null
}): EnvironmentClients {
  return {
    // A machine that was away and answers again, as the mesh's own check finds it.
    onConnected: (listener) =>
      deps
        .mesh()
        ?.onMachineReached((connection) => listener(formatEnvironmentRoute({ kind: 'tailnet', connection }))) ??
      (() => undefined),
    hold(route, onState) {
      const parsed = parseEnvironmentRoute(route)
      if (parsed?.kind !== 'tailnet') return () => undefined
      return deps.mesh()?.holdStudio(parsed.connection, (state) => onState(state === 'open')) ?? (() => undefined)
    },
    async clientFor(route, capability: StudioCapability | null = null) {
      const parsed = parseEnvironmentRoute(route)
      const mesh = deps.mesh()
      if (parsed?.kind !== 'tailnet' || !mesh)
        return {
          ok: false,
          code: 'unsupported_route',
          message: copy.server.core.pairedDesktopClients.thatMachineCannotBeReached,
        }
      const connection = mesh.listConnections().find((each) => each.id === parsed.connection)
      if (!connection)
        return { ok: false, code: 'unknown_route', message: copy.server.core.pairedDesktopClients.notPaired }
      try {
        // The mesh hands back its own client of that desktop. Each ask keeps
        // the connection open for the mesh's idle wait, which is far longer
        // than the call that follows takes to be sent.
        const client = await mesh.askStudio(connection.id, async (held) => held)
        if (capability && !client.supports(capability))
          return {
            ok: false,
            code: 'outdated',
            message: copy.server.core.pairedDesktopClients.isOlderThanThisApp(connection.machineName),
          }
        return { ok: true, client, name: connection.machineName }
      } catch (error) {
        return { ok: false, code: 'unavailable', message: errorMessage(error) }
      }
    },
  }
}

/**
 * One set of clients over this computer's own (SSH machines and WSL
 * distributions) and its paired desktops: a `tailnet:` route goes to the
 * mesh, and every other route goes where it went before.
 */
export function withPairedDesktops(
  own: EnvironmentClients | null,
  paired: EnvironmentClients | null,
): EnvironmentClients | null {
  if (!paired) return own
  return {
    onConnected: (listener) => {
      const stops = [own?.onConnected(listener), paired.onConnected(listener)]
      return () => stops.forEach((stop) => stop?.())
    },
    hold: (route, onState) =>
      (parseEnvironmentRoute(route)?.kind === 'tailnet' ? paired : own)?.hold?.(route, onState) ?? (() => undefined),
    clientFor(route, capability) {
      if (parseEnvironmentRoute(route)?.kind === 'tailnet') return paired.clientFor(route, capability)
      return own
        ? own.clientFor(route, capability)
        : Promise.resolve({
            ok: false,
            code: 'unsupported_route',
            message: copy.server.core.pairedDesktopClients.thatMachineCannotBeReached,
          })
    },
  }
}
