import React from 'react'

import { useChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { useShowSubagentFamily, useSubagentFamily } from '../../../panels/agentChat/subagentFamilyStore'
import { useScrollEdges } from '../../../ui/useScrollEdges'
import { PermissionsRow, TokensRow } from './ChatPanelFactRows'
import { PanelGroup } from './PanelRow'
import { ProjectDetails } from './ProjectDetails'

/**
 * The home page of a project's Work tab: what the project is, its threads and
 * what they made, and how its own agent runs. It says nothing of changes or a
 * branch, since the work is done in the threads. Out of view it keeps what it
 * last drew and does not ask for the family, which costs a read of the chat on
 * every streamed token (subagentFamilyStore.ts).
 */
export function WorkHome({
  workspaceId,
  rootAgentId,
  shows,
}: {
  workspaceId: string
  rootAgentId: string
  /** Whether a person can see the page. */
  shows: boolean
}) {
  const listRef = React.useRef<HTMLDivElement>(null)
  useScrollEdges(listRef)
  useShowSubagentFamily(workspaceId, shows ? rootAgentId : null)
  const family = useSubagentFamily(workspaceId, rootAgentId)
  const facts = useChatPanelFacts(workspaceId, rootAgentId)
  return (
    <div
      ref={listRef}
      // Focusable, out of the tab order: the way back from a thread whose row is folded away ends here.
      tabIndex={-1}
      data-work-home=""
      // design-tokens-allow: the whole page, focused by code and never by Tab, so it draws no ring
      className="scroll-edge-fade h-full overflow-y-auto focus:outline-none"
    >
      <div className="mx-auto flex w-full max-w-[520px] flex-col gap-3 px-5 py-5">
        <ProjectDetails
          workspaceId={workspaceId}
          rootAgentId={rootAgentId}
          machine={facts?.machine ?? null}
          family={family}
        />
        {facts && (facts.permissions || facts.permissionLabel || facts.tokens) ? (
          <PanelGroup>
            <PermissionsRow facts={facts} />
            <TokensRow facts={facts} />
          </PanelGroup>
        ) : null}
      </div>
    </div>
  )
}
