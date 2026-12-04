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
// The owner's rule (2026-12-03) is that one history entry holds the sidebar
// and the page together, so Back always restores both. The sidebar follows
// from the page: it lists the chats beside every page but Settings, whose
// sections take its column. So an entry names only the page. Before the
// Extensions drawer left the sidebar, an entry that named only the page
// brought the chat back with Back after Extensions but left the drawer
// beside it.

export type NavHistoryEntry =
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

/** The one New chat location (a window has at most one New chat door). */
export const NEW_CHAT_NAV_ENTRY: NavHistoryEntry = { kind: 'new-chat', id: 'new-chat' }

export interface WorkspaceNavigationHistory {
  readonly entries: readonly NavHistoryEntry[]
  readonly index: number
}

export const EMPTY_WORKSPACE_NAVIGATION_HISTORY: WorkspaceNavigationHistory = {
  entries: [],
  index: -1,
}

export const WORKSPACE_NAVIGATION_HISTORY_CAP = 50

/** Whether two entries are the same place: the same page and view. */
export function sameNavLocation(a: NavHistoryEntry | null | undefined, b: NavHistoryEntry): boolean {
  if (!a || a.kind !== b.kind || a.id !== b.id) return false
  // Two views of one door are two places, and so are a chat and a board in
  // its place; anything with no views compares as it always did (both sides
  // carry `undefined`).
  if (a.kind === 'new-chat') return true
  return a.view === (b as { view?: string }).view
}

/** One door, and one side of the pair has no view yet. */
function viewArriving(a: NavHistoryEntry, b: NavHistoryEntry): boolean {
  if (a.kind !== 'surface' || b.kind !== 'surface' || a.id !== b.id) return false
  return (a.view === undefined) !== (b.view === undefined)
}

/**
 * Record that a location (a workspace or a door surface) became active.
 * Re-recording the place at the cursor is not a visit, which is what makes
 * back/forward navigation itself safe to feed back through this function:
 * stepping moves the cursor onto the visited entry first, so the activation
 * effect sees it already current and does not push. A door whose view has
 * not been published yet is the same place as that door on its view: a door
 * renders once before it says which view it stands on, so the view arriving
 * fills in the entry at the cursor, and a door remounting on Back does not
 * count as a new visit. `inPlace` moves the entry at the cursor to another
 * view of the same door instead of adding a stop. Any other activation
 * truncates the forward branch (browser semantics) and appends.
 */
export function recordNavigationVisit(
  history: WorkspaceNavigationHistory,
  entry: NavHistoryEntry,
  opts?: { readonly inPlace?: boolean },
): WorkspaceNavigationHistory {
  const current = history.entries[history.index]
  if (sameNavLocation(current, entry)) return history
  if (current && viewArriving(current, entry)) {
    if (entry.kind !== 'surface' || entry.view === undefined) return history
    const entries = [...history.entries]
    entries[history.index] = entry
    return { entries, index: history.index }
  }
  if (current && opts?.inPlace && current.kind === 'surface' && entry.kind === 'surface' && current.id === entry.id) {
    // A move to another view of the door already showing that the caller
    // says is not a stop of its own (Settings' sections, walked with the
    // arrow keys). The entry at the cursor takes the new view, and the
    // forward branch goes, as it does for any new visit.
    const entries = [...history.entries.slice(0, history.index), entry]
    return { entries, index: entries.length - 1 }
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
