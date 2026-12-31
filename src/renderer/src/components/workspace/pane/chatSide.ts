import { Actions, DockLocation, TabNode, TabSetNode, type Model } from 'flexlayout-react'
import { useSyncExternalStore } from 'react'

import type { WorkspaceId } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { getModel } from '../../../utils/modelRegistry'
import { chatTabset, dockOfTabset, isConversationTab, paneTabIdOfNode, revealNode, tabsets } from './paneDock'
import { subscribePaneSlots } from './paneSlots'

// The right side of a chat: the strips that stand beside the chat, with the
// Work tab in one of them. Every chat has one. A project's is shown from the
// start, and any other chat's stays hidden until the person opens it, or opens
// something in it.
//
// The strips are ordinary strips of the chat's layout. Hiding the side takes
// them off the screen and out of nothing else, so its tabs, their order and an
// open sub-agent are there when it comes back. Where the layout has room for two
// chats, the store keeps whether the side is shown, with the chat's view
// (`paneState.open`). Where it has not, the side takes the chat's place, and
// only when it is asked for, so that a chat always opens on itself there.

/** The narrowest layout that holds a chat and a side, each still a readable column. */
export const SIDE_MIN_WIDTH = 860

type PlacedSide = {
  /** There is no room for the chat and the side at once. */
  narrow: boolean
  /** Any strip stands in the side. */
  strips: boolean
  /** One of the other strips is maximised over it. */
  behind: boolean
  /** Nothing stands outside the side: the chat's own tab is closed. Hiding the side would leave nothing. */
  alone: boolean
  /** The chat is a project's. */
  ofProject: boolean
  /** The chat that the side is about: the one that the person is on. Null for a layout with none. */
  agentId: string | null
}

export type ChatSide = { shown: boolean; narrow: boolean }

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

function sideOf(workspaceId: WorkspaceId, open: boolean): ChatSide | null {
  const side = placed.get(workspaceId)
  if (!side) return null
  return {
    narrow: side.narrow,
    shown: side.strips && !side.behind && (side.alone || (side.narrow ? asked.has(workspaceId) : open)),
  }
}

const keptOpen = (workspaceId: WorkspaceId) =>
  chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.paneState?.open ?? false

/** The side of the chat drawn in this workspace; null while its layout is not drawn. */
export function readChatSide(workspaceId: WorkspaceId): ChatSide | null {
  return sideOf(workspaceId, keptOpen(workspaceId))
}

export function useChatSide(workspaceId: WorkspaceId | null): ChatSide | null {
  useSyncExternalStore(subscribe, () => revision)
  const open = useWorkspaceStore((state) => chatViewOfWorkspace(state, workspaceId)?.paneState?.open ?? false)
  return workspaceId ? sideOf(workspaceId, open) : null
}

/** Whether the chat drawn in this workspace is a project's. */
export const sideIsProjects = (workspaceId: WorkspaceId): boolean => placed.get(workspaceId)?.ofProject ?? false

/** The agent whose chat the side is about, where a workspace holds more than one. */
export function useSideAgent(workspaceId: WorkspaceId): string | null {
  return useSyncExternalStore(subscribe, () => placed.get(workspaceId)?.agentId ?? null)
}

/** A chat's layout says how its side stands; null as it goes. */
export function placeChatSide(workspaceId: WorkspaceId, side: PlacedSide | null): void {
  const before = placed.get(workspaceId)
  if (!side) {
    asked.delete(workspaceId)
    if (placed.delete(workspaceId)) emit()
    return
  }
  if (before && (Object.keys(side) as (keyof PlacedSide)[]).every((key) => before[key] === side[key])) return
  placed.set(workspaceId, side)
  // With room for both again, the side that the person was in stays.
  if (!side.narrow && asked.delete(workspaceId)) useWorkspaceStore.getState().setPaneOpen(workspaceId, true)
  emit()
}

/** The agent whose chat a tab holds; null for any other tab. */
function agentOfTab(node: unknown): string | null {
  if (!isConversationTab(node)) return null
  const config = node.getConfig() as { agentId?: string; remoteAgentId?: string } | undefined
  return config?.agentId ?? config?.remoteAgentId ?? node.getId()
}

/**
 * The chat of a layout that the person is on: the one in the strip they were in
 * last, or else the one that the side was about, while each is in view.
 */
export function agentOfSide(workspaceId: WorkspaceId, model: Model): string | null {
  const active = agentOfTab(model.getActiveTabset()?.getSelectedNode())
  if (active) return active
  const strips = tabsets(model)
  const before = placed.get(workspaceId)?.agentId ?? useWorkspaceStore.getState().focusedAgentByWorkspaceId[workspaceId]
  const inView = strips.flatMap((strip) => agentOfTab(strip.getSelectedNode()) ?? [])
  const all = strips.flatMap((strip) => strip.getChildren().flatMap((node) => agentOfTab(node) ?? []))
  for (const agents of [inView, all]) {
    if (before && agents.includes(before)) return before
    if (agents[0]) return agents[0]
  }
  return null
}

// A strip that is off the screen has no size to be placed by, so it stays
// where it was last seen to be.
const lastSeen = new WeakMap<TabSetNode, boolean>()

/** Whether a strip of a chat's layout stands in its right side. */
export function isSideStrip(model: Model, tabset: TabSetNode): boolean {
  // An agent in a terminal, or a shell with a tab like one, is what the layout is for and never beside it.
  if (tabset.getChildren().some((node) => node instanceof TabNode && node.getComponent() === 'terminal')) return false
  if (tabset.getRect().width < 1) {
    const known = lastSeen.get(tabset)
    if (known !== undefined) return known
  }
  const dock = dockOfTabset(model, tabset)
  const inSide = dock === 'beside' || dock === 'right'
  lastSeen.set(tabset, inSide)
  return inSide
}

/**
 * Whether a tab may come forward when an agent asks for it, and not the
 * person. The side stays closed when it is closed, and the chat is never
 * covered. `nodeId` is null for a tab that is still to open in the side.
 */
export function mayComeForward(workspaceId: WorkspaceId, nodeId: string | null): boolean {
  const side = readChatSide(workspaceId)
  if (!side) return false
  const model = getModel(workspaceId)
  const node = nodeId ? model?.getNodeById(nodeId) : undefined
  const tabset = node instanceof TabNode ? node.getParent() : undefined
  if (!model || !(tabset instanceof TabSetNode) || isSideStrip(model, tabset)) return side.shown
  return !side.narrow && dockOfTabset(model, tabset) !== 'center'
}

export function showChatSide(workspaceId: WorkspaceId): void {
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

/**
 * Brings the Work tab forward, and the side with it, making the tab again where
 * it was closed. `agentId` is the chat that it is wanted for.
 */
export function showWork(workspaceId: WorkspaceId, agentId?: string): void {
  const side = placed.get(workspaceId)
  if (side && agentId && side.agentId !== agentId) placeChatSide(workspaceId, { ...side, agentId })
  useWorkspaceStore.getState().openPaneTab(workspaceId, { kind: 'work' })
}

function hideChatSide(workspaceId: WorkspaceId): void {
  const side = placed.get(workspaceId)
  if (!side) return
  if (side.narrow) {
    if (asked.delete(workspaceId)) emit()
  } else useWorkspaceStore.getState().setPaneOpen(workspaceId, false)
}

/** Where the side takes the chat's place, gives it back to the chat. */
export function giveChatItsPlace(workspaceId: WorkspaceId): void {
  if (placed.get(workspaceId)?.narrow) hideChatSide(workspaceId)
}

function leaveMaximised(workspaceId: WorkspaceId): void {
  const model = getModel(workspaceId)
  const maximised = model?.getMaximizedTabset()
  if (model && maximised) model.doAction(Actions.maximizeToggle(maximised.getId()))
}

/** What the band's button, its shortcut and a press on the chat's pill do. */
export function toggleChatSide(workspaceId: WorkspaceId): void {
  const side = readChatSide(workspaceId)
  if (!side) return
  leaveMaximised(workspaceId)
  if (!side.shown) {
    if (placed.get(workspaceId)?.strips) showChatSide(workspaceId)
    else showWork(workspaceId)
    return
  }
  const focused = document.activeElement
  hideChatSide(workspaceId)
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

function tabOfAgent(model: Model, agentId: string): TabNode | null {
  const all = tabsets(model).flatMap((strip) => strip.getChildren())
  return all.find((node): node is TabNode => agentOfTab(node) === agentId) ?? null
}

/**
 * Whether an agent's chat is not drawn, and will not be until somebody opens
 * it: its tab is closed, or the window came up with another tab over it. One
 * that is only loading is open.
 */
export function useChatNotOpen(workspaceId: WorkspaceId, agentId: string): boolean {
  const read = () => {
    const model = getModel(workspaceId)
    if (!model) return false
    const tab = tabOfAgent(model, agentId)
    if (!tab) return true
    // The layout draws a tab from the first time that it is seen, and its types leave that out.
    if ((tab as unknown as { isRendered: () => boolean }).isRendered()) return false
    const maximised = model.getMaximizedTabset()
    return !tab.isSelected() || (maximised !== undefined && maximised !== tab.getParent())
  }
  return useSyncExternalStore((listener) => subscribePaneSlots(workspaceId, listener), read)
}

/** Brings an agent's chat forward, in a tab of its own again where that was closed, and keeps the side beside it. */
export function openChatOfAgent(workspaceId: WorkspaceId, agentId: string, name: string): void {
  const model = getModel(workspaceId)
  if (!model) return
  leaveMaximised(workspaceId)
  const tab = tabOfAgent(model, agentId)
  if (tab) revealNode(model, tab.getId())
  else {
    const json = { type: 'tab', name, component: 'agent', config: { agentId } }
    const chats = chatTabset(model)
    const front = chats?.getSelectedNode()
    // With no chat left, the strip may be the one that the person reads a tool in, and the chat goes to the left of it.
    const [to, at] =
      chats && !(front instanceof TabNode && paneTabIdOfNode(front))
        ? [chats.getId(), DockLocation.CENTER]
        : [model.getRootRow()!.getId(), DockLocation.LEFT]
    model.doAction(Actions.addTab(json, to, at, -1, true))
  }
  if (!placed.get(workspaceId)?.narrow) showChatSide(workspaceId)
}

/**
 * Follows what comes forward in a chat's layout: a tab in the side brings
 * the side back, and the chat takes its place back from a side that covers it.
 */
export function followSelectedNode(workspaceId: WorkspaceId, model: Model, nodeId: string): void {
  if (!placed.has(workspaceId)) return
  const node = model.getNodeById(nodeId)
  const tabset = node instanceof TabNode ? node.getParent() : node
  if (!(tabset instanceof TabSetNode)) return
  if (isSideStrip(model, tabset)) showChatSide(workspaceId)
  else giveChatItsPlace(workspaceId)
}

/** For tests: forget every side. */
export function resetChatSides(): void {
  placed.clear()
  asked.clear()
  emit()
}
