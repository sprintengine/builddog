// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { forgetVisualHeights } from '../../lib/visual/visualHeights'
import { VISUAL_FRAME_MAX_HEIGHT, VisualFrame } from './VisualFrame'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  forgetVisualHeights()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function render(): HTMLIFrameElement {
  act(() => root.render(<VisualFrame srcDoc="<p>Chart</p>" title="Weekly active users" />))
  return container.querySelector('iframe')!
}

// jsdom lays nothing out: the frame's document is given the height it would have.
function loadAt(frame: HTMLIFrameElement, height: number): void {
  const body = frame.contentDocument!.body
  body.getBoundingClientRect = () => ({ height }) as DOMRect
  act(() => void frame.dispatchEvent(new Event('load')))
}

test('the frame runs nothing: its sandbox grants the origin, to be measured, and no scripts', () => {
  const frame = render()
  expect(frame.getAttribute('sandbox')).toBe('allow-same-origin')
  expect(frame.getAttribute('title')).toBe('Weekly active users')
  expect(frame.getAttribute('loading')).toBe('lazy')
  expect(frame.getAttribute('srcdoc')).toBe('<p>Chart</p>')
})

test('the frame is as tall as its document, up to the cap', () => {
  const frame = render()
  // A reservation until it has loaded.
  expect(frame.style.height).toBe('160px')
  loadAt(frame, 312.4)
  expect(frame.style.height).toBe('313px')
  loadAt(frame, 4000)
  expect(frame.style.height).toBe(`${VISUAL_FRAME_MAX_HEIGHT}px`)
  // A document that measures nothing keeps the height it has.
  loadAt(frame, 0)
  expect(frame.style.height).toBe(`${VISUAL_FRAME_MAX_HEIGHT}px`)
})

test('a frame made again for the same document starts at the height it was last measured at', () => {
  loadAt(render(), 312.4)
  // The row is recycled, or the chat's layout is rebuilt: a new frame.
  act(() => root.unmount())
  root = createRoot(container)
  const again = render()
  expect(again.style.height).toBe('313px')
  // The new frame is still measured, and that measure wins.
  loadAt(again, 280)
  expect(again.style.height).toBe('280px')
})

test('a right-click on the document is handed on at its place in the window, but for what it can copy', () => {
  const onRightClick = vi.fn()
  const draw = (taken: boolean) =>
    act(() => root.render(<VisualFrame srcDoc="<p>Chart</p>" title="Users" {...(taken ? { onRightClick } : {})} />))
  draw(true)
  const frame = container.querySelector('iframe')!
  Object.defineProperties(frame, { offsetWidth: { value: 400 }, offsetHeight: { value: 200 } })
  frame.getBoundingClientRect = () => new DOMRect(100, 50, 200, 100)
  const page = frame.contentDocument!
  page.body.innerHTML = '<p>Chart</p><a href="https://example.com/">Source</a><input>'
  loadAt(frame, 200)
  const rightClick = (selector: string) => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 20 })
    act(() => void page.querySelector(selector)!.dispatchEvent(event))
    return event.defaultPrevented
  }
  const press = (type: string) => page.body.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 2 }))
  expect(rightClick('p')).toBe(true)
  expect(onRightClick).toHaveBeenCalledExactlyOnceWith({ x: 120, y: 60 })
  // A link, a field and selected words keep the window's own menu.
  expect(rightClick('a')).toBe(false)
  expect(rightClick('input')).toBe(false)
  page.getSelection()!.selectAllChildren(page.querySelector('p')!)
  press('mousedown')
  expect(rightClick('p')).toBe(false)
  press('mouseup')
  expect(rightClick('p')).toBe(false)
  // A Mac selects the word under a right-click by itself, which is not a selection to keep.
  page.getSelection()!.removeAllRanges()
  press('mousedown')
  page.getSelection()!.selectAllChildren(page.querySelector('p')!)
  expect(rightClick('p')).toBe(true)
  expect(onRightClick).toHaveBeenCalledTimes(2)
  // Nobody to comment to: nothing changes.
  press('mouseup')
  page.getSelection()!.removeAllRanges()
  draw(false)
  expect(rightClick('p')).toBe(false)
})
