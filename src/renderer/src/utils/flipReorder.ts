import { useLayoutEffect, useRef, type RefObject } from 'react'

export function useFlipReorder(listRef: RefObject<HTMLElement | null>, dependency: unknown): void {
  const previousRectsRef = useRef<Map<string, DOMRect>>(new Map())

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return

    const elements = Array.from(list.querySelectorAll<HTMLElement>('[data-flip-key]'))
    const newRects = new Map<string, DOMRect>()

    for (const element of elements) {
      const key = element.getAttribute('data-flip-key')
      if (!key) continue
      newRects.set(key, element.getBoundingClientRect())
    }

    for (const element of elements) {
      const key = element.getAttribute('data-flip-key')
      if (!key) continue
      const oldRect = previousRectsRef.current.get(key)
      const newRect = newRects.get(key)
      if (!oldRect || !newRect) continue
      const dx = oldRect.left - newRect.left
      const dy = oldRect.top - newRect.top
      if (dx === 0 && dy === 0) continue
      element.style.transform = `translate(${dx}px, ${dy}px)`
      element.style.transition = 'transform 0s'
      requestAnimationFrame(() => {
        element.style.transform = ''
        // not-copy: this is a CSS transition value that the browser reads.
        element.style.transition = 'transform var(--motion-normal) var(--motion-ease)'
      })
    }

    previousRectsRef.current = newRects
  }, [dependency, listRef])
}
