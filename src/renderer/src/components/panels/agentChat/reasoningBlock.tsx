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
// enough to tell one block from the next without opening it; the timeline's
// working line reads the same preview for the thought it shows.
export { reasoningPreview }

// The disclosure's row: the thought glyph, what it is, a preview while it is
// closed, and the chevron. `quiet` is a row at rest between others.
function ThoughtRow({
  label,
  live,
  open,
  text,
  quiet = false,
  bodyId,
  onToggle,
}: {
  label: string
  live: boolean
  open: boolean
  text: string
  quiet?: boolean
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
      <span
        className={`flex shrink-0 ${quiet ? 'text-[color:var(--text-disabled)] group-hover/tool-row:text-[color:var(--text-subtle)]' : 'text-[color:var(--text-subtle)]'}`}
      >
        <ThoughtGlyph />
      </span>
      <span
        className={`shrink-0 ${live ? 'chat-shimmer' : ''} ${quiet && !live ? 'text-[color:var(--text-subtle)] group-hover/tool-row:text-[color:var(--text-muted)]' : 'text-[color:var(--text-muted)]'}`}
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

// The newest stretch of a working turn's reasoning, out in the open where it
// happened (owner ruling 2026-11-20): an agent's thinking often says what it is
// about to do and why, and its later words assume the person read it. The
// steps that follow it come in below it. A labelled box of its own, so it
// never reads as the reply; it follows the newest text down until the person
// scrolls up to read, and its header collapses it. Once a newer stretch begins,
// or the turn settles, it rests in the same place as a quiet "Thought for …"
// row below.
export const ReasoningBox = memo(function ReasoningBox({
  texts,
  live = false,
  disclosureId,
}: {
  // Each stretch of the turn's thinking so far, in the order it came.
  texts: readonly string[]
  // The model is thinking now, rather than running a step or writing.
  live?: boolean
  disclosureId: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLiveRowMotion(ref, live)
  const context = useConversationLinkContext()
  const [open, setOpen] = useConversationDisclosure(context?.viewKey ?? '', `reasoning-box:${disclosureId}`, true)
  const bodyId = useId()
  const shown = texts.filter((text) => text.trim())
  const newest = shown.at(-1)
  const followed = useFollowedEnd(open, true, shown.length, newest)
  if (newest === undefined) return null
  const label = copy.panels.agentChat.reasoningBlock.reasoning
  return (
    // As the quiet rows: how the answer was reached, left out of a copy.
    <div
      ref={ref}
      className="mb-2 rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]"
      data-reasoning-box=""
      data-copy-exclude=""
    >
      <ThoughtRow label={label} live={live} open={open} text={newest} bodyId={bodyId} onToggle={() => setOpen(!open)} />
      {open ? (
        <div
          {...followed}
          id={bodyId}
          role="region"
          aria-label={label}
          className="max-h-64 overflow-y-auto px-3 pb-2 text-[color:var(--text-muted)]"
        >
          {shown.map((text, index) => (
            // A stretch of thinking per block, a gap between them where the
            // agent stopped to run a step. Space, not rules: the box's own
            // edge is the only line it draws (quiet headers, 2026-11-10).
            <div key={index} className={index ? 'mt-3' : undefined}>
              <ConversationMarkdown text={text} streaming={live && index === shown.length - 1} tone="muted" />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
})

// Closed is the resting state: reasoning is how the answer was reached, not
// the answer. The header names how long the model thought and previews what
// about; opened, the text reads as markdown inside a bounded scroll so a long
// trace cannot push the conversation a screen down. While the model is still
// thinking the header shimmers "Thinking" instead, and an opened body follows
// the new text down until the person scrolls up to read; back at the bottom,
// it follows again.
export const ReasoningBlock = memo(function ReasoningBlock({
  text,
  duration,
  live = false,
  disclosureId,
}: {
  text: string
  // How long it streamed, already worded as the turn's step durations are.
  duration?: string
  live?: boolean
  disclosureId: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLiveRowMotion(ref, live)
  const context = useConversationLinkContext()
  const [open, setOpen] = useConversationDisclosure(context?.viewKey ?? '', `thought:${disclosureId}`, false)
  const bodyId = useId()
  const followed = useFollowedEnd(open, live, 1, text)
  const words = copy.panels.agentChat.reasoningBlock
  const label = live ? words.thinking : duration ? words.thoughtFor(duration) : words.thought
  return (
    // How the model reached its answer, not the answer: a copied transcript
    // leaves it out, as the reply's own copy does.
    <div ref={ref} className="mb-1" data-reasoning-block="" data-copy-exclude="">
      <ThoughtRow
        quiet
        label={label}
        live={live}
        open={open}
        text={text}
        bodyId={bodyId}
        onToggle={() => setOpen(!open)}
      />
      {open ? (
        // An aside, not the reply: indented off a hairline rule and set in the
        // muted tone, so bold, code and lists still read as themselves without
        // the trace competing with the answer it led to.
        <div
          {...followed}
          id={bodyId}
          className="mb-1 ml-3 mt-0.5 max-h-96 overflow-y-auto border-l border-[color:var(--border-subtle)] pl-3 text-[color:var(--text-muted)]"
        >
          <ConversationMarkdown text={text} streaming={live} tone="muted" />
        </div>
      ) : null}
    </div>
  )
})
