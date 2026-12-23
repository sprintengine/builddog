import type { TranscriptToolEntry } from './conversationProjection'
import type { ConversationTimelineRow } from './conversationTimeline'
import { isEarlierLaneTurn } from '../../../../../../packages/conversation-timeline/src/conversationProjection'
import { placeOfStep } from './timelineRows'
import { laneName } from './subagentStatus'

// Where something in a chat is, by the id that the activity service gives it: a
// step or a call (a tool call's id), a message, a turn, or a lane (the call
// that started a sub-agent). An extension that lists what an agent did names
// a place this way (`openChat`'s `item`), and `conversationSearchJump` takes
// the reader there.

/** The attribute that a drawn step, or a sub-agent's card, carries its id in. */
export const CHAT_ITEM_ATTRIBUTE = 'data-chat-item'

export type ChatItemPlace =
  /** In the rows given: a row, and the step or card inside it when the item is one. */
  | { at: 'row'; index: number; rowId: string; mark?: string; folds: string[] }
  /** Among the steps of a sub-agent, which are read in that agent's own view. */
  | { at: 'lane'; laneId: string; label: string; index: number; rowId: string }

/** The tools from a turn's own one down to `id`; empty when it is not among them. */
function pathTo(tools: readonly TranscriptToolEntry[], id: string): TranscriptToolEntry[] {
  for (const tool of tools) {
    if (tool.id === id) return [tool]
    const below = pathTo(tool.children ?? [], id)
    if (below.length) return [tool, ...below]
  }
  return []
}

/**
 * Finds `item` in the rows, or null when they do not hold it. `wholeHistory`
 * says that no earlier page is left: until then, a sub-agent whose start is on
 * an earlier page stands in a turn made up for it, and its real row is still
 * to come.
 */
export function locateChatItem(
  rows: readonly ConversationTimelineRow[],
  item: string,
  wholeHistory: boolean,
): ChatItemPlace | null {
  for (const [index, row] of rows.entries()) {
    if (row.kind !== 'assistant') continue
    const path = pathTo(row.tools, item)
    if (!path.length) continue
    const last = path.length - 1
    const lane = path.findLast((tool, depth) => depth < last && tool.subagentLane)
    if (lane) return { at: 'lane', laneId: lane.id, label: laneName(lane), index, rowId: row.id }
    if (!wholeHistory && isEarlierLaneTurn(row.entry.turnId)) return null
    // A call made inside another call is drawn as part of that call's step.
    return { at: 'row', index, rowId: row.id, ...placeOfStep(row, path[0]!) }
  }
  const index = rows.findIndex(
    (row) => (row.kind === 'user' && row.entry.id === item) || (row.kind === 'assistant' && row.entry.turnId === item),
  )
  return index < 0 ? null : { at: 'row', index, rowId: rows[index]!.id, folds: [] }
}

// How long a jump waits for the list to draw what it scrolled to, in frames.
const MAX_FRAMES_TO_DRAW = 90
const FRAMES_BETWEEN_TRIES = 20
/** Frames that the place is held for, while rows drawn for the first time are measured. */
const FRAMES_TO_SETTLE = 6

/** What a reveal scrolls: the chat's list, or a sub-agent's plain column. */
export type ChatScroller = { root: HTMLElement; scrollTo: (offset: number) => void }

/**
 * Goes to a row, and to the step or card `mark` in it, which it brings to the
 * upper third of the view, where the eye starts, and lights for a moment. A
 * view that was covered has no height at first, so it waits for one.
 * `lightRow` runs for a row alone, and when the list never draws the mark.
 * Returns the stop.
 */
export function revealChatItem(input: {
  scroller: () => ChatScroller | null
  goToRow: () => void
  mark: string | undefined
  lightRow: () => void
}): () => void {
  let frame = 0
  let waited = 0
  let held = 0
  let went = false
  const again = () => {
    frame = requestAnimationFrame(step)
  }
  const step = () => {
    const view = input.scroller()
    if (!view || view.root.clientHeight === 0) {
      if (++waited <= MAX_FRAMES_TO_DRAW) again()
      return
    }
    // A list that was only just drawn again can drop a scroll, so it is asked now and then until the mark is there.
    if (!went || (held === 0 && waited % FRAMES_BETWEEN_TRIES === 0)) {
      input.goToRow()
      if (!went) waited = 0
      went = true
      if (input.mark === undefined) return input.lightRow()
    }
    const element = [...view.root.querySelectorAll<HTMLElement>(`[${CHAT_ITEM_ATTRIBUTE}]`)].find(
      (candidate) => candidate.getAttribute(CHAT_ITEM_ATTRIBUTE) === input.mark,
    )
    if (!element) {
      if (++waited > MAX_FRAMES_TO_DRAW) input.lightRow()
      else again()
      return
    }
    const box = element.getBoundingClientRect()
    const frameBox = view.root.getBoundingClientRect()
    const margin = Math.min(frameBox.height / 6, 48)
    if (box.top < frameBox.top + margin || box.bottom > frameBox.bottom - margin)
      view.scrollTo(Math.max(0, view.root.scrollTop + box.top - frameBox.top - frameBox.height / 3))
    if (held === 0) lightUp(element)
    if (++held < FRAMES_TO_SETTLE) again()
  }
  again()
  return () => cancelAnimationFrame(frame)
}

/** The same brief light that a row wears after a jump (`ConversationRowFrame`), on a step within one. */
function lightUp(element: HTMLElement): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  element.classList.add('attention-row-pulse')
  const end = (event: AnimationEvent) => {
    if (event.target !== element) return
    element.classList.remove('attention-row-pulse')
    element.removeEventListener('animationend', end)
  }
  element.addEventListener('animationend', end)
}
