import { useSyncExternalStore } from 'react'

import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import type { WorkspaceId } from '../../../../../../shared/workspace'
import { bringChatForward } from '../paneDockActions'
import { readProjectSide, showProjectSide, toggleProjectSide } from '../projectSide'

// Where the agent's card stands, and whether it is up.
//
// The card is about one chat of a workspace: the chat on screen that the
// person is on. Each chat on screen says whether it has room for the card
// beside its text (ChatCardHost.tsx).
//
// With room, the card floats in the chat's corner for as long as the person
// keeps it open. The store keeps that with the chat's view (`paneState.open`),
// for as long as the window has the view. Without room it would stand on the
// text, so it opens from its button as a popover, which is asked for each time
// and is never kept (`asked`). A chat that gains room turns the popover into
// the floating card. A chat that loses room puts the floating card away until
// the room is back, rather than dropping a popover on the text.
//
// A project's chat has no card. What opens or closes the card elsewhere shows
// or hides the right side of a project's chat (projectSide.ts).

type PlacedChat = { agentId: string; fits: boolean }

const placed = new Map<WorkspaceId, readonly PlacedChat[]>()
const asked = new Set<WorkspaceId>()
/** Workspaces whose card was asked for at its subagents, until it has scrolled to them. */
const subagentsAsked = new Set<WorkspaceId>()
const listeners = new Set<() => void>()
let revision = 0

function emit(): void {
  revision += 1
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export type ChatCard = {
  /** The chat that the card is about; null when no chat is on screen. */
  agentId: string | null
  /** Whether that chat has room for the card beside its text. */
  fits: boolean
  shown: boolean
}

const NO_CARD: ChatCard = { agentId: null, fits: false, shown: false }

function cardOf(workspaceId: WorkspaceId, open: boolean, focusedAgentId: string | undefined): ChatCard {
  const chats = placed.get(workspaceId)
  const chat = chats?.find((candidate) => candidate.agentId === focusedAgentId) ?? chats?.[0]
  if (!chat) return NO_CARD
  return { agentId: chat.agentId, fits: chat.fits, shown: chat.fits ? open : asked.has(workspaceId) }
}

export function readChatCard(workspaceId: WorkspaceId): ChatCard {
  const state = useWorkspaceStore.getState()
  return cardOf(
    workspaceId,
    chatViewOfWorkspace(state, workspaceId)?.paneState?.open ?? false,
    state.focusedAgentByWorkspaceId[workspaceId],
  )
}

export function useChatCard(workspaceId: WorkspaceId | null): ChatCard {
  useSyncExternalStore(subscribe, () => revision)
  const open = useWorkspaceStore((state) => chatViewOfWorkspace(state, workspaceId)?.paneState?.open ?? false)
  const focused = useWorkspaceStore((state) => (workspaceId ? state.focusedAgentByWorkspaceId[workspaceId] : undefined))
  return workspaceId ? cardOf(workspaceId, open, focused) : NO_CARD
}

/** With room, a card that was asked for is one that the person keeps open. */
function settle(workspaceId: WorkspaceId): void {
  if (!asked.has(workspaceId) || !readChatCard(workspaceId).fits) return
  asked.delete(workspaceId)
  useWorkspaceStore.getState().setPaneOpen(workspaceId, true)
}

/** A chat on screen says whether the card fits beside its text; null when it leaves the screen. */
export function placeChat(workspaceId: WorkspaceId, agentId: string, fits: boolean | null): void {
  const chats = placed.get(workspaceId) ?? []
  const at = chats.findIndex((chat) => chat.agentId === agentId)
  if (fits === null ? at === -1 : chats[at]?.fits === fits) return
  const next =
    fits === null
      ? chats.filter((chat) => chat.agentId !== agentId)
      : at === -1
        ? [...chats, { agentId, fits }]
        : chats.map((chat) => (chat.agentId === agentId ? { agentId, fits } : chat))
  if (next.length > 0) placed.set(workspaceId, next)
  else placed.delete(workspaceId)
  settle(workspaceId)
  emit()
}

/** Opens the card, bringing a chat forward when none is on screen. */
export function showChatCard(workspaceId: WorkspaceId, at?: 'subagents'): void {
  if (readProjectSide(workspaceId)) return showProjectSide(workspaceId)
  if (readChatCard(workspaceId).agentId === null && !bringChatForward(workspaceId)) return
  asked.add(workspaceId)
  if (at) subagentsAsked.add(workspaceId)
  settle(workspaceId)
  emit()
}

/** Puts the popover away. The floating card that the person keeps open is left as it is. */
export function dismissChatCard(workspaceId: WorkspaceId): void {
  subagentsAsked.delete(workspaceId)
  if (asked.delete(workspaceId)) emit()
}

/** What the band's button, its shortcut and a press on the chat's pill do. */
export function toggleChatCard(workspaceId: WorkspaceId): void {
  if (readProjectSide(workspaceId)) return toggleProjectSide(workspaceId)
  const card = readChatCard(workspaceId)
  if (!card.shown) {
    showChatCard(workspaceId)
    return
  }
  if (!card.fits) {
    dismissChatCard(workspaceId)
    return
  }
  // Focus inside the card would drop to the page with it: it goes to where the card opens again.
  if (document.activeElement?.closest('[data-chat-card]'))
    document.querySelector<HTMLElement>('[data-pane-switch]')?.focus()
  useWorkspaceStore.getState().setPaneOpen(workspaceId, false)
}

/** Whether the card was asked for at its subagents. */
export function useSubagentsAsked(workspaceId: WorkspaceId): boolean {
  return useSyncExternalStore(subscribe, () => subagentsAsked.has(workspaceId))
}

export function subagentsShown(workspaceId: WorkspaceId): void {
  if (subagentsAsked.delete(workspaceId)) emit()
}

/** For tests: forget every chat and every ask. */
export function resetChatCards(): void {
  placed.clear()
  asked.clear()
  subagentsAsked.clear()
  emit()
}
