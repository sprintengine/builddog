import React from 'react'

import { useChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { useShowSubagentFamily, useSubagentFamily } from '../../../panels/agentChat/subagentFamilyStore'
import { useScrollEdges } from '../../../ui/useScrollEdges'
import { useIsProjectChat } from '../useChatSideLayout'
import { ChatDetails } from './ChatDetails'
import { TokensRow } from './ChatPanelFactRows'
import { PanelGroup } from './PanelRow'
import { ProjectDetails } from './ProjectDetails'

/**
 * The home page of a chat's Work tab. A project's says what the project is, its
 * threads and what they made, and the tokens that its own agent has used where
 * that is all that is known. It says nothing of changes or a branch, since the
 * work is done in the threads. Any other chat's is `ChatDetails`. Neither says
 * anything of permissions, which the message box's model menu holds. Out of
 * view it keeps what it last drew and does not ask for the family, which costs
 * a read of the chat on every streamed token (subagentFamilyStore.ts).
 */
export function WorkHome({
  workspaceId,
  rootAgentId,
  shows,
}: {
  workspaceId: string
  /** The agent whose chat the side is about; empty for a layout with none, such as one of shells alone. */
  rootAgentId: string
  /** Whether a person can see the page. */
  shows: boolean
}) {
  const listRef = React.useRef<HTMLDivElement>(null)
  useScrollEdges(listRef)
  useShowSubagentFamily(workspaceId, shows && rootAgentId ? rootAgentId : null)
  const family = useSubagentFamily(workspaceId, rootAgentId)
  const facts = useChatPanelFacts(workspaceId, rootAgentId)
  const ofProject = useIsProjectChat(workspaceId)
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
        {ofProject ? (
          <>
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
          </>
        ) : (
          <ChatDetails workspaceId={workspaceId} agentId={rootAgentId || null} family={family} />
        )}
      </div>
    </div>
  )
}
