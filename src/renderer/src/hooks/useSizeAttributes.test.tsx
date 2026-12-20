// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { useSizeAttributes, type SizeAttributes } from './useSizeAttributes'

// A stand-in ResizeObserver that the test drives by hand, as jsdom has none.
const observers = new Set<{ callback: ResizeObserverCallback; target: Element | null }>()
class FakeResizeObserver {
  entry: { callback: ResizeObserverCallback; target: Element | null }
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, target: null }
    observers.add(this.entry)
  }
  observe(target: Element) {
    this.entry.target = target
  }
  disconnect() {
    observers.delete(this.entry)
  }
}

function resize(width: number, height: number) {
  for (const { callback, target } of observers) {
    const entry = { target, contentRect: { width, height } } as unknown as ResizeObserverEntry
    callback([entry], {} as ResizeObserver)
  }
}

const SIZES: SizeAttributes = {
  'data-narrow': ({ width }) => width < 320,
  'data-columns': ({ width }) => (width >= 720 ? '5' : '2'),
}

function Probe() {
  return <div ref={useSizeAttributes<HTMLDivElement>(SIZES)} id="probe" />
}

afterEach(() => {
  observers.clear()
})

test('marks the element by its own size, and lets go of it when it unmounts', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<Probe />))
  const probe = host.querySelector('#probe')!
  expect(observers.size).toBe(1)

  resize(300, 40)
  expect(probe.getAttribute('data-narrow')).toBe('')
  expect(probe.getAttribute('data-columns')).toBe('2')

  resize(800, 40)
  expect(probe.hasAttribute('data-narrow')).toBe(false)
  expect(probe.getAttribute('data-columns')).toBe('5')

  await act(async () => root.unmount())
  expect(observers.size).toBe(0)
})
