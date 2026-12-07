// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { StackedProgress, stackedProgressText } from './StackedProgress'

let root: Root | null = null
let host: HTMLDivElement | null = null

function draw(node: React.ReactNode): HTMLDivElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(node))
  return host
}

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

test('a stage is one segment as wide as its count, in the fixed order, and an empty stage draws none', () => {
  const view = draw(<StackedProgress label="Sprint" counts={{ remaining: 7, done: 4, progress: 5 }} />)
  const bar = view.querySelector<HTMLElement>('[role="progressbar"]')!
  const segments = Array.from(bar.querySelectorAll<HTMLElement>('[data-stage]'))
  expect(segments.map((segment) => segment.dataset.stage)).toEqual(['done', 'progress', 'remaining'])
  expect(segments.map((segment) => segment.style.flexGrow)).toEqual(['4', '5', '7'])
  expect(bar.getAttribute('aria-valuemax')).toBe('16')
  expect(bar.getAttribute('aria-valuenow')).toBe('4')
  expect(bar.getAttribute('aria-valuetext')).toBe('4 done, 5 in progress, 7 remaining')
  expect(bar.getAttribute('aria-label')).toBe('Sprint')
})

test('cells draw one segment per item, and only a live bar breathes', () => {
  const view = draw(<StackedProgress counts={{ done: 2, progress: 1, remaining: 1 }} cells live decorative />)
  const bar = view.querySelector<HTMLElement>('[data-stacked-progress="cells"]')!
  expect(bar.getAttribute('aria-hidden')).toBe('true')
  expect(bar.querySelectorAll('[data-stage]')).toHaveLength(4)
  expect(bar.querySelectorAll('.stacked-progress-pulse')).toHaveLength(1)
})

test('no work draws no bar, and the words say so', () => {
  expect(draw(<StackedProgress counts={{ done: 0 }} />).innerHTML).toBe('')
  expect(stackedProgressText({ done: 0 })).toBe('Nothing yet')
  expect(stackedProgressText({ done: 1, review: 2 })).toBe('1 done, 2 in review')
})
