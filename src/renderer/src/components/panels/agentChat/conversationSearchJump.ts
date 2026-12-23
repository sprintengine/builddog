import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConversationTimelineRow } from './conversationTimeline'
import {
  clearConversationJump,
  handJumpToLane,
  usePendingConversationJump,
} from '../../../utils/conversationHistoryNavigation'
import { locateChatItem, revealChatItem, type ChatScroller } from './chatItems'
import { copy } from '../../../../../shared/copy'

export function conversationJumpIndex(rows: readonly ConversationTimelineRow[], seq: number): number {
  const exact = rows.findIndex((row) => row.kind === 'user' && row.entry.seq === seq)
  if (exact >= 0) return exact
  // An orphaned assistant event can still name its checkpoint's user turn.
  return rows.findIndex((row) => row.kind === 'assistant' && row.entry.checkpointTurnSeq === seq)
}

/**
 * Search jumps page backwards through the same bounded transcript API as scrollback. A jump to an item
 * (`openChat`'s `item`) takes the same way, opens what hides the item, and says nothing here when the chat
 * does not hold it: whoever asked is told (`requestConversationItem`).
 */
export function useConversationSearchJump(input: {
  workspaceId: string
  agentId: string
  rows: readonly ConversationTimelineRow[]
  hydrated: boolean
  hasMore: boolean
  loadingEarlier: boolean
  loadEarlier: () => Promise<void>
  scrollToRow: (index: number, id: string) => void
  pauseFollowing: () => void
  reportError: (message: string) => void
  /** What only a jump to an item needs. */
  items: {
    /** Everything that the chat's machine holds now has arrived, so an item that is not here may be missing. */
    caughtUp: boolean
    /** Draw what a chat that nobody can see holds back (`useConversationSession`), which may be the item. */
    catchUp: () => void
    /** Whether the view keeps to the end, and the way back to that for a jump that found nothing. */
    following: () => boolean
    resumeFollowing: () => void
    /** Bring the chat itself forward when a sub-agent's view is drawn over it. */
    uncover: () => void
    openFolds: (ids: readonly string[]) => void
    /** Open a sub-agent's own view; null where the chat is drawn without one. */
    openLane: ((laneId: string, label: string) => void) | null
    scroller: () => ChatScroller | null
  }
}) {
  const pending = usePendingConversationJump(input.workspaceId, input.agentId)
  const [flashRowId, setFlashRowId] = useState<string | null>(null)
  const [fetching, setFetching] = useState(false)
  // The jump that the held back events were already drawn for: once for each, however fast the chat streams.
  const [caughtUpFor, setCaughtUpFor] = useState<typeof pending>(null)
  const latest = useRef(input)
  latest.current = input
  // Set while a jump to an item loads earlier pages, which lets go of the end.
  const wasFollowing = useRef(false)
  const revealing = useRef<() => void>(() => undefined)
  useEffect(() => () => revealing.current(), [])
  const item = pending !== null && typeof pending === 'object' ? pending.item : null
  useEffect(() => {
    if (item !== null) wasFollowing.current = latest.current.items.following()
  }, [pending, item])
  useEffect(() => {
    if (pending === null) return
    if (item === null) latest.current.pauseFollowing()
    if (!input.hydrated || input.loadingEarlier || fetching) return
    if (item !== null) {
      const place = locateChatItem(input.rows, item, !input.hasMore)
      if (place) {
        const { items, pauseFollowing } = latest.current
        pauseFollowing()
        revealing.current()
        if (place.at === 'lane' && items.openLane) {
          items.openLane(place.laneId, place.label)
          handJumpToLane(input.workspaceId, input.agentId, place.laneId)
          return
        }
        // Where a sub-agent has no view of its own, its card is the closest place to its step.
        const mark = place.at === 'lane' ? place.laneId : place.mark
        items.uncover()
        if (place.at === 'row' && place.folds.length) items.openFolds(place.folds)
        revealing.current = revealChatItem({
          scroller: () => latest.current.items.scroller(),
          goToRow: () => latest.current.scrollToRow(place.index, place.rowId),
          mark,
          lightRow: () => {
            if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) setFlashRowId(place.rowId)
          },
        })
        clearConversationJump(input.workspaceId, input.agentId)
        return
      }
      if (!input.items.caughtUp) return
      if (caughtUpFor !== pending) {
        latest.current.items.catchUp()
        setCaughtUpFor(pending)
        return
      }
    } else {
      const index = conversationJumpIndex(input.rows, pending as number)
      if (index >= 0) {
        const row = input.rows[index]
        const frame = requestAnimationFrame(() => {
          latest.current.scrollToRow(index, row.id)
          if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) setFlashRowId(row.id)
          clearConversationJump(input.workspaceId, input.agentId)
        })
        return () => cancelAnimationFrame(frame)
      }
    }
    if (input.hasMore) {
      setFetching(true)
      void input
        .loadEarlier()
        .catch(() => {
          latest.current.reportError(copy.panels.agentChat.conversationSearchJump.couldNotLoadTheMatching)
          clearConversationJump(input.workspaceId, input.agentId, 'failed')
        })
        .finally(() => {
          setFetching(false)
        })
    } else if (item !== null) {
      if (wasFollowing.current) latest.current.items.resumeFollowing()
      clearConversationJump(input.workspaceId, input.agentId, 'missing')
    } else {
      input.reportError(copy.panels.agentChat.conversationSearchJump.theMatchingTurnIsNo)
      clearConversationJump(input.workspaceId, input.agentId)
    }
    return undefined
  }, [
    pending,
    item,
    fetching,
    caughtUpFor,
    input.workspaceId,
    input.agentId,
    input.rows,
    input.hydrated,
    input.hasMore,
    input.loadingEarlier,
    input.loadEarlier,
    input.reportError,
    input.items.caughtUp,
  ])
  // The same landing for a row already in the list — the turn minimap and the
  // previous/next-turn shortcuts — without a pending search to resolve.
  const jumpToRow = useCallback((index: number, id: string) => {
    latest.current.pauseFollowing()
    latest.current.scrollToRow(index, id)
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) setFlashRowId(id)
  }, [])
  return { flashRowId, clearFlash: () => setFlashRowId(null), searching: pending !== null, jumpToRow }
}
