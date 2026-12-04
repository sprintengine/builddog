// Per-window navigation visit history backing mouse and title-bar back/forward
// (browser-style "take me to where I just was"), distinct from the sidebar-order
// cycling of workspace.switch.next/previous. The stack lives in renderer memory
// only — it is transient shell state, never persisted, and each BrowserWindow's
// WorkspaceManager owns its own instance.
//
// An entry is a workspace card, a full-page "door" global surface
// (Design/Automations), or the New chat door. All share the stack so
// Back returns to the previously-visited door, not just the workspace
// underneath it — and so New chat is a place Forward can come back to
// (2026-09-04): before it was an entry,
// Back stepped off the panel to the workspace before it and Forward had
// nowhere to go, and the draft the panel held went with it.
//
// Every entry also holds what the sidebar showed (owner, 2026-12-03: "one
// history entry holds the sidebar and the page together, so Back always
// restores both"). An entry that named only the page brought the chat back
// with Back after Extensions but left the sidebar on the Extensions drawer,
// and the person had to click Home to see their chats again.

import type { SidebarSection } from '../store/slices/settingsSlice'

export type NavHistoryEntry = (
  | {
      readonly kind: 'workspace'
      readonly id: string
      /**
       * A workflow's board the chat shows in its place, and what was opened
       * from it (`boardLocation` in agentChat/subagentViewStack.ts). The board
       * is a stop of its own (owner, 2026-12-03), so Back from it returns to
       * the chat; absent, the chat itself.
       */
      readonly view?: string
    }
  | {
      readonly kind: 'surface'
      readonly id: string
      /**
       * The VIEW of a multi-view door, when it has one — the Extensions door's
       * Plugins / Skills. Without it a step into that door landed
       * on whatever view its `onOpen` reset to, so Back out of Skills came
       * back to Plugins and Skills was unreachable by history at all. It is
       * part of the entry's identity, so moving between two views of one door
       * is a visit like any other.
       */
      readonly view?: string
    }
  | { readonly kind: 'new-chat'; readonly id: 'new-chat' }
) & {
  /**
   * What the sidebar showed there when the person left it: the chats, or the
   * Extensions drawer. Stepping to the entry restores it with the page. It is
   * the entry's state, not its identity: a change of sidebar alone updates the
   * entry it happened on rather than adding a stop where Back would change
   * only the sidebar (leaving a door keeps the drawer, so that stop would be
   * the chat beside the drawer, the very state this fixes). A section with a
   * list of its own (Settings, once it is a page) adds itself to
   * `SidebarSection`; which of its rows is selected is the page's `view`.
   */
  readonly sidebar: SidebarSection
}

/** The one New chat location (a window has at most one New chat door), beside `sidebar`. */
export function newChatNavEntry(sidebar: SidebarSection): NavHistoryEntry {
  return { kind: 'new-chat', id: 'new-chat', sidebar }
}

export interface WorkspaceNavigationHistory {
  readonly entries: readonly NavHistoryEntry[]
  readonly index: number
}

export const EMPTY_WORKSPACE_NAVIGATION_HISTORY: WorkspaceNavigationHistory = {
  entries: [],
  index: -1,
}

export const WORKSPACE_NAVIGATION_HISTORY_CAP = 50

/** Whether two entries are the same place: the same page and view, whatever the sidebar beside it. */
export function sameNavLocation(a: NavHistoryEntry | null | undefined, b: NavHistoryEntry): boolean {
  if (!a || a.kind !== b.kind || a.id !== b.id) return false
  // Two views of one door are two places, and so are a chat and a board in
  // its place; anything with no views compares as it always did (both sides
  // carry `undefined`).
  if (a.kind === 'new-chat') return true
  return a.view === (b as { view?: string }).view
}

/**
 * Record that a location (a workspace or a door surface, beside a sidebar) became active.
 * Re-recording the place at the cursor is not a visit, which is what makes
 * back/forward navigation itself safe to feed back through this function:
 * stepping moves the cursor onto the visited entry first, so the activation
 * effect sees it already current and does not push. The same place beside
 * another sidebar updates the entry at the cursor in place and keeps the
 * forward branch. Any other activation truncates the forward branch (browser
 * semantics) and appends.
 */
export function recordNavigationVisit(
  history: WorkspaceNavigationHistory,
  entry: NavHistoryEntry,
): WorkspaceNavigationHistory {
  const current = history.entries[history.index]
  if (sameNavLocation(current, entry)) {
    if (current.sidebar === entry.sidebar) return history
    const entries = [...history.entries]
    entries[history.index] = entry
    return { entries, index: history.index }
  }
  const entries = [...history.entries.slice(0, history.index + 1), entry]
  const overflow = entries.length - WORKSPACE_NAVIGATION_HISTORY_CAP
  const bounded = overflow > 0 ? entries.slice(overflow) : entries
  return { entries: bounded, index: bounded.length - 1 }
}

/**
 * Move the cursor one navigable visit back (-1) or forward (1). Entries that
 * fail `isNavigable` — closed workspaces, workspaces moved to another window, a
 * door whose module was disabled, or the currently active location re-surfacing
 * through skips — are passed over without being removed; the cap on record
 * bounds the dead weight. Returns null when no navigable visit exists in that
 * direction, leaving the caller's history untouched.
 */
export function stepNavigationHistory(
  history: WorkspaceNavigationHistory,
  direction: -1 | 1,
  isNavigable: (entry: NavHistoryEntry) => boolean,
): { history: WorkspaceNavigationHistory; entry: NavHistoryEntry } | null {
  for (let index = history.index + direction; index >= 0 && index < history.entries.length; index += direction) {
    const entry = history.entries[index]
    if (isNavigable(entry)) {
      return { history: { entries: history.entries, index }, entry }
    }
  }
  return null
}
