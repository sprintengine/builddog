// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { TruncatedText } from './TruncatedText'

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

// In a column that centres its children, a wrapper free to grow takes the text's
// own width: the text then fits, the tooltip comes off, and the two layouts swap
// every frame. jsdom has no layout, so what is held here is the wrapper's cap.
// A cut line slides under the pointer, so its tooltip is for a person whom
// nothing slides for: one who asked for less motion.
test('the tooltip wrapper is held to the width the bare text had', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
  act(() => root.render(<TruncatedText as="h2" text="A title longer than its column" />))
  const wrapper = host.querySelector('h2')?.parentElement
  expect(wrapper?.className).toContain('max-w-full')
})

test('a cut line that can slide has no tooltip saying the same words, and is not measured for one', () => {
  const measured = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
  act(() => root.render(<TruncatedText as="h2" text="A title longer than its column" />))
  expect(host.querySelector('h2')?.parentElement).toBe(host)
  expect(measured).not.toHaveBeenCalled()
})

test('a label on screen takes its tooltip when the person asks for less motion, and gives it back', () => {
  const query = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', () => query)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(400)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200)
  act(() => root.render(<TruncatedText as="h2" text="A title longer than its column" />))
  const bare = () => host.querySelector('h2')?.parentElement === host
  const set = (matches: boolean) =>
    act(() => {
      query.matches = matches
      query.dispatchEvent(new Event('change'))
    })
  expect(bare()).toBe(true)
  set(true)
  expect(bare()).toBe(false)
  set(false)
  expect(bare()).toBe(true)
})

test('a clamped paragraph is still measured, and takes a tooltip when a line is hidden', () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40)
  act(() => root.render(<TruncatedText as="div" multiline className="line-clamp-2" text="A long description" />))
  expect(host.querySelector('.line-clamp-2')?.parentElement).not.toBe(host)
})
