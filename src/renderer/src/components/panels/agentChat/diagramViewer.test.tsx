// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { DiagramViewer } from './diagramViewer'
import { VisualCommentsProvider } from './visualCommentStore'

// What a trackpad pinch and a wheel with the control key held do to the zoom.

let root: Root
let host: HTMLElement

beforeEach(async () => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () =>
    root.render(<DiagramViewer source="graph LR" svg='<svg viewBox="0 0 100 100"></svg>' onClose={() => undefined} />),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const zoom = () => document.querySelector('[data-zoom]')!.getAttribute('data-zoom')
const wheel = (...deltas: number[]) =>
  act(async () => {
    for (const deltaY of deltas)
      document
        .querySelector('[data-diagram-viewer]')!
        .dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, cancelable: true }))
  })

test('a pinch, which arrives as many small wheel events, zooms by how far it went and not by how many there were', async () => {
  expect(zoom()).toBe('100%')
  await wheel(-3, -3, -3)
  expect(zoom()).toBe('100%')
  await wheel(-6, -6, -6)
  expect(zoom()).toBe('125%')
})

test('a notch of a mouse wheel is one step, either way', async () => {
  await wheel(-100)
  expect(zoom()).toBe('125%')
  await wheel(100)
  expect(zoom()).toBe('100%')
})

test('a right-click on a box of a diagram comments on the box', async () => {
  const comment = vi.fn()
  const nothing = { comments: [], sends: 0 }
  const chat = {
    subscribe: () => () => undefined,
    read: () => nothing,
    comment,
    edit: vi.fn(),
    send: vi.fn(),
    notePicture: vi.fn(),
  }
  const svg = '<svg viewBox="0 0 200 100"><g id="lexer"><text>Lexer</text></g></svg>'
  await act(async () =>
    root.render(
      <VisualCommentsProvider value={chat}>
        <DiagramViewer source="graph LR" svg={svg} onClose={() => undefined} />
      </VisualCommentsProvider>,
    ),
  )
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
  const label = document.querySelector('[data-zoom] text')!
  document.elementsFromPoint = () => [label]
  const at = { bubbles: true, cancelable: true, clientX: 50, clientY: 25, button: 2 }
  await act(async () => void label.dispatchEvent(new MouseEvent('contextmenu', at)))
  await act(async () => document.querySelector<HTMLElement>('[role=menuitem]')!.click())
  expect(comment.mock.calls[0]?.[0]).toMatchObject({
    quote: 'Lexer',
    visual: { spot: { x: 25, y: 25 }, element: { tag: 'text' } },
  })
  box.mockRestore()
})
