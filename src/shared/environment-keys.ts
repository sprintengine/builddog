// Today's machine keys, as environment routes and chat addresses.
//
// Before environments, each part of the app named a machine its own way: a
// `hostId` (`local`, `wsl:<distro>`), a folder spelled on an SSH machine
// (`ssh://<saved id>/…`), a paired machine's pairing id. Each maps here onto
// one `EnvironmentRoute`, and back where a key has a way back, so a caller can
// move onto routes and addresses on its own, one at a time, and mean exactly
// what the key it replaces meant.
//
// Pure and shared: no fs, no electron.

import {
  isEnvironmentId,
  type EnvironmentId,
  type EnvironmentRoute,
} from '../../packages/studio-protocol/src/environment'
import { environmentOfRoute, type EnvironmentEntry } from './environments'
import { distroOfHostId, executionHostLabel, LOCAL_HOST_ID, wslHostId } from './execution-host'
import type { ExecutionHostId, ExecutionHostSettings } from './execution-host'
import type { MachineRef } from './machine-identity'
import type { SavedSshEnvironment } from './ssh-environments'
import type { MeshConnection } from './tailnet-mesh'
import { tailnetDeviceIsOwners } from './tailnet'
import { copy } from './copy'

// ── Keys to routes, and back ────────────────────────────────────────────────

/** The route a workspace `hostId` names: this machine, or one of its WSL distributions. */
export function environmentRouteOfHostId(hostId: ExecutionHostId): EnvironmentRoute {
  const distro = distroOfHostId(hostId)
  return distro ? { kind: 'wsl', distro } : { kind: 'local' }
}

/** The `hostId` a route is, for a machine on this computer; null for another computer's. */
export function hostIdOfEnvironmentRoute(route: EnvironmentRoute): ExecutionHostId | null {
  if (route.kind === 'local') return LOCAL_HOST_ID
  if (route.kind === 'wsl') return wslHostId(route.distro)
  return null
}

/** The route a pairing with another desktop is (`MeshConnection.id`). */
export function environmentRouteOfMeshConnection(connectionId: string): EnvironmentRoute {
  return { kind: 'tailnet', connection: connectionId }
}

/** The pairing a tailnet route is; null for any other route. */
export function meshConnectionIdOfEnvironmentRoute(route: EnvironmentRoute): string | null {
  return route.kind === 'tailnet' ? route.connection : null
}

// ── Chat addresses ──────────────────────────────────────────────────────────

/** What a client knows of environment ids: its own, and the one each route reaches. */
export type EnvironmentIds = { local: EnvironmentId; ofRoute(route: EnvironmentRoute): EnvironmentId | null }

/** The ids a list of environments (`ENVIRONMENT_CHANNELS.list`) knows; null until it names this machine's. */
export function environmentIdsOf(environments: readonly EnvironmentEntry[]): EnvironmentIds | null {
  const local = environmentOfRoute(environments, { kind: 'local' })?.environmentId ?? null
  if (!local) return null
  return { local, ofRoute: (route) => environmentOfRoute(environments, route)?.environmentId ?? null }
}

// ── Today's records as environment sources ──────────────────────────────────

/**
 * A machine a client knows of, from the record that names it today: the
 * route to it, what the person calls it, how it is drawn (`MachineRef`, from
 * which its mark id follows), and the environment id that record already
 * holds, if any. A record read from disk can hold an id no route can carry;
 * the registry skips such a source (`isEnvironmentRoute`) rather than throw.
 */
export type EnvironmentSource = {
  route: EnvironmentRoute
  displayName: string
  machine: MachineRef
  environmentId: EnvironmentId | null
  /** A container that one chat owns, or that the long-lived agents share, and whether it is stopped while they rest. */
  chatContainer?: { stopped: boolean; residents?: true }
  /** A paired desktop's WSL distribution or SSH machine, reached through that desktop (`relay:`). */
  carriedMachine?: 'wsl' | 'ssh'
  /** A paired desktop that has not made this one the owner's own there (`machine:operate`). */
  guest?: true
}

/** This machine. */
export function localEnvironmentSource(environmentId: EnvironmentId, platform: string): EnvironmentSource {
  return {
    route: { kind: 'local' },
    displayName: executionHostLabel(LOCAL_HOST_ID, platform),
    machine: { kind: 'local' },
    environmentId,
  }
}

/**
 * The WSL distributions turned on as machines, from the per-machine settings.
 * None off Windows. A distribution's id is its server's, and is learned when
 * that server answers, so these carry none.
 */
export function wslEnvironmentSources(
  hosts: Partial<Record<string, ExecutionHostSettings>>,
  platform: string,
): EnvironmentSource[] {
  const sources: EnvironmentSource[] = []
  for (const [id, settings] of Object.entries(hosts)) {
    const distro = distroOfHostId(id, platform)
    if (!distro || settings?.enabled !== true) continue
    const hostId = wslHostId(distro)
    sources.push({
      route: { kind: 'wsl', distro },
      displayName: executionHostLabel(hostId, platform),
      machine: { kind: 'wsl', hostId },
      environmentId: null,
    })
  }
  return sources
}

/** A saved SSH machine, under its label, with the id its server last reported. */
export function sshEnvironmentSource(
  saved: Pick<SavedSshEnvironment, 'id' | 'label' | 'destination' | 'resolved' | 'environmentId'> &
    Partial<Pick<SavedSshEnvironment, 'container'>>,
): EnvironmentSource {
  return {
    ...(saved.container?.chat || saved.container?.residents
      ? {
          chatContainer: {
            stopped: saved.container.stopped === true,
            ...(saved.container.residents ? { residents: true as const } : {}),
          },
        }
      : {}),
    route: { kind: 'ssh', machine: saved.id },
    displayName: saved.label,
    // The host and port every device keys its mark by: what its SSH config
    // resolves to, else what was typed (the renderer's `sshMachineRef`).
    machine: saved.resolved
      ? { kind: 'ssh', host: saved.resolved.hostname, port: saved.resolved.port }
      : { kind: 'ssh', host: saved.destination },
    environmentId: isEnvironmentId(saved.environmentId) ? saved.environmentId : null,
  }
}

/**
 * A chat container that a paired desktop made, as the environment list names
 * it: a `relay:` route through that pairing, by the environment id of the
 * server in the container. It is marked as that desktop is, and kept out of
 * the machine pickers as every chat container is.
 */
export function relayEnvironmentSource(
  via: Pick<MeshConnection, 'id' | 'machineName'>,
  container: { environmentId: string; place: string | null; stopped: boolean },
): EnvironmentSource | null {
  if (!isEnvironmentId(container.environmentId)) return null
  return {
    route: { kind: 'relay', via: via.id, environment: container.environmentId },
    displayName: copy.main.environments.container.chatContainers.containerOn(container.place ?? via.machineName),
    machine: { kind: 'paired', name: via.machineName },
    environmentId: container.environmentId,
    chatContainer: { stopped: container.stopped },
  }
}

/**
 * A place on another of the owner's desktops, learned from the shared list of
 * places, reached through that desktop (`relay:`), under the name that it has
 * on that desktop: a container made by hand, or one of that desktop's WSL
 * distributions or SSH machines, which says so (`carriedMachine`), since the
 * route names no kind.
 */
export function learnedPlaceEnvironmentSource(
  via: Pick<MeshConnection, 'id' | 'machineName'>,
  place: { id: string; name: string; kind: 'container' | 'wsl' | 'ssh' },
): EnvironmentSource | null {
  if (!isEnvironmentId(place.id)) return null
  return {
    route: { kind: 'relay', via: via.id, environment: place.id },
    displayName: place.name,
    machine: { kind: 'paired', name: via.machineName, carried: true },
    environmentId: place.id,
    ...(place.kind === 'container' ? {} : { carriedMachine: place.kind }),
  }
}

/** A desktop paired over the tailnet, under its machine name, with the id its identity answer gave. */
export function meshEnvironmentSource(
  connection: Pick<MeshConnection, 'id' | 'machineName' | 'environmentId'> & Partial<Pick<MeshConnection, 'scopes'>>,
): EnvironmentSource {
  return {
    route: environmentRouteOfMeshConnection(connection.id),
    displayName: connection.machineName,
    machine: { kind: 'paired', name: connection.machineName },
    environmentId: isEnvironmentId(connection.environmentId) ? connection.environmentId : null,
    ...(tailnetDeviceIsOwners(connection.scopes ?? []) ? {} : { guest: true as const }),
  }
}
