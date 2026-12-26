// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ComposerStopButton } from './composerControls'

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

test('Stop is the send’s own disc, and once pressed it says it is stopping and takes no second press', async () => {
  const onStop = vi.fn()
  const button = () => host.querySelector('button')!
  await act(async () => root.render(<ComposerStopButton stopping={false} onStop={onStop} />))
  expect(button().getAttribute('aria-label')).toBe('Stop responding')
  expect(button().getAttribute('aria-keyshortcuts')).toBe('Escape')
  expect(button().className).toContain('--sem-radius-pill')
  expect(button().className).not.toContain('--accent-primary')
  await act(async () => button().click())
  expect(onStop).toHaveBeenCalledTimes(1)

  await act(async () => root.render(<ComposerStopButton stopping onStop={onStop} />))
  expect(button().getAttribute('aria-label')).toBe('Stopping…')
  expect(button().getAttribute('aria-busy')).toBe('true')
  await act(async () => button().click())
  expect(onStop).toHaveBeenCalledTimes(1)
})
