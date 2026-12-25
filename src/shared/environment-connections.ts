import type { EnvironmentRoute } from '../../packages/studio-protocol/src/environment'
import { environmentRouteOfHostId } from './environment-keys'
import type { EnvironmentConnection } from './environments'
import { executionHostStateWords, type ExecutionHostSummary } from './execution-host'
import type { SshEnvironmentSummary } from './ssh-environments'
import type { MeshMachineReachability } from './tailnet-mesh'
import { copy } from './copy'

// How each kind of machine's own owner says it stands, as an environment's
// connection: the SSH machines' state machine, the
// mesh's reachability checks, the WSL distributions' states. Main's registry
// is fed through these; once the machines are direct environments, their
// connection supervisors report instead and these go.

/** An SSH machine's connection, from its own state machine and in its own words. */
export function sshConnection(
  machine: Partial<Pick<SshEnvironmentSummary, 'state' | 'stateText' | 'notAllowed'>>,
): EnvironmentConnection {
  const detail = machine.stateText?.trim() ? machine.stateText : null
  const at = (state: EnvironmentConnection['state']): EnvironmentConnection => ({ state, detail, lastReachedAt: null })
  if (machine.notAllowed) return { ...at('offline'), notAllowed: true }
  switch (machine.state) {
    case 'connected':
      return at('up')
    case 'resolving':
    case 'connecting':
    case 'asking':
    case 'probing':
    case 'installing':
    case 'starting':
    case 'upgrading':
    case 'reconnecting':
      return at('connecting')
    case 'needs-sign-in':
      return { ...at('signed-out'), remedy: copy.shared.environmentConnections.signIn }
    case 'version-blocked':
    case 'unsupported':
    case 'failed':
    case 'disconnected':
      return at('offline')
    case 'idle':
    case undefined:
      return at('unknown')
  }
}

/** A paired desktop's connection, from the mesh's last reachability check of it. */
export function meshConnection(reach: MeshMachineReachability | undefined): EnvironmentConnection {
  if (!reach) return { state: 'unknown', detail: copy.shared.environmentConnections.paired, lastReachedAt: null }
  // The policy's words stand alone: how long ago the machine answered says nothing about them.
  if (reach.notAllowed) return { state: 'offline', detail: reach.detail, lastReachedAt: null, notAllowed: true }
  if (reach.unauthorized)
    return {
      state: 'signed-out',
      detail: copy.shared.environmentConnections.revokedThisDevice,
      lastReachedAt: reach.lastReachedAt,
      remedy: copy.shared.environmentConnections.pairAgain,
    }
  if (reach.checking && reach.checkedAt === null)
    return { state: 'connecting', detail: copy.shared.environmentConnections.checking, lastReachedAt: null }
  if (reach.checkedAt === null)
    return { state: 'unknown', detail: copy.shared.environmentConnections.paired, lastReachedAt: null }
  if (reach.reachable) return { state: 'up', detail: null, lastReachedAt: null }
  return { state: 'offline', detail: copy.shared.environmentConnections.offline, lastReachedAt: reach.lastReachedAt }
}

/** A WSL distribution's connection, from its state on this PC. Only those turned on as machines are listed. */
export function wslConnectionReport(
  host: ExecutionHostSummary,
): Array<{ route: EnvironmentRoute; connection: EnvironmentConnection }> {
  if (host.kind !== 'wsl') return []
  const route = environmentRouteOfHostId(host.id)
  if (route.kind !== 'wsl') return []
  const detail = executionHostStateWords(host)
  const state: EnvironmentConnection['state'] =
    host.state === 'ready'
      ? 'up'
      : host.state === 'starting'
        ? 'connecting'
        : host.state === 'unavailable'
          ? 'offline'
          : 'unknown'
  return [{ route, connection: { state, detail, lastReachedAt: null } }]
}
