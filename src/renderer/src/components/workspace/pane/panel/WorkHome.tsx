import React from 'react'

import { useChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { useShowSubagentFamily, useSubagentFamily } from '../../../panels/agentChat/subagentFamilyStore'
import { useScrollEdges } from '../../../ui/useScrollEdges'
import { TokensRow } from './ChatPanelFactRows'
import { PanelGroup } from './PanelRow'
import { ProjectDetails } from './ProjectDetails'

/**
 * The home page of a project's Work tab: what the project is, its threads and
 * what they made, and the tokens that its own agent has used where that is all
 * that is known. It says nothing of changes or a branch, since the work is done
 * in the threads, and nothing of permissions, which the message box's model
 * menu holds.
 */
export function WorkHome({ workspaceId, rootAgentId }: { workspaceId: string; rootAgentId: string }) {
  const listRef = React.useRef<HTMLDivElement>(null)
  useScrollEdges(listRef)
  useShowSubagentFamily(workspaceId, rootAgentId)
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
        {facts?.tokens ? (
          <PanelGroup>
            <TokensRow facts={facts} />
          </PanelGroup>
        ) : null}
      </div>
    </div>
  )
}
