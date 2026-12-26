// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { Disclosure } from './Disclosure'

let root: Root
let host: HTMLElement
let finish: (() => void) | null = null
let cancelled: () => void = () => {}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  finish = null
  cancelled = () => {}
  delete (Element.prototype as { animate?: unknown }).animate
})

const animate = vi.fn(function () {
  const animation = { onfinish: null as null | (() => void), cancel: () => cancelled() }
  finish = () => animation.onfinish?.()
  return animation
})

function show(open: boolean, words: string): void {
  act(() =>
    root.render(
      <Disclosure open={open} id="more">
        {words}
      </Disclosure>,
    ),
  )
}

test('closed, nothing is mounted; without motion it opens and closes in one step', () => {
  show(false, 'Details')
  expect(host.innerHTML).toBe('')
  show(true, 'Details')
  expect(host.querySelector('#more')?.textContent).toBe('Details')
  show(false, 'Details')
  expect(host.innerHTML).toBe('')
})

test('with motion it shows what it held until it has closed, out of reach of the keyboard', () => {
  animate.mockClear()
  Element.prototype.animate = animate as never
  show(true, 'Two worktrees')
  expect(animate, 'one that starts open is simply there').not.toHaveBeenCalled()
  show(false, '')
  const panel = host.querySelector<HTMLElement>('#more')!
  expect(panel.textContent).toBe('Two worktrees')
  expect(panel.hasAttribute('inert')).toBe(true)
  act(() => finish!())
  expect(host.innerHTML).toBe('')
  show(true, 'Three worktrees')
  show(false, '')
  show(true, 'Three worktrees')
  act(() => finish!())
  expect(host.textContent, 'opened again on the way, it stays').toBe('Three worktrees')
})

test('the panel is gone before its closing motion is let go, so it never shows at full height again', () => {
  Element.prototype.animate = animate as never
  show(true, 'Two worktrees')
  show(false, '')
  const held: string[] = []
  cancelled = () => held.push(host.innerHTML)
  // As in a window: the finish is told outside any act, and React would draw later.
  finish!()
  expect(held).toEqual([''])
})
