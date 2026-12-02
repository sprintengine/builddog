import { useSyncExternalStore } from 'react'

import { parseEnvironmentRoute } from '../../../../../../packages/studio-protocol/src/environment'
import { environmentIdsOf } from '../../../../../shared/environment-keys'
import { currentEnvironments, useEnvironments } from '../../../hooks/useEnvironments'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { watchWindowStudioWelcome, windowStudioWelcome } from '../../../studio/windowStudioClient'
import { pairedRoute, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import type { EnvironmentEntry } from '../../../../../shared/environments'
import { chatTargetOfRecord } from '../../../../../shared/chat-views'
import { chatAddressIn, chatAddressOn, type WindowEnvironmentIds } from './chatMemoryKeys'
import type { ChatEnvironment } from './conversationTransport'

// The window's side of filing a chat's memory by its address
// (`chatMemoryKeys.ts`): the environment ids it knows, and the address a chat
// view is at.

const windowApi = (): object | null =>
  typeof window === 'undefined' ? null : ((window.api as object | undefined) ?? null)

/**
 * The ids this window knows: its own Studio's, as its welcome says it (a web
 * tab's Studio is the desktop it reaches), else as the environment list does;
 * every other route's, as the list last said.
 */
export function windowEnvironmentIdsOf(
  environments: readonly EnvironmentEntry[],
  welcomeId: string | null,
): WindowEnvironmentIds {
  const listed = environmentIdsOf(environments)
  const local = welcomeId ?? listed?.local ?? null
  return {
    local,
    ofRoute: (route) => {
      const parsed = parseEnvironmentRoute(route)
      if (!parsed) return null
      // A web tab has no list: its own Studio's route is the desktop it reaches.
      return listed?.ofRoute(parsed) ?? (route === WINDOW_STUDIO_ROUTE ? local : null)
    },
  }
}

function welcomeId(): string | null {
  const api = windowApi()
  return api ? (windowStudioWelcome(api)?.environment.id ?? null) : null
}

/** The environment ids as this window knows them now. */
function windowEnvironmentIds(): WindowEnvironmentIds {
  return windowEnvironmentIdsOf(currentEnvironments(), welcomeId())
}

const watchWelcome = (listener: () => void) => {
  const api = windowApi()
  return api ? watchWindowStudioWelcome(api, listener) : () => undefined
}

/**
 * The address of the chat a view shows, by its id there and the environment
 * its transport reaches: as that Studio's welcome names itself, else as the
 * environment list last named the route (so an offline machine's chat still
 * finds its draft). Null until either says: until then the chat has no
 * welcome, so there is nothing to type into it either.
 */
export function useChatAddress(environment: ChatEnvironment, chatId: string): string | null {
  const environments = useEnvironments()
  const windowId = useSyncExternalStore(watchWelcome, welcomeId, welcomeId)
  const ids = windowEnvironmentIdsOf(environments, windowId)
  return chatAddressIn(environment.id, chatId) ?? chatAddressOn(environment.route ?? null, chatId, ids)
}

/**
 * The address of the chat a window's layer shows: its view's, or for a record
 * a window holds no view of, the one it names; null while it cannot be known
 * (a machine that has not said its id).
 */
export function layerChatAddress(layerId: string): string | null {
  return layerChatAddressOf(layerId, null)
}

/**
 * `layerChatAddress`, or for an agent of a pane in that layer following a
 * paired desktop's chat (`remoteChatRegistry`), that chat's address.
 */
export function layerChatAddressOf(
  layerId: string,
  pane: { connectionId: string; workspaceId: string } | null,
): string | null {
  if (pane) return chatAddressOn(pairedRoute(pane.connectionId), pane.workspaceId, windowEnvironmentIds())
  const state = useWorkspaceStore.getState()
  const view = chatViewOfWorkspace(state, layerId)
  const record = state.workspaces.find((workspace) => workspace.id === layerId)
  const chat = view ?? (record ? chatTargetOfRecord(record) : null)
  if (!chat) return null
  return (
    chatAddressIn(view?.environmentId ?? null, chat.chatId) ??
    chatAddressOn(chat.route, chat.chatId, windowEnvironmentIds())
  )
}
