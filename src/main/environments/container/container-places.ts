import type { ContainerHost, ContainerPlaceView, DockerStatus } from '../../../shared/containers'
import { placeLine } from '../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../shared/ssh-environments'
import { copy } from '../../../shared/copy'

// The places where a chat's fresh container can be made, as Settings ›
// Machines › Containers lists them, for the agents' `container.places`
// (docs/design/container-chats.md): this computer (not Windows itself, where
// BuildDog does not drive Docker yet) and each SSH machine that is connected.
// Each place is asked with the status script alone, quietly, so nothing is
// started, installed or signed in to, and the person is asked nothing.

export async function containerPlacesNow(deps: {
  platform: NodeJS.Platform
  /** The saved machines, as Settings reads them. */
  machines: readonly Pick<SshEnvironmentSummary, 'id' | 'state' | 'container'>[]
  hostLabel(host: ContainerHost): string
  status(host: ContainerHost): Promise<DockerStatus>
}): Promise<ContainerPlaceView[]> {
  const places: ContainerHost[] = [
    ...(deps.platform === 'win32' ? [] : [{ kind: 'local' as const }]),
    ...deps.machines
      .filter((machine) => !machine.container && machine.state === 'connected')
      .map((machine) => ({ kind: 'ssh' as const, machine: machine.id })),
  ]
  return Promise.all(
    places.map(async (place) => {
      const status = await deps.status(place)
      return {
        place,
        name: deps.hostLabel(place),
        // As New chat offers a place: Docker answers there, and this build has a server to put in a container.
        ready: status.state === 'ready' && status.noServer !== true,
        words: status.noServer
          ? copy.main.environments.container.containerPlaces.thisBuildHasNoServer
          : placeLine(status),
        imageReady: status.imageReady,
      }
    }),
  )
}
