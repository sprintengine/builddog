// The transcript's breathing room above its first row and below its last,
// drawn by the virtual list itself as its header and footer.
//
// The list lays its rows out, and works out where its end is, from what it
// measures: its rows, its header and its footer, and padding only when it is
// handed one as a number. Padding a class puts on the scroller, or a margin a
// class puts between the list's own children, is none of those, so the list
// does not know it is there. The scroller used to carry `py-4`: everything sat
// one gap lower than the list believed, and the end it scrolled to, following
// a reply or jumping to the latest, stopped one gap short. The last row, which
// while a turn runs is the "Thinking" or "2 agents working" line, was sliced by
// the scroller's bottom edge, just above the composer's tray; a reader who
// scrolled the rest of the way down was pulled back up the next time that row
// changed. As the list's header and footer the gap is measured with the rest,
// so the end the list scrolls to is the real end, gap included.
//
// The tray and the composer sit under the transcript in the chat's column,
// not over it, so the scroller already ends where they begin. As they grow or
// shrink the list follows its own box: pinned to the end, it stays there
// (`layout` in AgentChatView's end-follow triggers); reading scrollback, its
// offset holds.
//
// The row of pills is the exception. It floats over the transcript's foot, so
// the text scrolls on beneath it and shows between the pills (owner,
// 2026-12-05). The foot therefore grows by the height of whatever floats there,
// `--float-clearance`, which `useFloatClearance` measures and sets on the
// transcript. Scrolled to the end, the last row then rests clear of the pills,
// and since the foot is measured with the rest of the list, its end is still
// the real end.

import { useCallback, type RefCallback, type RefObject } from 'react'
import type React from 'react'

/**
 * Above the first row: the gap, and room for an open find bar
 * (`--find-clearance`, `useChatFind`), then whatever the head holds (Load earlier).
 */
export function TranscriptHead({ children }: { children?: React.ReactNode }): React.JSX.Element {
  return (
    <div data-transcript-head="" className="pt-[calc(var(--band-clearance,0px)+var(--find-clearance,0px)+1rem)]">
      {children}
    </div>
  )
}

/** How tall the head is now, in pixels. */
export function transcriptHeadHeight(transcript: HTMLElement | null): number {
  return transcript?.querySelector<HTMLElement>('[data-transcript-head]')?.offsetHeight ?? 0
}

/** Below the last row: the gap, and room for whatever floats over the foot. */
export const TRANSCRIPT_FOOT = (
  <div aria-hidden="true" data-transcript-foot="" className="pb-[calc(var(--float-clearance,0px)+1rem)]" />
)

/** How wide Dog is at the transcript's foot, in pixels. */
export const TRANSCRIPT_DOG_SIZE = 34

/**
 * Dog at the bottom left of the transcript, after the last message, with the
 * turn's status line ("Thinking… 10s", "2 agents working") to his right
 * while a turn runs (owner ruling 2026-12-11). He is part of the conversation:
 * he starts at the transcript's left text edge and scrolls with it.
 *
 * The row is as tall as he is whether or not a status line stands beside him,
 * and the status line is not a row of the list while he is shown, so nothing
 * moves when a turn starts or ends. His box keeps its size while `dog` is
 * absent (a chat that nobody can see runs no animation), so the list's end
 * does not move when the chat is shown again.
 */
export function TranscriptDogRow({
  dog,
  children,
}: {
  dog?: React.ReactNode
  /** The turn's status line, while a turn runs. */
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    // The status line's own padding below is for a row of the list. Beside
    // him it is centred on him, and anything taller (a New chat's setup steps,
    // unfolded) grows downward from his head.
    <div data-transcript-dog="" className="flex items-start gap-2 [&_[data-working-line]]:pb-0">
      <div className="flex size-10 shrink-0 items-center justify-center">{dog}</div>
      <div className="flex min-h-10 min-w-0 flex-1 flex-col justify-center">{children}</div>
    </div>
  )
}

/**
 * The list's rows and the status line that stands beside Dog. While he is
 * shown, a trailing `working` row leaves the list for his row at the foot.
 * Without him the rows are the list's as they come.
 */
export function rowsBesideDog<Row extends { kind: string }>(
  rows: Row[],
  dogShown: boolean,
): { rows: Row[]; status: Row | null } {
  const last = rows.at(-1)
  return dogShown && last?.kind === 'working' ? { rows: rows.slice(0, -1), status: last } : { rows, status: null }
}

/** The list's foot with something in it (a question, Dog's row), then the gap and the room that the plain foot keeps. */
export function TranscriptFoot({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div data-transcript-foot="" className="pb-[calc(var(--float-clearance,0px)+1rem)]">
      {children}
    </div>
  )
}

/**
 * What keeps the transcript at its end while the reader is there: a row added
 * or growing, the list itself resizing (a pane dragged, the composer tray
 * growing), and the foot growing as the row of pills comes, goes or changes
 * height (`--float-clearance`). Without the foot the list stays where it was,
 * and the last line ends up under the pills. One path, not the list's plus an
 * effect per token. While a turn streams the follow is instant (AgentChatView
 * says so): the last row grows on every flush, and a smooth follow restarts
 * its glide each time, so the list would be in a smooth scroll, a frame and a
 * scroll handler per display refresh, for the whole reply.
 */
export const END_FOLLOW_TRIGGERS = { dataChange: true, itemLayout: true, layout: true, footerLayout: true }

/**
 * The room at the bottom of what stands in the transcript's place before it
 * has rows (the first message waiting, a chat that cannot start, an empty
 * chat): the gap, and room for the pills floating over it, as the foot keeps.
 */
export const FLOAT_CLEAR_BOTTOM_CLASS = 'pb-[calc(var(--float-clearance,0px)+1rem)]'

/** Keeps words that are centred in a chat clear of the agent's card, and over the shifted column (`.chat-column-gutter`). */
export const CARD_CLEAR_CLASS = 'mr-[var(--chat-card-reserve,0px)]'

/**
 * What a keyboard or a find match scrolls a row into view with: the same gap,
 * so a row brought into view at either edge does not land flush against it,
 * and at the foot not under the pills either.
 */
export const TRANSCRIPT_SCROLL_PADDING_CLASS = 'scroll-pt-4 scroll-pb-[calc(var(--float-clearance,0px)+1rem)]'

/**
 * What floats over the transcript's foot, from the top of the chat's composer
 * area up: the row of pills, the cards that open above it, and "Jump to
 * latest". `.float-over-foot` (index.css) places it, and only the things in it
 * take the pointer; the space between them is the transcript's, to scroll and
 * to select text in. It stands a quarter rem down into the composer area's top
 * padding, where the pills stood when they were in the flow, so they keep
 * their place.
 */
export const FLOAT_OVER_FOOT_CLASS = 'float-over-foot chat-column-gutter'

/**
 * A ref for the element that floats over the transcript's foot. It keeps
 * `--float-clearance` on `transcriptRef` equal to that element's height as it
 * changes. With nothing in its flow (the pills hidden, or none with anything to
 * say) the element is zero high, and the foot is the plain gap.
 *
 * A ref rather than a wrapping component, so that a keystroke in the composer
 * redraws nothing more than it did before the row floated
 * (chatRenderBudget.test.tsx).
 */
export function useFloatClearance(transcriptRef: RefObject<HTMLElement | null>): RefCallback<HTMLElement> {
  return useCallback(
    (layer: HTMLElement | null) => {
      if (!layer) return
      const set = () => {
        transcriptRef.current?.style.setProperty('--float-clearance', `${Math.ceil(layer.offsetHeight)}px`)
      }
      set()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(set)
      observer.observe(layer)
      return () => observer.disconnect()
    },
    [transcriptRef],
  )
}

/**
 * Where a message the person just sent comes to rest: a sixth of the way down
 * the transcript, not flush with its top edge. At the very top it sat under
 * the window's title band, as if scrolled half out of view; a sixth down it
 * reads as the start of what comes next, with the turn's reply opening under
 * it. A share of the pane rather than a fixed distance, so a short pane does
 * not spend most of its height above the message and a tall one does not
 * leave it pinned to the edge.
 */
const SENT_MESSAGE_REST_SHARE = 1 / 6

/**
 * Whether a sent message is best left where it falls. In a chat that is still
 * short, the rows before it end in the pane's upper half: the message is in view
 * with room under it for the reply, and lifting it to its resting place would
 * only push what was said first out of sight, over an empty pane.
 */
export function sentMessageFallsInView(rowsBeforeEnd: number, viewportHeight: number | undefined): boolean {
  return Boolean(viewportHeight) && rowsBeforeEnd < viewportHeight! / 2
}

/** How far below the transcript's top edge a sent message rests, in pixels, for a pane this tall. */
export function sentMessageRestOffset(viewportHeight: number | undefined): number {
  if (!viewportHeight || !Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0
  return Math.round(viewportHeight * SENT_MESSAGE_REST_SHARE)
}
