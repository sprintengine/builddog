import { useEffect, useState, type RefObject } from 'react'
import { copy } from '../../../../../shared/copy'
import { ChevronDownIcon } from '../../AppIcons'
import { FloatingButton } from '../../ui'

/**
 * "Jump to latest", or how many replies are new, over the transcript's foot
 * while the reader is away from its end.
 *
 * Away from the end is not always away from the latest reply. A sent message
 * rests near the top of the pane with empty room kept below its reply, and
 * that room is part of what scrolls: a card that opens above the message box,
 * or a small scroll, leaves the end of that room out of view while the whole
 * reply is still in it. So the button also asks whether the transcript's foot,
 * which follows the last row directly, is on screen. The browser says when
 * that changes, whatever moved it, and only this button is drawn again.
 */
export function TranscriptJumpToLatest({
  transcriptRef,
  dogShown,
  questionWaiting,
  newReplies,
  onSeen,
  onJump,
}: {
  transcriptRef: RefObject<HTMLElement | null>
  /** Whether Dog is at the foot: the foot is another element with him than without. */
  dogShown: boolean
  /** A question waits at the foot, which the button then says: the agent stands still until it is seen. */
  questionWaiting: boolean
  /** How many replies the reader has not seen, read as the button is drawn. */
  newReplies: () => number
  /** The latest reply is on screen. */
  onSeen: () => void
  onJump: () => void
}): React.JSX.Element | null {
  // Null until the browser has said, which it does within a frame.
  const [endShown, setEndShown] = useState<boolean | null>(() =>
    typeof IntersectionObserver === 'function' ? null : false,
  )
  useEffect(() => {
    if (typeof IntersectionObserver !== 'function') return
    const foot = transcriptRef.current?.querySelector('[data-transcript-foot]')
    if (!foot) {
      setEndShown(false)
      return
    }
    const observer = new IntersectionObserver((entries) => setEndShown(entries.at(-1)?.isIntersecting === true))
    observer.observe(foot)
    return () => observer.disconnect()
  }, [transcriptRef, dogShown, questionWaiting])
  // After every draw, so that a reply which finishes while it is on screen is seen too.
  useEffect(() => {
    if (endShown) onSeen()
  })
  if (endShown !== false) return null
  const unseen = newReplies()
  return (
    // Solid at rest, not the outline's transparent ground: it floats over the
    // transcript, and a see-through pill let the text run through its label
    // (see FloatingButton in ui/Buttons). It stands above the pills, where it
    // stood when they were in the composer area's flow.
    <FloatingButton
      size="xs"
      onClick={onJump}
      data-float-control=""
      className="absolute bottom-full left-[calc((100%-var(--chat-card-reserve,0px))/2)] z-[var(--z-float)] mb-5 -translate-x-1/2 whitespace-nowrap"
    >
      <ChevronDownIcon className="icon-xs shrink-0" />
      {questionWaiting
        ? copy.panels.agentChatView.questionWaiting
        : unseen > 0
          ? copy.panels.agentChatView.newReplies(unseen)
          : copy.panels.agentChatView.jumpToLatest}
    </FloatingButton>
  )
}
