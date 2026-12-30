import { useLayoutEffect, useRef } from 'react'

import { usePaneChat } from '../../panels/agentChat/paneChat'
import { openWorkTab, useSubagentViews } from '../../panels/agentChat/subagentViewStack'
import { useWorkViews, workHomeShows } from '../../panels/agentChat/workTabViews'
import { useChatProject } from '../../projects/projectsModel'
import { WorkHome } from './panel/WorkHome'

/**
 * The Work tab at the right side of a project's chat. Its home page is the
 * project's threads and what they made. A thread that is opened, from here or
 * from anywhere else, takes the home page's place, with a way back.
 *
 * The threads are drawn by the project's chat (workTabViews.ts), so the tab is
 * the same for a project on any machine.
 */
export function WorkTab({ workspaceId, active }: { workspaceId: string; active: boolean }) {
  const { environment, chatId } = usePaneChat(workspaceId)
  const project = useChatProject({ environment, chatId })
  const lent = useWorkViews(workspaceId)
  const rootAgentId = lent?.rootAgentId ?? project?.agentId ?? ''
  const open = useSubagentViews(workspaceId, rootAgentId).length > 0 && lent !== null
  const place = useRef<HTMLDivElement | null>(null)
  const element = lent?.element
  useLayoutEffect(() => {
    if (!element) return undefined
    place.current?.append(element)
    const close = openWorkTab(workspaceId, rootAgentId)
    return () => {
      element.remove()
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
