// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { MARQUEE_START_DELAY_MS, bindTruncateMarquee, marqueeTextsFor } from './truncateMarquee'

// Cut text slides under a resting pointer. jsdom lays nothing out, so each
// text is given the widths a real box would have.

let stop: () => void
let frames: Array<(now: number) => void>

function cutText(parent: Element, hidden: number, attributes: Record<string, string> = {}): HTMLElement {
  const text = document.createElement('span')
  text.className = 'truncate'
  for (const [name, value] of Object.entries(attributes)) text.setAttribute(name, value)
  Object.defineProperty(text, 'clientWidth', { value: 100 })
  Object.defineProperty(text, 'scrollWidth', { value: 100 + hidden })
  parent.appendChild(text)
  return text
}

function over(target: Element, buttons = 0): void {
  target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, buttons }))
}

/** Runs the frames that are waiting, as the browser would at `now`. */
function paint(now: number): void {
  const waiting = frames
  frames = []
  for (const frame of waiting) frame(now)
}

beforeEach(() => {
  vi.useFakeTimers()
  frames = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => frames.push(frame))
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
    frames = []
  })
  vi.spyOn(window.performance, 'now').mockReturnValue(0)
  stop = bindTruncateMarquee(document)
})

afterEach(() => {
  stop()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('cut text under a resting pointer slides to its end, and goes back when the pointer leaves', () => {
  const text = cutText(document.body, 120)
  over(text)
  // Nothing moves until the pointer has rested.
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS - 1)
  expect(frames).toHaveLength(0)
  vi.advanceTimersByTime(1)
  paint(1000)
  expect(text.scrollLeft).toBe(60)
  // It stops at the end of the text and asks for no more frames.
  paint(5000)
  expect(text.scrollLeft).toBe(120)
  expect(frames).toHaveLength(0)

  over(document.body)
  expect(text.scrollLeft).toBe(0)
})

test('text that runs from the right slides the other way, to the end that is cut', () => {
  const text = cutText(document.body, 120, { style: 'direction: rtl' })
  over(text)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS)
  paint(5000)
  expect(text.scrollLeft).toBe(-120)
})

test('a pointer that only crosses the text moves nothing', () => {
  const text = cutText(document.body, 120)
  over(text)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS - 1)
  over(document.body)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS)
  expect(frames).toHaveLength(0)
  expect(text.scrollLeft).toBe(0)
})

test('text that fits does not slide', () => {
  const text = cutText(document.body, 0)
  over(text)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS)
  expect(frames).toHaveLength(0)
})

test('a pointer anywhere on a marked row slides the row’s marked text, and only that', () => {
  const row = document.createElement('div')
  row.setAttribute('data-marquee', '')
  document.body.appendChild(row)
  const title = cutText(row, 80, { 'data-marquee-text': '' })
  const branch = cutText(row, 80)
  const elsewhere = document.createElement('span')
  row.appendChild(elsewhere)

  expect(marqueeTextsFor(elsewhere)?.texts).toEqual([title])
  over(elsewhere)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS)
  paint(500)
  expect(title.scrollLeft).toBe(30)
  expect(branch.scrollLeft).toBe(0)
  // Moving within the row does not start it again.
  over(branch)
  expect(title.scrollLeft).toBe(30)
})

test('nothing slides under a held button, and a press puts sliding text back', () => {
  const text = cutText(document.body, 120)
  over(text, 1)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS)
  expect(frames).toHaveLength(0)

  over(document.body)
  over(text)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS)
  paint(1000)
  expect(text.scrollLeft).toBe(60)
  document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  expect(text.scrollLeft).toBe(0)
})

test('nothing slides for a person who asked for less motion', () => {
  // jsdom has no matchMedia of its own.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
  const text = cutText(document.body, 120)
  over(text)
  vi.advanceTimersByTime(MARQUEE_START_DELAY_MS)
  expect(frames).toHaveLength(0)
})

test('a field keeps its own scrolling', () => {
  const field = document.createElement('input')
  field.className = 'truncate'
  document.body.appendChild(field)
  expect(marqueeTextsFor(field)).toBeNull()
})
