// The model's reasoning, one quiet block per stretch of thinking, kept at the
// point in the turn where it happened.

import { memo, useId, useLayoutEffect, useRef, type JSX, type UIEvent } from 'react'
import { RowButton } from '../../ui'
import { ConversationMarkdown, useConversationLinkContext } from './conversationLinks'
import { useConversationDisclosure } from './conversationViewState'
import { useLiveRowMotion } from './liveVisibility'
import { ChevronRightGlyph, ThoughtGlyph } from './toolRows/ToolKindGlyph'
import { reasoningPreview } from './conversationTimeline'
import { copy } from '../../../../../shared/copy'

// The closed header previews the first line of the reasoning as plain words,
// enough to tell one block from the next without opening it.
export { reasoningPreview }

// The disclosure's row: the thought glyph, what it is, a preview while it is
// closed, and the chevron.
function ThoughtRow({
  label,
  live,
  open,
  text,
  bodyId,
  onToggle,
}: {
  label: string
  live: boolean
  open: boolean
  text: string
  bodyId: string
  onToggle: () => void
}): JSX.Element {
  const preview = open ? '' : reasoningPreview(text)
  return (
    <RowButton
      density="row"
      className="group/tool-row text-meta"
      aria-expanded={open}
      aria-controls={open ? bodyId : undefined}
      onClick={onToggle}
    >
      <span className="flex shrink-0 text-[color:var(--text-disabled)] group-hover/tool-row:text-[color:var(--text-subtle)]">
        <ThoughtGlyph />
      </span>
      <span
        className={`shrink-0 ${live ? 'chat-shimmer' : ''} ${live ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--text-subtle)] group-hover/tool-row:text-[color:var(--text-muted)]'}`}
      >
        {label}
        {live ? (
          // The shimmer's bright band: a masked copy of the label (index.css).
          <span className="chat-shimmer__glint" aria-hidden="true">
            <span className="chat-shimmer__band" data-text={label} />
          </span>
        ) : null}
      </span>
      {preview ? (
        <span className="min-w-0 truncate text-[color:var(--text-disabled)] group-hover/tool-row:text-[color:var(--text-subtle)]">
          {preview}
        </span>
      ) : null}
      <ChevronRightGlyph
        className={`icon-xs ml-auto shrink-0 text-[color:var(--text-disabled)] transition-transform group-hover/tool-row:text-[color:var(--text-subtle)] ${open ? 'rotate-90' : ''}`}
      />
    </RowButton>
  )
}

// A body that, while the text is live, follows its newest words down until the
// person scrolls up to read, and again once they are back at the end. One
// opened afresh starts at the newest text.
function useFollowedEnd(open: boolean, live: boolean, count: number, newest: string | undefined) {
  const ref = useRef<HTMLDivElement>(null)
  const atEndRef = useRef(true)
  useLayoutEffect(() => {
    if (!open) atEndRef.current = true
    else if (live && ref.current && atEndRef.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [open, live, count, newest])
  const onScroll = ({ currentTarget: body }: UIEvent<HTMLElement>) => {
    atEndRef.current = body.scrollHeight - body.scrollTop - body.clientHeight <= 4
  }
  return { ref, onScroll }
}

// Closed is the resting state: reasoning is how the answer was reached, not
// the answer. The header names how long the model thought and previews what
// about; opened, the text reads as markdown inside a bounded scroll so a long
// trace cannot push the conversation a screen down. While the model is still
// thinking the header shimmers "Thinking" instead, and an opened body follows
// the new text down until the person scrolls up to read; back at the bottom,
// it follows again. It stands in its run of work (`WorkRunRow`), whose line it
// goes without (`bare`) while it is all that the run holds: the run's own line
// opens it then, so that one press reaches the text.
export const ReasoningBlock = memo(function ReasoningBlock({
  text,
  duration,
  live = false,
  bare = false,
  disclosureId,
}: {
  text: string
  // How long it streamed, already worded as the turn's step durations are.
  duration?: string
  live?: boolean
  // The text alone, open, under a line that is drawn elsewhere.
  bare?: boolean
  // Kept as it is by the view; the same stretch keeps the same one.
  disclosureId: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLiveRowMotion(ref, live)
  const context = useConversationLinkContext()
  const [opened, setOpen] = useConversationDisclosure(context?.viewKey ?? '', disclosureId, false)
  const open = opened || bare
  const bodyId = useId()
  const followed = useFollowedEnd(open, live, 1, text)
  const words = copy.panels.agentChat.reasoningBlock
  const label = live ? words.thinking : duration ? words.thoughtFor(duration) : words.thought
  return (
    // How the model reached its answer, not the answer: a copied transcript
    // leaves it out, as the reply's own copy does.
    <div ref={ref} className="mb-1" data-reasoning-block="" data-copy-exclude="">
      {bare ? null : (
        <ThoughtRow label={label} live={live} open={open} text={text} bodyId={bodyId} onToggle={() => setOpen(!open)} />
      )}
      {open ? (
        // An aside, not the reply: indented off a hairline rule and set in the
        // muted tone, so bold, code and lists still read as themselves without
        // the trace competing with the answer it led to.
        <div
          {...followed}
          id={bodyId}
          className={`mb-1 mt-0.5 max-h-96 overflow-y-auto text-[color:var(--text-muted)] ${bare ? 'pl-1.5' : 'ml-3 border-l border-[color:var(--border-subtle)] pl-3'}`}
        >
          <ConversationMarkdown text={text} streaming={live} tone="muted" />
        </div>
      ) : null}
    </div>
  )
})
