import { Actions, TabNode, TabSetNode, type Model } from 'flexlayout-react'
import { useSyncExternalStore } from 'react'

import type { WorkspaceId } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { getModel } from '../../../utils/modelRegistry'
import { dockOfTabset } from './paneDock'

// The right side of a project's chat: the strips that stand beside the chat,
// with the Work tab in one of them. Only a project's chat has a side. Any
// other chat has its agent's card (panel/chatCardStore.ts).
//
// The strips are ordinary strips of the chat's layout. Hiding the side takes
// them off the screen and out of nothing else, so its tabs, their order and an
// open thread are there when it comes back. Where the layout has room for two
// chats, the store keeps whether the side is shown, with the chat's view
// (`paneState.open`). Where it has not, the side takes the chat's place, and
// only when it is asked for, so that a project always opens on its chat there.

/** The narrowest layout that holds a chat and a side, each still a readable column. */
export const SIDE_MIN_WIDTH = 860

type PlacedSide = {
  /** There is no room for the chat and the side at once. */
  narrow: boolean
  /** Any strip stands in the side. */
  strips: boolean
  /** One of the other strips is maximised over it. */
  behind: boolean
}

export type ProjectSide = { shown: boolean; narrow: boolean }

const placed = new Map<WorkspaceId, PlacedSide>()
const asked = new Set<WorkspaceId>()
const listeners = new Set<() => void>()
let revision = 0

function emit(): void {
  revision += 1
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function sideOf(workspaceId: WorkspaceId, open: boolean): ProjectSide | null {
  const side = placed.get(workspaceId)
  if (!side) return null
  return {
    narrow: side.narrow,
    shown: side.strips && !side.behind && (side.narrow ? asked.has(workspaceId) : open),
  }
}

const keptOpen = (workspaceId: WorkspaceId) =>
  chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.open ?? false

/** The side of the chat drawn in this workspace; null for a chat that is no project's. */
export function readProjectSide(workspaceId: WorkspaceId): ProjectSide | null {
  return sideOf(workspaceId, keptOpen(workspaceId))
}

export function useProjectSide(workspaceId: WorkspaceId | null): ProjectSide | null {
  useSyncExternalStore(subscribe, () => revision)
  const open = useWorkspaceStore((state) => chatViewOfWorkspace(state, workspaceId)?.paneState?.open ?? false)
  return workspaceId ? sideOf(workspaceId, open) : null
}

/** A project's layout says how its side stands; null as it goes. */
export function placeProjectSide(workspaceId: WorkspaceId, side: PlacedSide | null): void {
  const before = placed.get(workspaceId)
  if (!side) {
    asked.delete(workspaceId)
    if (placed.delete(workspaceId)) emit()
    return
  }
  if (before && before.narrow === side.narrow && before.strips === side.strips && before.behind === side.behind) return
  placed.set(workspaceId, side)
  // With room for both again, the side that the person was in stays.
  if (!side.narrow && asked.delete(workspaceId)) useWorkspaceStore.getState().setPaneOpen(workspaceId, true)
  emit()
}

// A strip that is off the screen has no size to be placed by, so it stays
// where it was last seen to be.
const lastSeen = new WeakMap<TabSetNode, boolean>()

/** Whether a strip of a project's layout stands in its right side. */
export function isSideStrip(model: Model, tabset: TabSetNode): boolean {
  if (tabset.getRect().width < 1) {
    const known = lastSeen.get(tabset)
    if (known !== undefined) return known
  }
  const dock = dockOfTabset(model, tabset)
  const inSide = dock === 'beside' || dock === 'right'
  lastSeen.set(tabset, inSide)
  return inSide
}

export function showProjectSide(workspaceId: WorkspaceId): void {
  const side = placed.get(workspaceId)
  if (!side) return
  if (!side.narrow) {
    useWorkspaceStore.getState().setPaneOpen(workspaceId, true)
    return
  }
  if (asked.has(workspaceId)) return
  asked.add(workspaceId)
  emit()
}

/** Brings the Work tab forward, and the side with it, making the tab again where it was closed. */
export function showWork(workspaceId: WorkspaceId): void {
  useWorkspaceStore.getState().openPaneTab(workspaceId, { kind: 'work' })
}

function hideProjectSide(workspaceId: WorkspaceId): void {
  const side = placed.get(workspaceId)
  if (!side) return
  if (side.narrow) {
    if (asked.delete(workspaceId)) emit()
  } else useWorkspaceStore.getState().setPaneOpen(workspaceId, false)
}

/** Where the side takes the chat's place, gives it back to the chat. */
export function uncoverProjectChat(workspaceId: WorkspaceId): void {
  if (placed.get(workspaceId)?.narrow) hideProjectSide(workspaceId)
}

function leaveMaximised(workspaceId: WorkspaceId): void {
  const model = getModel(workspaceId)
  const maximised = model?.getMaximizedTabset()
  if (model && maximised) model.doAction(Actions.maximizeToggle(maximised.getId()))
}

/** What the band's button, its shortcut and a press on the chat's pill do in a project's chat. */
export function toggleProjectSide(workspaceId: WorkspaceId): void {
  const side = readProjectSide(workspaceId)
  if (!side) return
  leaveMaximised(workspaceId)
  if (!side.shown) {
    if (placed.get(workspaceId)?.strips) showProjectSide(workspaceId)
    else showWork(workspaceId)
    return
  }
  const focused = document.activeElement
  hideProjectSide(workspaceId)
  // The keyboard would drop to the page with what it was in: it goes to what brings the side back.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const now = document.activeElement
      if (now !== focused && now !== document.body) return
      if (now && now !== document.body && now.checkVisibility?.({ visibilityProperty: true })) return
      document.querySelector<HTMLElement>('[data-pane-switch]')?.focus()
    }),
  )
}

/**
 * Follows what comes forward in a project's layout: a tab in the side brings
 * the side back, and the chat takes its place back from a side that covers it.
 */
export function followSelectedNode(workspaceId: WorkspaceId, model: Model, nodeId: string): void {
  if (!placed.has(workspaceId)) return
  const node = model.getNodeById(nodeId)
  const tabset = node instanceof TabNode ? node.getParent() : node
  if (!(tabset instanceof TabSetNode)) return
  if (isSideStrip(model, tabset)) showProjectSide(workspaceId)
  else uncoverProjectChat(workspaceId)
}

/** For tests: forget every side. */
export function resetProjectSides(): void {
  placed.clear()
  asked.clear()
  emit()
}
