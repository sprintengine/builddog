// The two-finger swipe on a Mac's trackpad that goes back and forward, as it
// does in a browser. Electron reports only a three-finger swipe, so this one is
// read from the wheel events that a two-finger movement arrives as. They do not
// say when the fingers land or lift, and they go on arriving while the scroll
// coasts to a stop, so a gesture ends at a short quiet.

export type SwipeDirection = 'back' | 'forward'

type WheelMove = { deltaX: number; deltaY: number; timeStamp: number }

/** How far sideways a swipe has to travel, in pixels. */
const SWIPE_DISTANCE = 150
/** How much further it has to go sideways than up or down. */
const SIDEWAYS_RATIO = 2.5
/** A quiet this long ends a gesture. */
const QUIET_MS = 160
/** After a swipe, how soon a fresh push may count as the next one. */
const NEXT_SWIPE_MS = 250

/**
 * Reads wheel movements into swipes, one for each gesture. `taken` says whether
 * something under the pointer uses the movement itself, in which case the whole
 * gesture is its own, the coasting included.
 */
export function createSwipeReader(): (move: WheelMove, taken: () => boolean) => SwipeDirection | null {
  let state: 'reading' | 'swiped' | 'taken' = 'reading'
  let x = 0
  let y = 0
  let lastAt = -Infinity
  let swipedAt = 0
  // The slowest movement since the swipe. Coasting only slows down, so a
  // movement well above it is the fingers pushing again.
  let slowest = Infinity

  const restart = () => {
    state = 'reading'
    x = 0
    y = 0
  }

  return (move, taken) => {
    if (move.timeStamp - lastAt > QUIET_MS) restart()
    lastAt = move.timeStamp
    const speed = Math.abs(move.deltaX)

    if (state === 'swiped') {
      const pushedAgain = move.timeStamp - swipedAt > NEXT_SWIPE_MS && speed > slowest * 2 + 8
      slowest = Math.min(slowest, speed)
      if (!pushedAgain) return null
      restart()
    }
    if (state === 'taken') return null

    // A movement up or down is a scroll, and one that turns round starts over.
    if (speed <= Math.abs(move.deltaY)) {
      restart()
      return null
    }
    if (taken()) {
      state = 'taken'
      return null
    }
    if (Math.sign(move.deltaX) !== Math.sign(x)) restart()
    x += move.deltaX
    y += Math.abs(move.deltaY)
    if (Math.abs(x) < SWIPE_DISTANCE || Math.abs(x) < y * SIDEWAYS_RATIO) return null

    state = 'swiped'
    swipedAt = move.timeStamp
    slowest = speed
    return x < 0 ? 'back' : 'forward'
  }
}

/** Whether something from `target` up can still scroll sideways the way that `deltaX` goes. */
export function scrollsSideways(target: EventTarget | null, deltaX: number): boolean {
  for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
    const room = element.scrollWidth - element.clientWidth
    if (room <= 1) continue
    const overflow = getComputedStyle(element).overflowX
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    if (deltaX < 0 ? element.scrollLeft > 0 : element.scrollLeft < room - 1) return true
  }
  return false
}

/** Calls `onSwipe` for each two-finger swipe in the window. Returns how to stop. */
export function listenForSwipes(onSwipe: (direction: SwipeDirection) => void): () => void {
  const read = createSwipeReader()
  const onWheel = (event: WheelEvent) => {
    // A pinch arrives with Control held, and a mouse's wheel turns sideways with Shift.
    if (event.ctrlKey || event.shiftKey || event.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return
    const direction = read(event, () => event.defaultPrevented || scrollsSideways(event.target, event.deltaX))
    if (direction) onSwipe(direction)
  }
  window.addEventListener('wheel', onWheel, { passive: true })
  return () => window.removeEventListener('wheel', onWheel)
}
