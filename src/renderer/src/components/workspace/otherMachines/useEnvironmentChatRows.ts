import { useMemo, useRef } from 'react'

import type { ModuleEnablementOverrides } from '../../../../../shared/modules/manifest'
import type { Workspace, WorkspaceMode } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatView } from '../../../../../shared/chat-views'
import { useEnvironments } from '../../../hooks/useEnvironments'
import { reachedOverTailnet } from '../../../studio/environmentStudio'
import {
  usePendingChatChanges,
  usePendingNewChats,
  usePendingUserMessages,
  withPendingChatChanges,
} from '../../../studio/pendingChatChanges'
import { isHiddenFromRail } from '../../../utils/workspaceVisibility'
import { environmentIdOfRoute } from './environmentChatsNow'
import { environmentChatKey, environmentChatRows, type RemoteConversation } from './remoteSessionsModel'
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
 * say yet, and sits where a message sent to it from here puts it until its
 * list says that message (`pendingChatChanges.ts`).
 */
export function useEnvironmentChatRows(
  moduleOverrides: ModuleEnablementOverrides | undefined,
  /** The chats each environment has settled instead (Settings ▸ Settled chats). */
  settled = false,
): readonly RemoteConversation[] {
  const { sources, link } = useRemoteSessions()
  const environments = useEnvironments()
  const pending = usePendingChatChanges()
  const messages = usePendingUserMessages()
  const made = usePendingNewChats()
  // Which layer of this desktop's windows shows each chat (`chatLayersByAddress`).
  const layersText = useWorkspaceStore(otherMachinesLayers)
  const drawn = useRef<readonly RemoteConversation[]>([])
  const rows = useMemo(() => {
    drawn.current = keepUnchangedRows(
      drawn.current,
      environmentChatRows({
        sources,
        environments,
        layers: layersByAddress(layersText, environmentIdOfRoute(environments, sources)),
        hiddenMode: (mode) => mode !== null && isHiddenFromRail({ mode: mode as WorkspaceMode }, moduleOverrides),
        onTailnet: link !== 'down',
        reachedOverTailnet,
        settled,
        made,
      }),
    )
    return drawn.current
  }, [sources, environments, layersText, moduleOverrides, link, settled, made])
  return useMemo(() => withPendingChatChanges(rows, pending, messages), [rows, pending, messages])
}

/**
 * The rows, each that says what it said before as the same object, and the same
 * list when none moved: every read of any machine makes all of them afresh, and
 * a memoized row draws again for a new object. A row is plain data, built in
 * one order, so its text settles it.
 */
export function keepUnchangedRows(
  before: readonly RemoteConversation[],
  rows: readonly RemoteConversation[],
): readonly RemoteConversation[] {
  const known = new Map(before.map((row) => [row.key, row]))
  const next = rows.map((row) => {
    const prior = known.get(row.key)
    return prior && JSON.stringify(prior) === JSON.stringify(row) ? prior : row
  })
  return next.length === before.length && next.every((row, index) => row === before[index]) ? before : next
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
