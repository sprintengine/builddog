import { useCallback, useMemo, useState } from 'react'

import type { WorkspacePaneTab } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { ArtifactPane } from '../../panels/agentChat/artifacts/ArtifactPane'
import { usePaneChat } from '../../panels/agentChat/paneChat'
import { openLinkedSubagent } from '../../panels/agentChat/subagentViewStack'

/** One artifact of the chat's, in its right side. The tab has the artifact's name. */
export function ArtifactTab({
  workspaceId,
  tab,
  active,
}: {
  workspaceId: string
  tab: WorkspacePaneTab
  active: boolean
}) {
  const { artifact } = tab
  // A tab that the window opened with, behind another, is read once it is looked at.
  const [seen, setSeen] = useState(active)
  if (active && !seen) setSeen(true)
  const chat = usePaneChat(workspaceId)
  const rootAgentId = artifact?.rootAgentId ?? ''
  const owner = useMemo(() => ({ workspaceId, rootAgentId, chat }), [workspaceId, rootAgentId, chat])
  const { id, title } = tab
  const onNamed = useCallback(
    (name: string) => {
      if (name !== title) useWorkspaceStore.getState().updatePaneTab(workspaceId, id, { title: name })
    },
    [workspaceId, id, title],
  )
  if (!artifact || !seen) return null
  return (
    <ArtifactPane
      owner={owner}
      opened={artifact}
      onNamed={onNamed}
      onOpenAgent={() => openLinkedSubagent(workspaceId, [rootAgentId, ...artifact.under], artifact.agentId)}
    />
  )
}
