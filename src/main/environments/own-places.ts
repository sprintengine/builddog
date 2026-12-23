import type { EnvironmentId, EnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import type { OwnSharedPlace } from '../../server/places/shared-places-service'
import type { EnvironmentEntry } from '../../shared/environments'
import { environmentOfRoute } from '../../shared/environments'
import { chosenMachineName, type MachineMarkSettings } from '../../shared/machine-identity'
import type { SavedSshEnvironment } from '../../shared/ssh-environments'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'
import type { MeshConnection } from '../../shared/tailnet-mesh'

// This desktop's own places, for the shared list that its server answers the
// owner's devices with (`places.list`). Read from the registry of places and
// the records that name each machine: the WSL distributions turned on here,
// the desktops paired over the tailnet where this desktop is the owner's own,
// the saved SSH machines, and the containers made by hand.
//
// A place is named by its server's environment id, so one that has never
// answered here is not shared yet. A chat's own container is not shared: it
// belongs to its chat, which the paired devices already reach through this
// desktop (`containerChats.list`). Nor is the container of the long-lived
// agents, which those devices reach through `residents.list`. Nothing here holds a key, a token or a
// login: an SSH machine goes by the destination that the person typed, and a
// paired desktop by its listener on the tailnet.
//
// A distribution, an SSH machine and a container go by the name that the owner
// gave them in Settings › Machines, where they have one, so each device that
// learns the place shows that name. A paired desktop goes by its host name,
// which is what its chosen name is kept under on every one of those devices.

type SavedMachine = Pick<SavedSshEnvironment, 'id' | 'label' | 'destination' | 'container'>
type PairedMachine = Pick<MeshConnection, 'id' | 'machineName' | 'endpoint' | 'scopes' | 'pairedVia'>

export function ownSharedPlaces(input: {
  localEnvironmentId: EnvironmentId
  environments: readonly EnvironmentEntry[]
  ssh: readonly SavedMachine[]
  mesh: readonly PairedMachine[]
  /** The names that the owner gave the machines (`machineMarks`). */
  marks?: MachineMarkSettings | null
}): OwnSharedPlace[] {
  const idOf = (route: EnvironmentRoute) => environmentOfRoute(input.environments, route)?.environmentId ?? null
  const nameOf = (entry: EnvironmentEntry | null, ownName: string): string =>
    (entry && entry.machine.kind !== 'local' && chosenMachineName(entry.machine, input.marks)) || ownName
  const places = new Map<EnvironmentId, OwnSharedPlace>()
  // A machine reached two ways (paired, and saved as an SSH machine) is one
  // place, listed by the first way here: the direct one before SSH.
  const add = (place: OwnSharedPlace) => {
    if (place.id !== input.localEnvironmentId && !places.has(place.id)) places.set(place.id, place)
  }
  for (const entry of input.environments) {
    const wsl = entry.routes.find((route) => route.kind === 'wsl')
    if (wsl && entry.environmentId)
      add({
        id: entry.environmentId,
        kind: 'wsl',
        name: nameOf(entry, entry.displayName),
        via: input.localEnvironmentId,
      })
  }
  for (const connection of input.mesh) {
    // A machine where this desktop is only a guest is someone else's to share.
    if (!tailnetDeviceIsOwners(connection.scopes)) continue
    // A machine that another machine introduced this one to is listed by that
    // machine already, and this one may not introduce others to it.
    if (connection.pairedVia === 'introduction') continue
    const id = idOf({ kind: 'tailnet', connection: connection.id })
    if (id) add({ id, kind: 'tailnet', name: connection.machineName, tailnet: connection.endpoint })
  }
  for (const saved of input.ssh) {
    const id = idOf({ kind: 'ssh', machine: saved.id })
    if (!id) continue
    const name = nameOf(environmentOfRoute(input.environments, { kind: 'ssh', machine: saved.id }), saved.label)
    const container = saved.container
    if (!container) {
      add({ id, kind: 'ssh', name, ssh: saved.destination })
      continue
    }
    if (container.chat || container.residents) continue
    const via =
      container.host.kind === 'local'
        ? input.localEnvironmentId
        : idOf({ kind: 'ssh', machine: container.host.machine })
    if (via) add({ id, kind: 'container', name, via })
  }
  return [...places.values()]
}
