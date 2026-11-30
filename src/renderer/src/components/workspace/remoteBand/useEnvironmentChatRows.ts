import { useMemo } from 'react'

import type { ModuleEnablementOverrides } from '../../../../../shared/modules/manifest'
import type { WorkspaceMode } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { useEnvironments } from '../../../hooks/useEnvironments'
import { reachedOverTailnet } from '../../../studio/environmentStudio'
import { usePendingChatChanges, withPendingChatChanges } from '../../../studio/pendingChatChanges'
import { isHiddenFromRail } from '../../../utils/workspaceVisibility'
import { environmentIdOfRoute } from './environmentChatsNow'
import { chatLayersByAddress, environmentChatRows, type RemoteConversation } from './remoteSessionsModel'
import { useRemoteSessions } from './useRemoteSessions'

/**
 * Every followed environment's chats as rows, by address, kept current as
 * each environment's source moves, this computer's own Studio's included: the
 * rows the sidebar draws (the same environments, the same hidden kinds, none
 * of a paired desktop's while this device is off the tailnet), for a list that
 * shows them beside it (the palette), or the chats each has settled (Settings
 * ▸ Settled chats). Each wears the changes asked of it that its list does not
 * say yet (`pendingChatChanges.ts`).
 */
export function useEnvironmentChatRows(
  moduleOverrides: ModuleEnablementOverrides | undefined,
  /** The chats each environment has settled instead (Settings ▸ Settled chats). */
  settled = false,
): readonly RemoteConversation[] {
  const { sources, link } = useRemoteSessions()
  const environments = useEnvironments()
  const pending = usePendingChatChanges()
  // Which layer of this desktop's windows shows each chat (`chatLayersByAddress`).
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const chatViews = useWorkspaceStore((state) => state.chatViews)
  const ownEnvironmentId = useWorkspaceStore((state) => state.ownEnvironmentId)
  const rows = useMemo(
    () =>
      environmentChatRows({
        sources,
        environments,
        layers: chatLayersByAddress(
          { workspaces, chatViews, ownEnvironmentId },
          environmentIdOfRoute(environments, sources),
        ),
        hiddenMode: (mode) => mode !== null && isHiddenFromRail({ mode: mode as WorkspaceMode }, moduleOverrides),
        onTailnet: link !== 'down',
        reachedOverTailnet,
        settled,
      }),
    [sources, environments, workspaces, chatViews, ownEnvironmentId, moduleOverrides, link, settled],
  )
  return useMemo(() => withPendingChatChanges(rows, pending), [rows, pending])
}
