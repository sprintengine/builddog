import type { StudioClient } from '../../packages/client-runtime/src/public'
import type { StudioCapability } from '../../packages/studio-protocol/src/handshake'
import { formatEnvironmentRoute } from '../../packages/studio-protocol/src/environment'
import { distroOfHostId, workspaceHostIdOf } from './execution-host'

// The desktop's own client of another environment's Studio, as the callers on
// this computer that act on a chat there ask for it: the gateway's conversation tools, modules'
// conversation service. An SSH machine's is built in main over
// its owner connection (main/environments/environment-client.ts), and in the
// desktop's own server process over a stream main opens for it
// (server/desktop/shell-environment-clients.ts); a WSL distribution's by the
// core that supervises it (server/wsl/wsl-environment-clients.ts). No
// server-to-server call, no routing table: the route is the one the chat's
// address or folder names.

export type EnvironmentClientAnswer =
  { ok: true; client: StudioClient; name: string } | { ok: false; code: string; message: string }

export type EnvironmentClients = {
  /** The client of the environment a route names, connected now if it must be, its paths spelled for this computer. */
  clientFor(route: string, capability?: StudioCapability | null): Promise<EnvironmentClientAnswer>
  /** Hear each route whose machine has just connected (a new server connection). Returns the unsubscriber. */
  onConnected(listener: (route: string) => void): () => void
  /**
   * Keep the connection to a machine open while something is followed on it,
   * for the machines whose connection closes once nothing is asked. `onState`
   * hears whether it is up, any number of times over. Absent, or for another
   * kind of route, the client that `clientFor` answers stays by itself and
   * `StudioClient.closed` says its end. Returns the release.
   */
  hold?(route: string, onState: (up: boolean) => void): () => void
}

/**
 * The WSL distribution something set to run in one runs in, as a route: its
 * `hostId` `wsl:<distro>`, or with none a folder in the distribution; null
 * for This PC (a folder in a distribution picked to run here included),
 * and everywhere off Windows, where a `wsl:` id names nothing.
 */
export function wslRouteOfMachine(
  given: { hostId?: string | null; folderPath?: string | null } | null | undefined,
  platform: string = process.platform,
): string | null {
  const distro = given ? distroOfHostId(workspaceHostIdOf(given), platform) : null
  return distro ? formatEnvironmentRoute({ kind: 'wsl', distro }) : null
}
