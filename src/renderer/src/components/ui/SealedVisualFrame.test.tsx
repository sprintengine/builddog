// @vitest-environment jsdom
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { SEALED_VISUAL_CHANNEL } from '../../../../shared/sealed-visual'
import { DESKTOP_VISUAL_HOST_URL, VISUAL_HOST_PATH } from '../../../../shared/sealed-visual-host'
import { VISUAL_PICK_TIMEOUT_MS } from '../../../../shared/visual-pick'
import type { VisualPicker } from '../../lib/visual/visualPicker'
import { forgetVisualHeights } from '../../lib/visual/visualHeights'
import { SEALED_VISUAL_SANDBOX, SealedVisualFrame } from './SealedVisualFrame'
import { VISUAL_FRAME_MAX_HEIGHT } from './VisualFrame'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// An observer the test drives: it says when the box is near the view.
const observers: Array<{ callback: IntersectionObserverCallback; disconnected: boolean }> = []
class FakeObserver {
  record: { callback: IntersectionObserverCallback; disconnected: boolean }
  constructor(callback: IntersectionObserverCallback) {
    this.record = { callback, disconnected: false }
    observers.push(this.record)
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.record.disconnected = true
  }
}

function scroll(near: boolean) {
  act(() => {
    for (const { callback, disconnected } of observers)
      if (!disconnected) callback([{ isIntersecting: near } as IntersectionObserverEntry], {} as IntersectionObserver)
  })
}

let activation = { isActive: true }
let container: HTMLDivElement
let root: Root

beforeEach(() => {
  forgetVisualHeights()
  observers.length = 0
  activation = { isActive: true }
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  vi.stubGlobal('api', {})
  Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => activation })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const html = '<p>hi</p>'
const frame = () => container.querySelector('iframe')
const box = () => container.querySelector<HTMLElement>('[data-sealed-visual]')!

function render(onOpenLink = vi.fn()) {
  act(() => root.render(<SealedVisualFrame html={html} title="Open bugs" appearance="light" onOpenLink={onOpenLink} />))
  return onOpenLink
}

function post(data: unknown, source: Window | null | undefined = frame()?.contentWindow) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, source: source ?? null }))
  })
}

test('the frame runs scripts with no origin of its own, and nothing else', () => {
  render()
  scroll(true)
  const drawn = frame()!
  expect(SEALED_VISUAL_SANDBOX).toBe('allow-scripts')
  expect(drawn.getAttribute('sandbox')).toBe('allow-scripts')
  for (const token of ['allow-same-origin', 'allow-popups', 'allow-top-navigation', 'allow-modals', 'allow-forms'])
    expect(drawn.getAttribute('sandbox')).not.toContain(token)
  // A page of its own, never the app's: the shell serves a desktop window's.
  expect(drawn.getAttribute('src')).toBe(DESKTOP_VISUAL_HOST_URL)
  expect(drawn.hasAttribute('srcdoc')).toBe(false)
  expect(drawn.getAttribute('title')).toBe('Open bugs')
})

test('a browser tab and an embedded chat run it in the page beside the app', () => {
  vi.stubGlobal('api', { clientCapabilities: [] })
  render()
  scroll(true)
  expect(frame()!.getAttribute('src')).toBe(new URL(VISUAL_HOST_PATH, window.location.href).toString())

  // An embedded chat has no shell, and its page is two levels below the app's.
  act(() => root.render(null))
  vi.stubGlobal('api', undefined)
  const at = window.location.pathname
  window.history.replaceState(null, '', '/embed/conversation/abc-123')
  render()
  scroll(true)
  expect(frame()!.getAttribute('src')).toBe(new URL(VISUAL_HOST_PATH, window.location.href).toString())
  window.history.replaceState(null, '', at)
})

test('a frame is made only near the view and taken down when scrolled away, keeping its height', () => {
  render()
  expect(frame()).toBeNull()
  scroll(true)
  expect(frame()).not.toBeNull()
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'height', height: 312 })
  expect(box().style.height).toBe('312px')
  scroll(false)
  expect(frame()).toBeNull()
  // The reply does not move while the frame is gone.
  expect(box().style.height).toBe('312px')
  scroll(true)
  expect(frame()).not.toBeNull()
})

test('a height is taken only from its own frame, in the right shape, and held to the cap', () => {
  render()
  scroll(true)
  const before = box().style.height
  // Another window (another visual, the app itself) is not this frame.
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'height', height: 500 }, window)
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'height', height: 500 }, null)
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'height', height: '500' })
  post({ type: 'height', height: 500 })
  expect(box().style.height).toBe(before)
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'height', height: 1e9 })
  expect(box().style.height).toBe(`${VISUAL_FRAME_MAX_HEIGHT}px`)
})

test('a link opens only after a click in the frame, and only a web address', () => {
  const open = render()
  scroll(true)
  const request = (href: string) => post({ channel: SEALED_VISUAL_CHANNEL, type: 'open-link', href })
  // Asked with no click in the frame: the focus is elsewhere.
  request('https://example.com/a')
  expect(open).not.toHaveBeenCalled()
  // A click inside a frame leaves the app's focus on it.
  frame()!.tabIndex = 0
  frame()!.focus()
  activation = { isActive: false }
  request('https://example.com/a')
  expect(open).not.toHaveBeenCalled()
  activation = { isActive: true }
  request('javascript:void(0)')
  request('file:///Users/dev/notes.txt')
  expect(open).not.toHaveBeenCalled()
  request('https://example.com/a')
  expect(open).toHaveBeenCalledExactlyOnceWith('https://example.com/a')
  // The same click does not open a second.
  request('https://example.com/b')
  expect(open).toHaveBeenCalledTimes(1)
  // Nor does a request that claims to be from the frame but is not.
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'open-link', href: 'https://example.com/c' }, window)
  expect(open).toHaveBeenCalledTimes(1)
})

test('the theme is posted to the frame, and a frame taken down hears nothing', () => {
  render()
  scroll(true)
  const target = frame()!.contentWindow!
  const posted = vi.spyOn(target, 'postMessage')
  act(() => root.render(<SealedVisualFrame html={html} title="Open bugs" appearance="dark" />))
  expect(posted).toHaveBeenCalledWith(expect.objectContaining({ channel: SEALED_VISUAL_CHANNEL, type: 'theme' }), '*')
  const listeners = vi.spyOn(window, 'removeEventListener')
  scroll(false)
  expect(listeners).toHaveBeenCalledWith('message', expect.any(Function))
})

test('the visual is handed to its page once the page has loaded, before the theme', () => {
  render()
  scroll(true)
  const posted = vi.spyOn(frame()!.contentWindow!, 'postMessage')
  act(() => void frame()!.dispatchEvent(new Event('load')))
  expect(posted.mock.calls.map(([message]) => (message as { type: string }).type)).toEqual(['draw', 'theme'])
  expect(posted.mock.calls[0]?.[0]).toEqual({ channel: SEALED_VISUAL_CHANNEL, type: 'draw', html, title: 'Open bugs' })
})

test('what is at a point is asked of the frame, and an answer to another question is not taken', async () => {
  const pickerRef = createRef<VisualPicker>()
  act(() => root.render(<SealedVisualFrame html={html} title="Bugs" appearance="light" pickerRef={pickerRef} />))
  scroll(true)
  const posted = vi.spyOn(frame()!.contentWindow!, 'postMessage')
  const answer = pickerRef.current!(12, 30)
  const { id } = posted.mock.calls[0]![0] as { id: number }
  expect(posted).toHaveBeenCalledWith({ channel: SEALED_VISUAL_CHANNEL, type: 'pick-at', id, x: 12, y: 30 }, '*')
  const element = {
    selector: '#go',
    tagName: 'button',
    text: 'Go',
    attributes: {},
    outerHtml: '<button>',
    rect: { x: 0, y: 0, width: 5, height: 5 },
  }
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'picked', id: id + 7, element: { ...element, text: 'Other' } })
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'picked', id, element }, window)
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'picked', id, element })
  expect(await answer).toEqual(element)
})

test('a frame that never answers counts as nothing found', async () => {
  vi.useFakeTimers()
  const pickerRef = createRef<VisualPicker>()
  act(() => root.render(<SealedVisualFrame html={html} title="Bugs" appearance="light" pickerRef={pickerRef} />))
  scroll(true)
  const answer = pickerRef.current!(1, 1)
  vi.advanceTimersByTime(VISUAL_PICK_TIMEOUT_MS)
  expect(await answer).toBeNull()
  vi.useRealTimers()
})

test('unmounting, as the virtual list does with a row out of view, leaves no observer behind', () => {
  render()
  scroll(true)
  act(() => root.render(<></>))
  expect(frame()).toBeNull()
  expect(observers.every((observer) => observer.disconnected)).toBe(true)
})

test('a box made again for the same document starts at the height its frame last reported', () => {
  render()
  scroll(true)
  post({ channel: SEALED_VISUAL_CHANNEL, type: 'height', height: 312 })
  // The row is recycled, or the chat's layout is rebuilt: a new box, with no frame yet.
  act(() => root.unmount())
  root = createRoot(container)
  render()
  expect(frame()).toBeNull()
  expect(box().style.height).toBe('312px')
})

test('a right-click is taken only from the frame that the person just pressed in, and held to its box', () => {
  const onRightClick = vi.fn()
  act(() => root.render(<SealedVisualFrame html={html} title="Bugs" appearance="light" onRightClick={onRightClick} />))
  scroll(true)
  const drawn = frame()!
  // Laid out at 400 by 200 and drawn at half of that, as a zoomed viewer does.
  Object.defineProperties(drawn, { offsetWidth: { value: 400 }, offsetHeight: { value: 200 } })
  drawn.getBoundingClientRect = () => new DOMRect(100, 50, 200, 100)
  const rightClick = (at: object, source?: Window | null) =>
    post({ channel: SEALED_VISUAL_CHANNEL, type: 'right-click', ...at }, source)
  // Its script speaks up while the person is typing elsewhere.
  rightClick({ x: 40, y: 20 })
  expect(onRightClick).not.toHaveBeenCalled()
  drawn.tabIndex = 0
  drawn.focus()
  activation = { isActive: false }
  rightClick({ x: 40, y: 20 })
  activation = { isActive: true }
  rightClick({ x: 40, y: 20 }, window)
  rightClick({ x: 'left', y: 20 })
  expect(onRightClick).not.toHaveBeenCalled()
  rightClick({ x: 40, y: 20 })
  expect(onRightClick).toHaveBeenLastCalledWith({ x: 120, y: 60 })
  rightClick({ x: 1e9, y: -1e9 })
  expect(onRightClick).toHaveBeenLastCalledWith({ x: 300, y: 50 })
})

test('a frame is asked for its right-clicks only where somebody takes them', () => {
  const asked = () =>
    posted.mock.calls.map(([message]) => message as { type: string }).filter(({ type }) => type === 'right-clicks')
  render()
  scroll(true)
  const posted = vi.spyOn(frame()!.contentWindow!, 'postMessage')
  act(() => void frame()!.dispatchEvent(new Event('load')))
  expect(asked()).toEqual([])
  act(() => root.render(<SealedVisualFrame html={html} title="Bugs" appearance="light" onRightClick={vi.fn()} />))
  expect(asked().at(-1)).toMatchObject({ wanted: true })
  // The chat it is in stops taking comments.
  act(() => root.render(<SealedVisualFrame html={html} title="Bugs" appearance="light" />))
  expect(asked().at(-1)).toMatchObject({ wanted: false })
})
