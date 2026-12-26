import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useAttachmentHold, type AttachmentHold } from './useAttachmentHold'

let dom: JSDOM
beforeEach(() => {
  dom = new JSDOM('<!doctype html><body><div id="host"></div></body>')
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(() => {
  vi.unstubAllGlobals()
  dom.window.close()
})

async function hold(send: (action: string) => void) {
  let current!: AttachmentHold<string>
  function Probe() {
    current = useAttachmentHold(send)
    return null
  }
  const root = createRoot(dom.window.document.getElementById('host')!)
  await act(async () => root.render(<Probe />))
  return { get: () => current, unmount: () => act(async () => root.unmount()) }
}

test('a send waits for everything on its way in, and goes once, as it was pressed last', async () => {
  const send = vi.fn()
  const view = await hold(send)
  expect(view.get().holds('send'), 'with nothing on its way it goes at once').toBe(false)
  const one = Promise.withResolvers<void>()
  const two = Promise.withResolvers<void>()
  await act(async () => {
    void view.get().track(one.promise)
    void view.get().track(two.promise)
  })
  await act(async () => {
    expect(view.get().holds('send')).toBe(true)
    expect(view.get().holds('queue')).toBe(true)
  })
  expect(view.get().waiting).toBe(true)
  await act(async () => one.resolve())
  expect(send, 'one is still on its way').not.toHaveBeenCalled()
  await act(async () => two.resolve())
  expect(send.mock.calls).toEqual([['queue']])
  expect(view.get()).toMatchObject({ waiting: false, busy: false })
  await view.unmount()
})

test('one that is refused calls the send off with its reason, even when the others arrive', async () => {
  const send = vi.fn()
  const view = await hold(send)
  expect(view.get().refused('Too big.'), 'with no send waiting the reason stands alone').toBe('Too big.')
  const one = Promise.withResolvers<void>()
  await act(async () => void view.get().track(one.promise))
  await act(async () => void view.get().holds('send'))
  let said = ''
  await act(async () => {
    said = view.get().refused('Too big.')
  })
  expect(said).toBe('Too big. Your message wasn’t sent.')
  await act(async () => one.resolve())
  expect(send).not.toHaveBeenCalled()
  await view.unmount()
})
