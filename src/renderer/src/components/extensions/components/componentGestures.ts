// The stationary rule for a surface panel's presses. A press on one of
// Studio's own controls (a Button, IconButton, ListItem, Link or MenuItem) grants the
// panel one gesture-gated call, such as opening a URL, but only when that
// control has stood still for 500 ms. What the tree says about each control
// is every client's (packages/surface-reader/src/stationary.ts). Where each
// control sits is measured here: the person scrolling the panel is not a
// move, so positions are measured on screen, with the panel's own scroll
// added back, and nothing else. A whole panel moving (an error banner
// appearing above its tree) moves every control in it.
//
// Both halves run on an injected clock, so they are testable without a
// window.

import { createContext, useContext } from 'react'

import {
  COMPONENT_SETTLE_MS,
  type ComponentGestureStability,
} from '../../../../../../packages/surface-reader/src/stationary'

export {
  COMPONENT_SETTLE_MS,
  COMPONENT_SIGNATURE_MAX_LENGTH,
  componentGestureId,
  componentGestureIdOf,
  createComponentGestureStability,
  type ComponentGestureStability,
} from '../../../../../../packages/surface-reader/src/stationary'

/** Where each tracked control sits on screen, the panel's own scroll added back. */
export type ComponentGestureGeometry = {
  /** Stable per id, so React does not attach it again (and reset it) on every render. */
  refFor(id: string): (element: Element | null) => void
  setContainer(element: Element | null): void
  /** Measure every control again: after each commit, and just before a press is judged. */
  sample(now?: number): void
  /** True when every control under this id has kept its place for `settleMs` (and one exists). */
  isSettled(id: string, now: number, settleMs?: number): boolean
}

export function createComponentGestureGeometry(clock: () => number): ComponentGestureGeometry {
  const placements = new Map<Element, { id: string; rect: string; since: number }>()
  const refs = new Map<string, (element: Element | null) => void>()
  const attached = new Map<string, Set<Element>>()
  let container: Element | null = null

  // The window's viewport is the reference: it does not move. Only the
  // panel's scrolling is taken out; the panel itself moving is a move.
  const rectOf = (element: Element): string => {
    const box = element.getBoundingClientRect()
    const left = box.left + (container?.scrollLeft ?? 0)
    const top = box.top + (container?.scrollTop ?? 0)
    return `${left},${top},${box.width},${box.height}`
  }

  return {
    refFor(id) {
      let ref = refs.get(id)
      if (!ref) {
        ref = (element) => {
          const elements = attached.get(id) ?? new Set<Element>()
          attached.set(id, elements)
          if (element) {
            elements.add(element)
            placements.set(element, { id, rect: rectOf(element), since: clock() })
            return
          }
          // React detaches with null, without saying which element: drop the disconnected ones.
          for (const known of elements) {
            if (known.isConnected) continue
            elements.delete(known)
            placements.delete(known)
          }
        }
        refs.set(id, ref)
      }
      return ref
    },
    setContainer(element) {
      container = element
    },
    sample(now = clock()) {
      for (const [element, placement] of placements) {
        if (!element.isConnected) {
          placements.delete(element)
          continue
        }
        const rect = rectOf(element)
        if (rect !== placement.rect) placements.set(element, { ...placement, rect, since: now })
      }
    },
    isSettled(id, now, settleMs = COMPONENT_SETTLE_MS) {
      let found = false
      for (const placement of placements.values()) {
        if (placement.id !== id) continue
        if (now - placement.since < settleMs) return false
        found = true
      }
      return found
    },
  }
}

/** Both halves, judged together: the one question a press asks. */
export type ComponentGestures = {
  stability: ComponentGestureStability
  geometry: ComponentGestureGeometry
  clock: () => number
}

export function isComponentControlSettled(gestures: ComponentGestures, id: string): boolean {
  const now = gestures.clock()
  gestures.geometry.sample(now)
  return gestures.stability.isSettled(id, now) && gestures.geometry.isSettled(id, now)
}

export const ComponentGesturesContext = createContext<ComponentGestures | null>(null)

/** The ref that tracks an element's place under `id`, when the view tracks gestures. */
export function useGestureRef(id: string | null): ((element: Element | null) => void) | undefined {
  const gestures = useContext(ComponentGesturesContext)
  return id === null ? undefined : gestures?.geometry.refFor(id)
}
