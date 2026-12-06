// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import {
  BROWSER_SELECTION_CHANNEL,
  BROWSER_SELECTION_MOVED_CHANNEL,
  type BrowserPageSelection,
} from '../shared/browser'

// The words selected on a page, as the guest reports them: in full once the
// selection settles, and only where it sits as the page scrolls, so that a
// long selection is not read and sent again on every frame of a scroll.

const sent = vi.hoisted(() => [] as { channel: string; payload: unknown }[])
vi.mock('electron', () => ({
  ipcRenderer: {
    sendToHost: (channel: string, payload: unknown) => sent.push({ channel, payload }),
    on: () => undefined,
  },
  webFrame: { executeJavaScript: async () => null },
}))

await import('./browser-guest')

let top = 100
// jsdom lays nothing out: a range's box is set here, and moves with `top`.
Range.prototype.getBoundingClientRect = function () {
  return { left: 10, top, right: 90, bottom: top + 20, width: 80, height: 20, x: 10, y: top } as DOMRect
}
Range.prototype.getClientRects = function () {
  throw new Error('a selection is measured by its ranges’ boxes, not by every line’s')
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))

afterEach(() => {
  sent.length = 0
  document.getSelection()?.removeAllRanges()
})

test('a settled selection is reported with its words, and a scroll sends only where it is now', async () => {
  document.body.innerHTML = '<p id="p">Start your free trial today</p>'
  const range = document.createRange()
  range.selectNodeContents(document.getElementById('p')!)
  document.getSelection()!.addRange(range)
  document.dispatchEvent(new Event('pointerup'))
  await frame()
  const settled = sent.find((each) => each.channel === BROWSER_SELECTION_CHANNEL)?.payload as BrowserPageSelection
  expect(settled.text).toBe('Start your free trial today')
  expect(settled.rect).toEqual({ left: 10, top: 100, right: 90, bottom: 120 })

  sent.length = 0
  const read = vi.spyOn(Selection.prototype, 'toString')
  top = 40
  document.dispatchEvent(new Event('scroll'))
  document.dispatchEvent(new Event('scroll'))
  await frame()
  expect(read).not.toHaveBeenCalled()
  expect(sent).toEqual([
    {
      channel: BROWSER_SELECTION_MOVED_CHANNEL,
      payload: { rect: { left: 10, top: 40, right: 90, bottom: 60 }, viewport: expect.any(Object) },
    },
  ])
  read.mockRestore()
})

test('a scroll with no selection reported sends nothing', async () => {
  // The selection that the last test left is gone, and said to be once.
  document.dispatchEvent(new Event('selectionchange'))
  await frame()
  expect(sent).toEqual([{ channel: BROWSER_SELECTION_CHANNEL, payload: null }])
  sent.length = 0
  document.dispatchEvent(new Event('scroll'))
  await frame()
  expect(sent).toEqual([])
})
