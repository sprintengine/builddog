import { toolError, toolSuccess, type McpToolRegistration } from '../../shared/modules/mcp-tools'
import type { ContainerPlaceView } from '../../shared/containers'
import { copy } from '../../shared/copy'

// The agents' `container.places`: where `conversation.create` can make a chat
// a fresh container (docs/design/container-chats.md), read from the same
// status that Settings › Machines › Containers shows. It only asks: the shell
// starts, installs and signs in to nothing for it.

export type ContainerToolsDeps = {
  /** The places, asked of the shell; absent where this computer makes no containers. */
  places?: () => Promise<ContainerPlaceView[]>
}

export function createContainerTools(deps: ContainerToolsDeps): McpToolRegistration[] {
  return [
    {
      name: 'container.places',
      description:
        'List the places where conversation.create can make a chat a fresh container: this computer, and each ' +
        'SSH machine that this computer is connected to. An SSH machine that is not connected is not listed. Each ' +
        'place says in `ready` whether a container can be made there now, and in `words` how it stands, in the ' +
        'line that Settings shows for it. `imageReady` says whether the image is already there. When it is ' +
        "not, the first container there downloads it, or builds it when it cannot, which can take several minutes. Pass a place's `place` as conversation.create's " +
        '`container.place`. This only asks: it never starts Docker, installs anything or signs in.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async () => {
        if (!deps.places)
          return toolError('unavailable', copy.main.studioRpc.studioConversationBackend.thisComputerMakesNoContainers)
        try {
          return toolSuccess({ places: await deps.places() })
        } catch (error) {
          return toolError(
            'unavailable',
            copy.server.core.containerTools.thePlacesCouldNotBeAsked(
              error instanceof Error ? error.message : String(error),
            ),
          )
        }
      },
    },
  ]
}
