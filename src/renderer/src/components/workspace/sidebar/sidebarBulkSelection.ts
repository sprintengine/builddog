import { useCallback, useMemo, useState, type RefObject } from 'react'

import { drawnChatKeyOf } from './railChats'
import {
  collapseSelectionTo,
  EMPTY_MULTI_SELECTION,
  extendSelectionTo,
  isMultiSelectionActive,
  pruneSelection,
  toggleSelection,
  type MultiSelection,
} from './multiSelection'

// Selecting several chats in the sidebar at once, to settle, snooze, star or
// retitle them together: Shift-click takes the range from the last clicked
// row, Cmd-click (Ctrl-click off the Mac) adds or drops one row. A plain click
// is what it always was, and ends the selection.
//
// The model is in multiSelection.ts: the chat open in
// front is the cursor, so the first Cmd-click on another row selects the two,
// and the selection layers on top without moving the roving tab stop. The
// order a range is cut from is the rows as drawn, read from the tree when the
// click lands, so a folded project's chats are never swept into it. A chat is
// selected by its key (`RailChat.key`), so another machine's chat, which has no
// record here, is selected as this computer's are.

/** A selected row's fill: the selected surface, as the open chat's, without its edge. */
export const BULK_SELECTED_ROW_CLASS = 'bg-[color:var(--bg-selected)] text-[color:var(--text-strong)]'

type ClickLike = { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; preventDefault(): void }

export type SidebarBulkSelection = {
  /** The selected chats while more than one is; null otherwise. */
  selected: ReadonlySet<string> | null
  /** Whether a row is painted selected: only while a selection of several is held. */
  isSelected(chatKey: string): boolean
  /**
   * A click on a chat row: true when it changed the selection (a modified
   * click), and the row should not open; false for a plain click, which
   * collapses the selection onto the row and opens it as before.
   */
  click(event: ClickLike, chatKey: string): boolean
  clear(): void
  /** Forget chats that left the rail (settled, deleted, moved away). */
  prune(present: ReadonlySet<string>): void
}

/**
 * Cmd on the Mac, Ctrl elsewhere: either is taken on both, since a Ctrl-click
 * on the Mac is the system's right-click and never arrives as a click.
 */
function isToggleClick(event: Pick<ClickLike, 'metaKey' | 'ctrlKey'>): boolean {
  return event.metaKey || event.ctrlKey
}

/** The selectable chats in the tree, as drawn, each once. */
export function drawnChatOrder(root: ParentNode | null, canSelect: (chatKey: string) => boolean): string[] {
  if (!root) return []
  const seen = new Set<string>()
  for (const row of root.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
    const key = drawnChatKeyOf(row)
    if (key && canSelect(key)) seen.add(key)
  }
  return [...seen]
}

export function useSidebarBulkSelection(options: {
  treeRef: RefObject<HTMLElement | null>
  /** The chat open in front, the selection's cursor. */
  cursorKey: string | null
  /** Whether a chat may be selected: one with a row, on any machine. */
  canSelect: (chatKey: string) => boolean
}): SidebarBulkSelection {
  const { treeRef, cursorKey, canSelect } = options
  const [state, setState] = useState<MultiSelection>(EMPTY_MULTI_SELECTION)
  const active = isMultiSelectionActive(state)
  const cursor = cursorKey && canSelect(cursorKey) ? cursorKey : null

  const click = useCallback(
    (event: ClickLike, chatKey: string): boolean => {
      const toggle = isToggleClick(event)
      if (!event.shiftKey && !toggle) {
        setState(collapseSelectionTo(chatKey))
        return false
      }
      // A row that cannot be selected opens as a plain click would.
      if (!canSelect(chatKey)) return false
      event.preventDefault()
      setState((current) =>
        event.shiftKey
          ? extendSelectionTo(current, cursor, chatKey, drawnChatOrder(treeRef.current, canSelect))
          : toggleSelection(current, cursor, chatKey),
      )
      return true
    },
    [canSelect, cursor, treeRef],
  )

  const clear = useCallback(() => setState(EMPTY_MULTI_SELECTION), [])
  const prune = useCallback(
    (present: ReadonlySet<string>) => setState((current) => pruneSelection(current, present)),
    [],
  )

  return useMemo(
    () => ({
      selected: active ? state.keys : null,
      isSelected: (chatKey: string) => active && state.keys!.has(chatKey),
      click,
      clear,
      prune,
    }),
    [active, state.keys, click, clear, prune],
  )
}
