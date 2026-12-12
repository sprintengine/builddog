// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { bindScrollbarReveal, HOLD_MS } from './scrollbarReveal'

let unbind: () => void = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  unbind = bindScrollbarReveal(document)
})

afterEach(() => {
  unbind()
  vi.useRealTimers()
  document.body.replaceChildren()
})

test('an area shows its bar while it scrolls and rests once it has been still for the hold', () => {
  const list = document.body.appendChild(document.createElement('div'))
  assert.equal(list.getAttribute('data-scrollbar'), null)

  list.dispatchEvent(new Event('scroll'))
  assert.equal(list.getAttribute('data-scrollbar'), 'shown')

  // Another scroll before the hold runs out starts the hold again.
  vi.advanceTimersByTime(HOLD_MS - 1)
  list.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(HOLD_MS - 1)
  assert.equal(list.getAttribute('data-scrollbar'), 'shown')

  vi.advanceTimersByTime(1)
  assert.equal(list.getAttribute('data-scrollbar'), 'rest')
})

test('a wheel over an editor or a terminal shows its bar, and a wheel elsewhere marks nothing', () => {
  const editor = document.body.appendChild(document.createElement('div'))
  editor.className = 'monaco-scrollable-element'
  const line = editor.appendChild(document.createElement('span'))
  const plain = document.body.appendChild(document.createElement('div'))

  line.dispatchEvent(new Event('wheel', { bubbles: true }))
  plain.dispatchEvent(new Event('wheel', { bubbles: true }))
  assert.equal(editor.getAttribute('data-scrollbar'), 'shown')
  assert.equal(plain.getAttribute('data-scrollbar'), null)
})
