import { createContext, useSyncExternalStore } from 'react'

import { giveChatItsPlace } from '../../workspace/pane/chatSide'
import { mountedChatViewFor } from './mountedChatViews'
import { readSubagentViews } from './subagentViewStack'

// What the Work tab of a chat shows when one of its sub-agents is open in it.
//
// The chat draws its sub-agents (`SubagentChatHost`), since they are
// read over that chat's own connection, whichever machine it is on. It draws
// them into an element of its own, and the Work tab (WorkTab.tsx), which
// stands outside the chat's tab, puts that element on the page. While the tab
// is closed the element is on no page, and a sub-agent keeps what it holds.

/**
 * True in a chat that stands in a layout, which has a right side for its
 * sub-agents to open in. A dog bot's chat stands on a page of its own, and has
 * none.
 */
export const HasSideContext = createContext(false)

export type WorkViews = { rootAgentId: string; element: HTMLElement }

const keyOf = (workspaceId: string, rootAgentId: string) => `${workspaceId}\0${rootAgentId}`

const lent = new Map<string, WorkViews>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const say = () => {
  for (const listener of [...listeners]) listener()
}

/** A chat lends the element that its sub-agents are drawn in. Returns what takes it back. */
export function lendWorkViews(workspaceId: string, views: WorkViews): () => void {
  const key = keyOf(workspaceId, views.rootAgentId)
  lent.set(key, views)
  say()
  return () => {
    if (lent.get(key) !== views) return
    lent.delete(key)
    say()
  }
}

/** The sub-agents that a chat draws for its Work tab; null while that chat is not drawn, or has them elsewhere. */
export function useWorkViews(workspaceId: string, rootAgentId: string): WorkViews | null {
  const read = () => lent.get(keyOf(workspaceId, rootAgentId)) ?? null
  return useSyncExternalStore(subscribe, read, read)
}

/** How long a thread that was just opened has to be drawn before the keyboard stays where it is. */
const DRAWN_MS = 2_000

/**
 * Puts the keyboard in what was just opened in the Work tab: a sub-agent's message
 * box, or the way back where there is none. It stops as soon as the person puts
 * the keyboard somewhere else.
 */
export function focusOpenedView(workspaceId: string, rootAgentId: string): void {
  const until = Date.now() + DRAWN_MS
  let last = document.activeElement
  const step = () => {
    const views = lent.get(keyOf(workspaceId, rootAgentId))
    const now = document.activeElement
    if (Date.now() > until || (now !== last && now !== document.body)) return
    const top = views ? readSubagentViews(workspaceId, rootAgentId).at(-1) : undefined
    if (!views || !top) return
    const chat = top.kind === 'chat' ? mountedChatViewFor(workspaceId, top.agentId) : null
    chat?.focusComposer?.()
    if (chat?.isFocused()) return
    const back = views.element.querySelector<HTMLElement>('[data-work-view="top"] [data-work-back]')
    back?.focus()
    last = document.activeElement
    requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

const workTabOf = (workspaceId: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-work-tab]')].find((tab) => tab.dataset.workTab === workspaceId)

/** Puts the keyboard back on the row of the thread that was just left, or on the list where the row is folded away. */
export function focusThreadRow(workspaceId: string, agentId: string | null): void {
  requestAnimationFrame(() => {
    const tab = workTabOf(workspaceId)
    const row = [...(tab?.querySelectorAll<HTMLElement>('[data-project-thread]') ?? [])]
      .find((each) => each.dataset.projectThread === agentId)
      ?.querySelector<HTMLElement>('button')
    row?.focus()
    if (!row || document.activeElement !== row) tab?.querySelector<HTMLElement>('[data-work-home]')?.focus()
  })
}

/** Goes to the chat that the side belongs to, which stands beside the sub-agent that was read. */
export function goToChatBeside(workspaceId: string, rootAgentId: string): void {
  giveChatItsPlace(workspaceId)
  requestAnimationFrame(() => mountedChatViewFor(workspaceId, rootAgentId)?.focusComposer?.())
}

// Where the home page is on screen, which then says what the counts above the message box would.
const homes = new Set<string>()

export function workHomeShows(workspaceId: string): () => void {
  homes.add(workspaceId)
  say()
  return () => {
    homes.delete(workspaceId)
    say()
  }
}

export function useWorkHomeShown(workspaceId: string): boolean {
  return useSyncExternalStore(subscribe, () => homes.has(workspaceId))
}
