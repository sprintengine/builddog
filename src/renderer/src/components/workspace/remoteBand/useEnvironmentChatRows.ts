import { useMemo } from 'react'

import type { ModuleEnablementOverrides } from '../../../../../shared/modules/manifest'
import type { Workspace, WorkspaceMode } from '../../../../../shared/workspace'
import type { ConvertedChat } from '../../../../../shared/workspace-sync'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatView } from '../../../../../shared/chat-views'
import { useEnvironments } from '../../../hooks/useEnvironments'
import { reachedOverTailnet } from '../../../studio/environmentStudio'
import { usePendingChatChanges, withPendingChatChanges } from '../../../studio/pendingChatChanges'
import { isHiddenFromRail } from '../../../utils/workspaceVisibility'
import { environmentIdOfRoute } from './environmentChatsNow'
import {
  environmentChatKey,
  environmentChatRows,
  isEnvironmentRecord,
  type RemoteConversation,
} from './remoteSessionsModel'
import { layerIdOfChatView } from '../../../store/windowChatViews'
import { useRemoteSessions } from './useRemoteSessions'

const NO_VIEWS: readonly ChatView[] = []

type LayerState = {
  workspaces: readonly Workspace[]
  chatViews?: readonly ChatView[]
  ownEnvironmentId?: string | null
}

// The other machines' views the windows hold, each with the layer it is, as
// text: a store write that changes none of them (a layout drag, a rename of
// this computer's chat) redraws nothing that reads rows. Kept while the
// records and views are the same objects.
let layersMemo: { workspaces: unknown; chatViews: unknown; text: string } | null = null
function otherMachinesLayers(state: LayerState): string {
  const chatViews = state.chatViews ?? NO_VIEWS
  if (layersMemo && layersMemo.workspaces === state.workspaces && layersMemo.chatViews === chatViews)
    return layersMemo.text
  const others = chatViews.filter((view) => view.route !== null)
  const text = JSON.stringify(
    others.map((view) => [
      view.route,
      view.environmentId,
      view.chatId,
      layerIdOfChatView({ ...state, chatViews }, view),
    ]),
  )
  layersMemo = { workspaces: state.workspaces, chatViews, text }
  return text
}

/**
 * Every followed environment's chats as rows, by address, kept current as
 * each environment's source moves, this computer's own Studio's included: the
 * rows the sidebar draws (the same environments, the same hidden kinds, none
 * of a paired desktop's while this device is off the tailnet), for a list that
 * shows them beside it (the palette), or the chats each has settled (Settings
 * ▸ Settled chats). Each wears the changes asked of it that its list does not
 * say yet (`pendingChatChanges.ts`).
 */
/** A stable empty list, so a store without the field draws the same rows each render. */
const NO_CONVERTED_CHATS: readonly ConvertedChat[] = []

export function useEnvironmentChatRows(
  moduleOverrides: ModuleEnablementOverrides | undefined,
  /** The chats each environment has settled instead (Settings ▸ Settled chats). */
  settled = false,
): readonly RemoteConversation[] {
  const { sources, link } = useRemoteSessions()
  const environments = useEnvironments()
  const pending = usePendingChatChanges()
  // Which layer of this desktop's windows shows each chat (`chatLayersByAddress`).
  const layersText = useWorkspaceStore(otherMachinesLayers)
  // Records here standing for another machine's chat, held in a window or not.
  const elsewhereText = useWorkspaceStore((state) =>
    state.workspaces
      .filter(isEnvironmentRecord)
      .map((workspace) => workspace.id)
      .join('\u0000'),
  )
  // A distribution's chats that are this computer's now (format 10); none
  // before the registry's first snapshot.
  const convertedChats = useWorkspaceStore((state) => state.convertedChats ?? NO_CONVERTED_CHATS)
  const rows = useMemo(
    () =>
      environmentChatRows({
        sources,
        environments,
        layers: layersByAddress(layersText, environmentIdOfRoute(environments, sources)),
        elsewhereRecords: elsewhereText === '' ? [] : elsewhereText.split('\u0000'),
        keptHere: convertedChats.filter((chat) => chat.here),
        hiddenMode: (mode) => mode !== null && isHiddenFromRail({ mode: mode as WorkspaceMode }, moduleOverrides),
        onTailnet: link !== 'down',
        reachedOverTailnet,
        settled,
      }),
    [sources, environments, layersText, elsewhereText, convertedChats, moduleOverrides, link, settled],
  )
  return useMemo(() => withPendingChatChanges(rows, pending), [rows, pending])
}

/** `chatLayersByAddress` of the views `otherMachinesLayers` read. */
function layersByAddress(text: string, idOfRoute: (route: string) => string | null): ReadonlyMap<string, string> {
  const layers = new Map<string, string>()
  for (const [route, environmentId, chatId, layer] of JSON.parse(text) as [string, string | null, string, string][]) {
    const key = environmentChatKey(environmentId ?? idOfRoute(route), route, chatId)
    if (!layers.has(key)) layers.set(key, layer)
  }
  return layers
}
