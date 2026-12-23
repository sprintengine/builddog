// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'

import { createSwipeReader, listenForSwipes, scrollsSideways, type SwipeDirection } from './swipeNavigation'

type Step = [deltaX: number, deltaY?: number]

/** Plays movements 16ms apart, as a trackpad sends them. */
function play(read: ReturnType<typeof createSwipeReader>, steps: Step[], from = 0, taken = () => false) {
  const swipes: SwipeDirection[] = []
  steps.forEach(([deltaX, deltaY = 0], index) => {
    const swipe = read({ deltaX, deltaY, timeStamp: from + index * 16 }, taken)
    if (swipe) swipes.push(swipe)
  })
  return swipes
}

// A push that speeds up, then coasts to a stop.
const push = [4, 12, 30, 48, 60, 52]
const coast = Array.from({ length: 40 }, (_, index) => 50 * 0.9 ** index)
const swipe = (sign: 1 | -1): Step[] => [...push, ...coast].map((delta) => [delta * sign])

afterEach(() => {
  document.body.innerHTML = ''
})

test('one swipe is one step, however long it coasts', () => {
  expect(play(createSwipeReader(), swipe(-1))).toEqual(['back'])
  expect(play(createSwipeReader(), swipe(1))).toEqual(['forward'])
})

test('a second swipe counts after a quiet, and while the first still coasts', () => {
  const read = createSwipeReader()
  expect(play(read, swipe(-1))).toEqual(['back'])
  expect(play(read, swipe(-1), 2_000)).toEqual(['back'])
  expect(play(createSwipeReader(), [...swipe(-1).slice(0, 30), ...swipe(-1)])).toEqual(['back', 'back'])
})

test('a scroll, a slanted scroll and a nudge are not swipes', () => {
  expect(play(createSwipeReader(), Array<Step>(40).fill([6, 40]))).toEqual([])
  expect(play(createSwipeReader(), Array<Step>(40).fill([-30, 24]))).toEqual([])
  expect(play(createSwipeReader(), Array<Step>(8).fill([-10]))).toEqual([])
})

test('a gesture that something else scrolled with stays its own after it reaches the edge', () => {
  let room = 5
  expect(play(createSwipeReader(), swipe(-1), 0, () => room-- > 0)).toEqual([])
})

test('a sideways scroller takes a swipe only the way that it can still scroll', () => {
  document.body.innerHTML = '<div id="wide" style="overflow-x: auto"><p id="inside">code</p></div>'
  const wide = document.getElementById('wide')!
  Object.defineProperties(wide, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } })
  const inside = document.getElementById('inside')
  expect(scrollsSideways(inside, 10)).toBe(true)
  expect(scrollsSideways(inside, -10)).toBe(false)
  wide.scrollLeft = 600
  expect(scrollsSideways(inside, 10)).toBe(false)
  expect(scrollsSideways(inside, -10)).toBe(true)
  wide.style.overflowX = 'hidden'
  expect(scrollsSideways(inside, -10)).toBe(false)
})

test('the window hears a swipe, but not a pinch or a movement that something used', () => {
  // An element of its own: a page's body cannot refuse a wheel movement.
  document.body.innerHTML = '<div></div>'
  const surface = document.body.firstElementChild!
  const heard: SwipeDirection[] = []
  const stop = listenForSwipes((direction) => heard.push(direction))
  const turn = (init: WheelEventInit = {}) =>
    surface.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: -200, ...init }))
  turn({ ctrlKey: true })
  turn({ shiftKey: true })
  expect(heard).toEqual([])
  turn()
  expect(heard).toEqual(['back'])
  stop()
  const use = (event: Event) => event.preventDefault()
  surface.addEventListener('wheel', use)
  const stopAgain = listenForSwipes((direction) => heard.push(direction))
  turn()
  expect(heard).toEqual(['back'])
  stopAgain()
})
