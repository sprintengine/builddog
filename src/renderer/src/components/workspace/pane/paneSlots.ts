import type { WorkspaceId } from '../../../../../shared/workspace'

// Where each tool tab of a workspace is on screen.
//
// A tool tab (Files, Git, a browser, a terminal, a diff) is a tab of the
// workspace's layout like a chat or a file is, and it can be docked anywhere in
// it. Its body is not drawn inside that tab, though. The layout hides a tab it
// is not showing with `display: none`, and a browser page hidden that way, or
// moved in the tree, goes blank or reloads. So the tab draws an empty slot, and
// the body is drawn by the workspace's pane (WorkspacePaneBody), in a layer that
// is placed over the slot. Parked out of view, a layer keeps its page or its
// terminal exactly as it was.
//
// This module is the meeting point: a slot says where it is, and the pane
// listens.

export type PaneSlotRect = { left: number; top: number; width: number; height: number }

type Listener = () => void

const slots = new Map<string, HTMLElement>()
const listeners = new Map<WorkspaceId, Set<Listener>>()

function slotKey(workspaceId: WorkspaceId, tabId: string): string {
  return `${workspaceId}\u0000${tabId}`
}

/** A tab's slot was drawn (an element) or taken away (null). */
export function registerPaneSlot(workspaceId: WorkspaceId, tabId: string, element: HTMLElement | null): void {
  const key = slotKey(workspaceId, tabId)
  if (element) slots.set(key, element)
  else if (slots.has(key)) slots.delete(key)
  notifyPaneSlotsMoved(workspaceId)
}

/** Something may have moved the slots of a workspace: its layout changed, or the window did. */
export function notifyPaneSlotsMoved(workspaceId: WorkspaceId): void {
  for (const listener of listeners.get(workspaceId) ?? []) listener()
}

export function subscribePaneSlots(workspaceId: WorkspaceId, listener: Listener): () => void {
  let set = listeners.get(workspaceId)
  if (!set) {
    set = new Set()
    listeners.set(workspaceId, set)
  }
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(workspaceId)
  }
}

/** The slot element of a tab, while it is drawn. */
export function paneSlotElement(workspaceId: WorkspaceId, tabId: string): HTMLElement | null {
  return slots.get(slotKey(workspaceId, tabId)) ?? null
}

/**
 * Where a tab's slot is in the window, or null when it is not on screen: the
 * layout is showing another tab in its place, or its workspace is not the one
 * in view. An element under `display: none` measures as nothing.
 */
export function paneSlotRect(workspaceId: WorkspaceId, tabId: string): PaneSlotRect | null {
  const element = slots.get(slotKey(workspaceId, tabId))
  if (!element || !element.isConnected) return null
  const rect = element.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return null
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

/** Whether a tool tab can be seen in its layout right now. */
export function isPaneTabOnScreen(workspaceId: WorkspaceId, tabId: string): boolean {
  return paneSlotRect(workspaceId, tabId) !== null
}
