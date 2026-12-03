import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test } from 'vitest'

// A menu opened at the pointer is kept inside the window, and kept there when
// it grows after it opened: a menu with pages takes each page's height, and a
// taller page near the window's bottom edge must not run off it.

test('a menu that grows after it opened is clamped into the window again', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true

  // The test DOM lays nothing out: the menu says the height it is given here,
  // and the observer is told when it changes, as a browser's would be.
  let height = 200
  const observers: Array<() => void> = []
  anyGlobal.ResizeObserver = class {
    constructor(private readonly tell: () => void) {}
    observe(): void {
      observers.push(() => this.tell())
      this.tell()
    }
    disconnect(): void {}
    unobserve(): void {}
  }
  dom.window.HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return { width: 280, height, top: 0, left: 0, right: 280, bottom: height, x: 0, y: 0, toJSON: () => ({}) }
  } as never
  Object.defineProperty(dom.window, 'innerHeight', { value: 800, configurable: true })
  Object.defineProperty(dom.window, 'innerWidth', { value: 1200, configurable: true })

  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ContextMenu, MenuItem } = await import('./ContextMenu')
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  try {
    React.act(() => {
      root.render(
        <ContextMenu x={100} y={560} ariaLabel="Chat actions" onClose={() => undefined}>
          <MenuItem onClick={() => undefined}>Open</MenuItem>
        </ContextMenu>,
      )
    })
    const surface = () => dom.window.document.querySelector<HTMLElement>('[role="menu"]')!
    assert.equal(surface().style.top, '560px', 'it fits below the pointer when it opens')

    // A page twice the height slides in.
    height = 400
    React.act(() => {
      for (const tell of observers) tell()
    })
    assert.equal(surface().style.top, '160px', 'it moves to stay inside the window')
  } finally {
    React.act(() => root.unmount())
    host.remove()
  }
})
