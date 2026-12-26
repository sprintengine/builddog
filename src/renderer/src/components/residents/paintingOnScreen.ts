import { useEffect } from 'react'
import { create } from 'zustand'

// Whether a dog bot's painting reaches up behind the window's own buttons.
// They get a ground of their own on a painting, and on a plain page, such as
// the one that says that no dog bot can run here, that ground was a stray
// white block in the corner. The page is drawn far below the buttons, so the
// ground says that it is there.

const useGrounds = create<{ count: number }>()(() => ({ count: 0 }))
const move = (by: 1 | -1): void => useGrounds.setState(({ count }) => ({ count: count + by }))

/** For the ground itself: a painting is on screen for as long as it is mounted. */
export function useShowsPainting(): void {
  useEffect(() => {
    move(1)
    return () => move(-1)
  }, [])
}

/** Whether a painting is on screen. */
export const usePaintingOnScreen = (): boolean => useGrounds(({ count }) => count > 0)
