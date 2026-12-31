import { useCallback, useEffect, useLayoutEffect, type RefObject } from 'react'
import { TabSetNode, type Model } from 'flexlayout-react'

import type { WorkspaceId } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { usePaneChat } from '../../panels/agentChat/paneChat'
import { useChatProject } from '../../projects/projectsModel'
import { tabsets } from './paneDock'
import { requestPaneReveal } from './paneReveal'
import { notifyPaneSlotsMoved } from './paneSlots'
import {
  agentOfSide,
  isSideStrip,
  placeChatSide,
  readChatSide,
  SIDE_MIN_WIDTH,
  useChatSide,
  useSideAgent,
} from './chatSide'

/**
 * Whether the chat of this workspace is a project's. The projects are listed a
 * moment after the window opens, and a chat that was shown as a project's once
 * is one until then too.
 */
export function useIsProjectChat(workspaceId: WorkspaceId): boolean {
  const { environment, chatId } = usePaneChat(workspaceId)
  const listed = useChatProject({ environment, chatId }) !== null
  const seeded = useWorkspaceStore((state) => chatViewOfWorkspace(state, workspaceId)?.paneState?.workSeeded === true)
  return listed || seeded
}

/** What the layout is told of its side: hidden, in the chat's place, or null where both stand as they are. */
export type SideState = 'hidden' | 'over' | null

/**
 * Keeps a chat's layout and its right side (chatSide.ts) in step: how wide the
 * layout is, which strips stand in the side, and, the first time that the chat
 * is drawn, its Work tab.
 */
export function useChatSideLayout(
  workspaceId: WorkspaceId,
  model: Model | null,
  rootRef: RefObject<HTMLElement | null>,
): SideState {
  const ofProject = useIsProjectChat(workspaceId)
  const side = useChatSide(workspaceId)
  const hasChat = useSideAgent(workspaceId) !== null

  const place = useCallback(() => {
    const width = rootRef.current?.getBoundingClientRect().width ?? 0
    // A workspace out of view has no size, and keeps the side that it had.
    if (!model || width < 1) return
    const all = tabsets(model).filter((tabset) => tabset.getChildren().length > 0)
    const inSide = all.filter((tabset) => isSideStrip(model, tabset))
    const maximised = model.getMaximizedTabset()
    placeChatSide(workspaceId, {
      narrow: width < SIDE_MIN_WIDTH,
      strips: inSide.length > 0,
      behind: maximised instanceof TabSetNode && !isSideStrip(model, maximised),
      alone: inSide.length > 0 && inSide.length === all.length,
      ofProject,
      agentId: agentOfSide(workspaceId, model),
    })
  }, [model, ofProject, rootRef, workspaceId])

  // Before the first paint, so a chat never shows a frame of a side that it hides.
  useLayoutEffect(() => {
    const element = rootRef.current
    place()
    // Heard here and not from the drawn layout, which hears nothing of the tools that are docked as it is first drawn.
    model?.addChangeListener(place)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    if (element) observer?.observe(element)
    return () => {
      model?.removeChangeListener(place)
      observer?.disconnect()
    }
  }, [model, place, rootRef])
  useEffect(() => () => placeChatSide(workspaceId, null), [workspaceId])

  // Once: a person who closes the tab has it back from the "+", and not by itself.
  const wantsWork = useWorkspaceStore((state) => {
    const view = chatViewOfWorkspace(state, workspaceId)
    if (!view || !hasChat) return false
    return ofProject ? !view.paneState?.workSeeded : !view.paneState?.sideSeeded
  })
  // Before the paint too: a chat from before it had a side had its tools in view, and keeps them there.
  useLayoutEffect(() => {
    if (!wantsWork) return
    const store = useWorkspaceStore.getState()
    const hadTools = model !== null && tabsets(model).some((tabset) => isSideStrip(model, tabset))
    store.seedWorkTab(workspaceId, ofProject ? 'project' : hadTools ? 'shown' : 'hidden')
    if (!ofProject) return
    const work = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.tabs.find(
      (tab) => tab.kind === 'work',
    )
    // In a narrow window the side would come up over the chat that the person opened.
    if (work && readChatSide(workspaceId)?.narrow === false) requestPaneReveal(workspaceId, work.id)
  }, [model, ofProject, wantsWork, workspaceId])

  const state: SideState = !side?.shown ? (side ? 'hidden' : null) : side.narrow ? 'over' : null
  // The tools are drawn in layers over their slots, which have just moved.
  useLayoutEffect(() => {
    notifyPaneSlotsMoved(workspaceId)
  }, [state, workspaceId])
  return state
}
