// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ResidentWorkingRow } from './residentThread'
import { ResidentThreadRow } from './residentThreadRow'
import type { TimelineChrome } from './timelineRows'

// A long-lived agent's working line changes to its long line when the step has run for long
// enough, without anything else in the chat changing.

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  vi.setSystemTime(10_000)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

const chrome = { assistantName: 'Biscuit', onRetry: () => {}, retryDisabled: false } as TimelineChrome

const row: ResidentWorkingRow = {
  kind: 'working',
  id: 'working-indicator-row',
  stage: 'tool',
  label: 'Fetching…',
  long: { label: 'Digging deeper…', at: 40_000 },
}

test('the line switches to the long line when the step has run long', () => {
  act(() => root.render(<ResidentThreadRow row={row} chrome={chrome} />))
  expect(host.textContent).toContain('Fetching…')
  expect(host.textContent).not.toContain('Digging deeper…')
  act(() => vi.advanceTimersByTime(29_999))
  expect(host.textContent).toContain('Fetching…')
  act(() => vi.advanceTimersByTime(1))
  expect(host.textContent).toContain('Digging deeper…')
  expect(host.textContent).not.toContain('Fetching…')
})

test('a new step starts on its own line again', () => {
  act(() => root.render(<ResidentThreadRow row={row} chrome={chrome} />))
  act(() => vi.advanceTimersByTime(30_000))
  expect(host.textContent).toContain('Digging deeper…')
  const next: ResidentWorkingRow = {
    ...row,
    label: 'Sniffing through files…',
    long: { label: 'Digging deeper…', at: 70_000 },
  }
  act(() => root.render(<ResidentThreadRow row={next} chrome={chrome} />))
  expect(host.textContent).toContain('Sniffing through files…')
})
