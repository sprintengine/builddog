// @vitest-environment jsdom
import { act, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { useShownAgain } from './useShownAgain'

afterEach(() => vi.unstubAllGlobals())

test('says when a view that had no size has one again, and not when it is first drawn or resized', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let measured: () => void = () => undefined
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measured = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  let boxes = 1
  const shown = vi.fn()
  function View() {
    const ref = useRef<HTMLDivElement>(null)
    useShownAgain(ref, shown)
    return <div ref={ref} />
  }
  const place = document.createElement('div')
  const root = createRoot(place)
  act(() => root.render(<View />))
  place.firstElementChild!.getClientRects = () => ({ length: boxes }) as DOMRectList
  measured()
  measured()
  expect(shown).not.toHaveBeenCalled()
  boxes = 0
  measured()
  expect(shown).not.toHaveBeenCalled()
  boxes = 1
  measured()
  expect(shown).toHaveBeenCalledOnce()
  act(() => root.unmount())
})
