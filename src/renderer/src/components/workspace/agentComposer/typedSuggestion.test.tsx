// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  nextTypedSuggestion,
  TYPED_SUGGESTION_TIMINGS as T,
  typedSuggestionDelay,
  useTypedSuggestion,
  type TypedSuggestion,
  type TypedSuggestionState,
} from './typedSuggestion'

// Whether the person asked for less motion, set by each test.
const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock('../../panels/agentChat/reducedMotion', () => ({ prefersReducedMotion: () => motion.reduced }))

const TEXTS = ['Hunt flaky tests', 'Audit dependencies']

let root: Root | null = null
let latest: TypedSuggestion | null = null

function Probe({ active }: { active: boolean }) {
  latest = useTypedSuggestion(TEXTS, active)
  return null
}

function mount(active = true): (next: boolean) => void {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(<Probe active={active} />))
  return (next) => act(() => root!.render(<Probe active={next} />))
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const shown = () => latest!.text

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  motion.reduced = false
  vi.useFakeTimers()
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  latest = null
  vi.useRealTimers()
})

test('nothing shows until the box has sat untouched for the idle wait', () => {
  mount()
  advance(T.idleMs - 1)
  expect(shown()).toBe('')
  expect(latest!.running).toBe(false)
  expect(latest!.index).toBeNull()
  advance(1)
  expect(shown()).toBe('H')
  expect(latest!.running).toBe(true)
  expect(latest!.index).toBe(0)
})

test('a suggestion types itself a character at a time, sits, is erased, and the next one follows', () => {
  mount()
  advance(T.idleMs)
  advance(T.typeMs * 3)
  expect(shown()).toBe('Hunt')
  advance(T.typeMs * (TEXTS[0].length - 4))
  expect(shown()).toBe(TEXTS[0])
  advance(T.holdMs - 1)
  expect(shown()).toBe(TEXTS[0])
  advance(1)
  expect(shown()).toBe(TEXTS[0].slice(0, -1))
  advance(T.eraseMs * (TEXTS[0].length - 1))
  expect(shown()).toBe('')
  // Between the two the cycle is still running, so the placeholder stays away.
  expect(latest!.running).toBe(true)
  expect(latest!.index).toBeNull()
  advance(T.gapMs)
  expect(shown()).toBe('A')
  expect(latest!.index).toBe(1)
})

test('going inactive (the person typed or pasted) hides it at once, and it waits again before coming back', () => {
  const setActive = mount()
  advance(T.idleMs + T.typeMs * 5)
  expect(shown()).not.toBe('')
  setActive(false)
  expect(shown()).toBe('')
  expect(latest!.running).toBe(false)
  advance(60_000)
  expect(shown()).toBe('')
  setActive(true)
  advance(T.idleMs - 1)
  expect(shown()).toBe('')
  advance(1)
  // The next one in the list, not the one that was cut off.
  expect(shown()).toBe('A')
})

test('a key in the empty box hides the suggestion and starts the quiet wait again', () => {
  mount()
  advance(T.idleMs + T.typeMs * 5)
  expect(shown()).not.toBe('')
  act(() => latest!.interrupt())
  expect(shown()).toBe('')
  advance(T.idleMs - 1)
  expect(shown()).toBe('')
  act(() => latest!.interrupt())
  advance(T.idleMs - 1)
  expect(shown()).toBe('')
  advance(1)
  expect(shown()).toBe('A')
})

test('with reduced motion a suggestion appears whole and changes only after the long hold', () => {
  motion.reduced = true
  mount()
  advance(T.idleMs)
  expect(shown()).toBe(TEXTS[0])
  advance(T.reducedHoldMs - 1)
  expect(shown()).toBe(TEXTS[0])
  advance(1)
  expect(shown()).toBe(TEXTS[1])
  advance(T.reducedHoldMs)
  expect(shown()).toBe(TEXTS[0])
  expect(T.reducedHoldMs).toBeGreaterThanOrEqual(5000)
})

test('the schedule walks forward and wraps round the list', () => {
  const lengths = [2, 1]
  const states: TypedSuggestionState[] = []
  let state: TypedSuggestionState = null
  for (let step = 0; step < 9; step += 1) {
    state = nextTypedSuggestion(state, lengths, 0, false)
    states.push(state)
  }
  expect(states).toEqual([
    { index: 0, shown: 1, erasing: false },
    { index: 0, shown: 2, erasing: false },
    { index: 0, shown: 1, erasing: true },
    { index: 0, shown: 0, erasing: true },
    { index: 1, shown: 1, erasing: false },
    { index: 1, shown: 0, erasing: true },
    { index: 0, shown: 1, erasing: false },
    { index: 0, shown: 2, erasing: false },
    { index: 0, shown: 1, erasing: true },
  ])
  expect(typedSuggestionDelay(null, 0, false)).toBe(T.idleMs)
  expect(typedSuggestionDelay({ index: 0, shown: 2, erasing: false }, 2, false)).toBe(T.holdMs)
  expect(typedSuggestionDelay({ index: 0, shown: 0, erasing: true }, 2, false)).toBe(T.gapMs)
  expect(nextTypedSuggestion(null, [], 0, false)).toBeNull()
})
