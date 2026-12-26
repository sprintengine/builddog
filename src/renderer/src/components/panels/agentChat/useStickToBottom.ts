import { useCallback, useRef, useState } from 'react'
import type { LegendListRef } from '@legendapp/list/react'

const FOLLOW_END_DISTANCE = 48
export function isNearConversationEnd(offset: number, content: number, viewport: number): boolean {
  return content - offset - viewport < FOLLOW_END_DISTANCE
}

/**
 * Settles a transcript once a disclosure in `row` has changed its height while
 * end-follow was paused for it, and says whether the reader still follows the
 * end. The row goes back to where it was clicked, so the control stays under
 * the pointer. Opening the last row at the end grows the transcript below the
 * fold with no scroll to say so; following on from there would yank the view
 * to the end on the next layout change, so a reader who was following and is
 * no longer at the end stops. Collapsing at the end, or a row that opens
 * within the end's slack, leaves them following.
 */
export function settleDisclosureResize(
  row: Pick<Element, 'getBoundingClientRect'>,
  clickedTop: number,
  scroller: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>,
  wasFollowing: boolean,
): boolean {
  const shift = row.getBoundingClientRect().top - clickedTop
  if (Math.abs(shift) > 0.5) scroller.scrollTop += shift
  return wasFollowing && isNearConversationEnd(scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight)
}

// The air between a landing and what floats above it, in pixels.
const LANDING_GAP = 8

/**
 * Brings what a find or a quote landed on into view. One already comfortably
 * on screen stays where it is; one at the very edge, or off it, is brought to
 * the upper third, where the eye starts. `under` is what floats over the
 * transcript's top (the find bar), which no landing may rest beneath.
 */
export function scrollLandingIntoView(
  list: LegendListRef | null,
  target: Range | Element | null,
  under?: Element | null,
): void {
  const scroller = list?.getScrollableNode()
  if (!list || !scroller || !target) return
  const rect = target.getBoundingClientRect()
  const view = scroller.getBoundingClientRect()
  const margin = Math.min(view.height / 6, 48)
  const covered = under ? under.getBoundingClientRect().bottom - view.top + LANDING_GAP : 0
  if (rect.top >= view.top + Math.max(margin, covered) && rect.bottom <= view.bottom - margin) return
  const offset = scroller.scrollTop + rect.top - view.top - Math.max(view.height / 3, covered)
  void list.scrollToOffset({ offset: Math.max(0, offset), animated: false })
}

/** Whether the reader is at the transcript's end, from the metrics its list reports. */
export function useStickToBottom(initialAtEnd = true) {
  const [atBottom, setAtBottom] = useState(initialAtEnd)
  const atBottomRef = useRef(initialAtEnd)
  const observeScroll = useCallback((offset: number, content: number, viewport: number) => {
    const nearBottom = isNearConversationEnd(offset, content, viewport)
    atBottomRef.current = nearBottom
    setAtBottom(nearBottom)
  }, [])
  return { atBottom, atBottomRef, setAtBottom, observeScroll }
}
