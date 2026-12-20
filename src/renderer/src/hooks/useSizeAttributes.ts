import { useCallback, type RefCallback } from 'react'

// Breakpoints on an element's own size, written onto the element as data
// attributes for the stylesheet to read.
//
// The app's own document has no CSS size containers: no `container-type` of
// `size` or `inline-size`, no Tailwind container class and no container
// units. Since Electron 45.8.1, Chromium stops the window's renderer on a check
// in `Document::UpdateStyleAndLayoutTree` (`SkippedContainerRecalc`) that only
// a size container can trip, so this hook does what a container query did.
// `scripts/lint-size-containers.mjs` keeps size containers out. An element that
// was one keeps the containment that came with it (`contain: inline-size`, or
// `size`), so that what is inside it still does not size it.
//
// A ResizeObserver reports the element's content box, which is the size that
// a container query read. It reports after layout and before paint, so the
// first frame is already drawn with the right attributes. Attributes rather
// than React state, as in `useScrollEdges`: a resize restyles only what reads
// them and never re-renders what is inside.

export type ContentSize = { width: number; height: number }

/**
 * Each attribute's rule, from the element's content box: `true` sets the
 * attribute empty, a string sets it to that value, and `false` removes it.
 */
export type SizeAttributes = Readonly<Record<string, (size: ContentSize) => boolean | string>>

/**
 * A ref that keeps its element marked with `attributes` as its size changes.
 * Pass a constant: the ref is a new one whenever `attributes` is.
 */
export function useSizeAttributes<T extends HTMLElement>(attributes: SizeAttributes): RefCallback<T> {
  return useCallback(
    (element: T | null) => {
      if (!element || typeof ResizeObserver !== 'function') return
      const observer = new ResizeObserver((entries) => {
        const box = entries[entries.length - 1]?.contentRect
        if (!box) return
        // At a zoom other than 100%, the observer reports a box that is 320px
        // wide as 319.984375px, a sixty-fourth short of what a container query
        // read. Rounded to a sixteenth, a box exactly at a breakpoint lands on
        // the same side of it as it did.
        const size = { width: Math.round(box.width * 16) / 16, height: Math.round(box.height * 16) / 16 }
        for (const [name, rule] of Object.entries(attributes)) {
          const value = rule(size)
          const next = value === false ? null : value === true ? '' : value
          // An unchanged attribute is left alone, so a resize that crosses no
          // breakpoint restyles nothing.
          if (element.getAttribute(name) === next) continue
          if (next === null) element.removeAttribute(name)
          else element.setAttribute(name, next)
        }
      })
      observer.observe(element)
      return () => observer.disconnect()
    },
    [attributes],
  )
}
