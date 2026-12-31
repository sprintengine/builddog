import { useLayoutEffect, useRef } from 'react'

import { usePaneChat } from '../../panels/agentChat/paneChat'
import { openWorkTab, useSubagentViews } from '../../panels/agentChat/subagentViewStack'
import { useWorkViews, workHomeShows } from '../../panels/agentChat/workTabViews'
import { useChatProject } from '../../projects/projectsModel'
import { useSideAgent } from './chatSide'
import { WorkHome } from './panel/WorkHome'

/**
 * The Work tab at the right side of a chat. Its home page is what the chat has
 * going on beside itself: a project's threads and what they made, or an
 * agent's sub-agents, what it made and where its work is. A sub-agent that is
 * opened, from here or from anywhere else, takes the home page's place, with a
 * way back.
 *
 * The sub-agents are drawn by the chat (workTabViews.ts), so the tab is the
 * same for a chat on any machine.
 */
export function WorkTab({ workspaceId, active }: { workspaceId: string; active: boolean }) {
  const { environment, chatId } = usePaneChat(workspaceId)
  const project = useChatProject({ environment, chatId })
  const sideAgent = useSideAgent(workspaceId)
  const rootAgentId = project?.agentId ?? sideAgent ?? ''
  const lent = useWorkViews(workspaceId, rootAgentId)
  const open = useSubagentViews(workspaceId, rootAgentId).length > 0 && lent !== null
  const place = useRef<HTMLDivElement | null>(null)
  const element = lent?.element
  useLayoutEffect(() => {
    const at = place.current
    if (!element || !at) return undefined
    at.append(element)
    const close = openWorkTab(workspaceId, rootAgentId)
    return () => {
      // The chat may have taken it back already, to draw a board over itself.
      if (element.parentNode === at) element.remove()
      close()
    }
  }, [element, workspaceId, rootAgentId])
  const homeShows = active && !open
  useLayoutEffect(() => (homeShows ? workHomeShows(workspaceId) : undefined), [homeShows, workspaceId])
  return (
    // Out of view, nothing here is laid out: a thread that nobody sees draws no replies, and is not read.
    <div data-work-tab={workspaceId} className={active ? 'h-full bg-[color:var(--agent-surface)]' : 'hidden'}>
      <div className={open ? 'hidden' : 'h-full'}>
        <WorkHome workspaceId={workspaceId} rootAgentId={rootAgentId} shows={homeShows} />
      </div>
      <div ref={place} className={open ? 'h-full' : 'hidden'} />
    </div>
  )
}
