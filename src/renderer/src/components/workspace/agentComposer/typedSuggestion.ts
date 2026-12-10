// New chat's typed suggestions: while the box is empty and the person has
// typed nothing for a few seconds, a suggested task types itself into the box
// in grey, sits for a while, is erased, and the next one types itself, round
// the list (owner, 2026-12-09). Tab takes the one that is showing.
//
// The suggestion is drawn over the field, never put into it. The field's value
// stays the person's own, so sending, the slash menu, attachments and the saved
// draft cannot see a suggestion at all. The schedule below is a pure function
// of its state, so a test can walk it without a clock, and the hook drives it
// with one timer at a time.

import React from 'react'
import { prefersReducedMotion } from '../../panels/agentChat/reducedMotion'

export type TypedSuggestionTimings = {
  /** How long the box has to sit empty and untouched before the first suggestion starts. */
  idleMs: number
  /** The time between two typed characters. */
  typeMs: number
  /** How long a whole suggestion sits before it is erased. */
  holdMs: number
  /** The time between two erased characters. */
  eraseMs: number
  /** The pause between one suggestion erased and the next one starting. */
  gapMs: number
  /** With reduced motion, how long a whole suggestion sits before the next one replaces it. */
  reducedHoldMs: number
}

export const TYPED_SUGGESTION_TIMINGS: TypedSuggestionTimings = {
  idleMs: 4000,
  typeMs: 45,
  holdMs: 4000,
  eraseMs: 20,
  gapMs: 600,
  reducedHoldMs: 8000,
}

/**
 * Where the cycle stands. `null` is waiting: nothing is drawn, and the
 * placeholder shows. Otherwise `shown` characters of suggestion `index` are
 * drawn, and `erasing` says which way they are going.
 */
export type TypedSuggestionState = { index: number; shown: number; erasing: boolean } | null

/** How long the cycle stays in `state` before it moves on. */
export function typedSuggestionDelay(
  state: TypedSuggestionState,
  length: number,
  reduced: boolean,
  timings: TypedSuggestionTimings = TYPED_SUGGESTION_TIMINGS,
): number {
  if (state === null) return timings.idleMs
  if (reduced) return timings.reducedHoldMs
  if (state.erasing) return state.shown > 0 ? timings.eraseMs : timings.gapMs
  return state.shown < length ? timings.typeMs : timings.holdMs
}

/**
 * The state after `state`. `lengths` are the suggestions' lengths in
 * characters, and `start` is the suggestion that a cycle starting from waiting
 * begins with. With reduced motion a suggestion appears whole and is replaced
 * whole, with no typing and no erasing.
 */
export function nextTypedSuggestion(
  state: TypedSuggestionState,
  lengths: readonly number[],
  start: number,
  reduced: boolean,
): TypedSuggestionState {
  const count = lengths.length
  if (count === 0) return null
  const lengthOf = (index: number) => lengths[index] ?? 0
  const begin = (index: number): TypedSuggestionState => ({
    index,
    shown: reduced ? lengthOf(index) : 1,
    erasing: false,
  })
  if (state === null) return begin(((start % count) + count) % count)
  const following = (state.index + 1) % count
  if (reduced) return begin(following)
  if (state.erasing) return state.shown > 0 ? { ...state, shown: state.shown - 1 } : begin(following)
  if (state.shown < lengthOf(state.index)) return { ...state, shown: state.shown + 1 }
  return { ...state, shown: Math.max(0, lengthOf(state.index) - 1), erasing: true }
}

/** The characters of `text` that `shown` draws, counted as a person sees them. */
export function shownText(text: string, shown: number): string {
  return Array.from(text).slice(0, Math.max(0, shown)).join('')
}

export type TypedSuggestion = {
  /** The grey text drawn in the box, or '' when none is showing. */
  text: string
  /** The suggestion that is showing, which Tab takes; null when none is. */
  index: number | null
  /** Whether a cycle has started, so the placeholder steps aside for it. */
  running: boolean
  /** The person did something in the box: hide the suggestion and start the quiet wait again. */
  interrupt: () => void
}

/**
 * Drives the cycle while `active` (the box is empty and nothing else is open
 * over it). Turning inactive stops it at once and hides what was showing;
 * turning active again waits the idle time before the next suggestion starts.
 */
export function useTypedSuggestion(
  texts: readonly string[],
  active: boolean,
  timings: TypedSuggestionTimings = TYPED_SUGGESTION_TIMINGS,
): TypedSuggestion {
  const [state, setState] = React.useState<TypedSuggestionState>(null)
  // Bumped to start the quiet wait again without leaving the active state.
  const [restarts, setRestarts] = React.useState(0)
  // The suggestion the next cycle begins with: after one is interrupted, the
  // next one in the list, so the person is not shown the same one twice.
  const nextStartRef = React.useRef(0)
  const lengths = React.useMemo(() => texts.map((text) => Array.from(text).length), [texts])

  React.useEffect(() => {
    if (!active || lengths.length === 0) {
      setState(null)
      return undefined
    }
    // The clock this run started on clears its own timer, whatever the global
    // clock is by then (a test swaps it).
    const { setTimeout: startTimer, clearTimeout: stopTimer } = globalThis
    let current: TypedSuggestionState = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      const reduced = prefersReducedMotion()
      const length = current ? (lengths[current.index] ?? 0) : 0
      timer = startTimer(
        () => {
          current = nextTypedSuggestion(current, lengths, nextStartRef.current, reduced)
          if (current) nextStartRef.current = (current.index + 1) % lengths.length
          setState(current)
          schedule()
        },
        typedSuggestionDelay(current, length, reduced, timings),
      )
    }
    setState(null)
    schedule()
    return () => {
      if (timer !== undefined) stopTimer(timer)
    }
  }, [active, lengths, restarts, timings])

  // Only an active cycle has a wait to start again; a key typed into a box
  // with words in it costs no render here.
  const activeRef = React.useRef(active)
  activeRef.current = active
  const interrupt = React.useCallback(() => {
    if (!activeRef.current) return
    setState(null)
    setRestarts((count) => count + 1)
  }, [])

  const showing = active && state !== null ? state : null
  const text = showing ? shownText(texts[showing.index] ?? '', showing.shown) : ''
  return {
    text,
    index: showing && text !== '' ? showing.index : null,
    running: showing !== null,
    interrupt,
  }
}
