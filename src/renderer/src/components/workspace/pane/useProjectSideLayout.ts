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
import { isSideStrip, placeProjectSide, readProjectSide, SIDE_MIN_WIDTH, useProjectSide } from './projectSide'

/**
 * Whether the chat of this workspace is a project's. The projects are listed a
 * moment after the window opens, and a chat that was given its Work tab before
 * is a project's until then too.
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
 * Keeps a project's layout and its right side (projectSide.ts) in step: how
 * wide the layout is, which strips stand in the side, and, the first time that
 * a project's chat is drawn, its Work tab. `follow` is called after each
 * change to the layout.
 */
export function useProjectSideLayout(
  workspaceId: WorkspaceId,
  model: Model | null,
  rootRef: RefObject<HTMLElement | null>,
): { ofProject: boolean; state: SideState; follow: () => void } {
  const ofProject = useIsProjectChat(workspaceId)
  const side = useProjectSide(workspaceId)

  const place = useCallback(() => {
    const width = rootRef.current?.getBoundingClientRect().width ?? 0
    // A workspace out of view has no size, and keeps the side that it had.
    if (!ofProject || !model || width < 1) return
    const all = tabsets(model).filter((tabset) => tabset.getChildren().length > 0)
    const maximised = model.getMaximizedTabset()
    placeProjectSide(workspaceId, {
      narrow: width < SIDE_MIN_WIDTH,
      strips: all.some((tabset) => isSideStrip(model, tabset)),
      behind: maximised instanceof TabSetNode && !isSideStrip(model, maximised),
    })
  }, [model, ofProject, rootRef, workspaceId])

  // Before the first paint, so a project never shows a frame of a side that it hides.
  useLayoutEffect(() => {
    const element = rootRef.current
    place()
    if (!element || !ofProject || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(place)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ofProject, place, rootRef])
  useEffect(() => () => placeProjectSide(workspaceId, null), [workspaceId])

  // Once: a person who closes the tab has it back from the "+", and not by itself.
  const wantsWork = useWorkspaceStore((state) => {
    const view = chatViewOfWorkspace(state, workspaceId)
    return ofProject && view !== undefined && view !== null && !view.paneState?.workSeeded
  })
  useEffect(() => {
    if (!wantsWork) return
    const store = useWorkspaceStore.getState()
    store.seedWorkTab(workspaceId)
    const work = chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.tabs.find(
      (tab) => tab.kind === 'work',
    )
    // In a narrow window the side would come up over the chat that the person opened.
    if (work && readProjectSide(workspaceId)?.narrow === false) requestPaneReveal(workspaceId, work.id)
  }, [wantsWork, workspaceId])

  const state: SideState = !ofProject || !side ? null : !side.shown ? 'hidden' : side.narrow ? 'over' : null
  // The tools are drawn in layers over their slots, which have just moved.
  useLayoutEffect(() => {
    notifyPaneSlotsMoved(workspaceId)
  }, [state, workspaceId])
  return { ofProject, state, follow: place }
}
