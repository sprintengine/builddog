// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ViewablePicture } from './pictureViewer'
import { VisualCommentsProvider } from './visualCommentStore'

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const press = (key: string) =>
  act(
    async () =>
      void document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })),
  )
const shown = () => document.querySelector<HTMLImageElement>('[data-diagram-viewer] img')?.getAttribute('src')
const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
const click = (name: string) => act(async () => button(name)!.click())
const picture = (name: string, open?: () => void) => (
  <ViewablePicture
    src={`data:image/png;base64,${btoa(name)}`}
    name={name}
    label={`Open ${name}`}
    imageClassName=""
    elsewhere={open && { label: 'Open in a tab', open }}
  />
)
const src = (name: string) => `data:image/png;base64,${btoa(name)}`

test('a picture opens larger, and the arrow keys and buttons walk the pictures of its own message', async () => {
  await act(async () =>
    root.render(
      <>
        <div data-conversation-row-kind="user">{picture('sent')}</div>
        <div data-conversation-row-kind="assistant">
          {picture('one')}
          {picture('two')}
          {picture('one')}
        </div>
      </>,
    ),
  )
  await click('Open two')
  expect(shown()).toBe(src('two'))
  expect(document.body.textContent).toContain('2 of 2')
  expect(button('Next picture')!.disabled).toBe(true)
  await press('ArrowRight')
  expect(shown()).toBe(src('two'))
  await press('ArrowLeft')
  expect(shown()).toBe(src('one'))
  await click('Next picture')
  expect(shown()).toBe(src('two'))
})

test('a picture on its own has nothing to walk, and still opens where it lives', async () => {
  const open = vi.fn()
  await act(async () => root.render(picture('alone', open)))
  await click('Open alone')
  expect(button('Next picture')).toBeNull()
  await click('Open in a tab')
  expect(open).toHaveBeenCalledOnce()
  expect(shown()).toBeUndefined()
})

test('the open picture’s own menu starts with a comment on the place under it, in a chat that takes one', async () => {
  const comment = vi.fn()
  const nothing = { comments: [], sends: 0 }
  const chat = {
    subscribe: () => () => undefined,
    read: () => nothing,
    comment,
    edit: vi.fn(),
    send: vi.fn(),
    notePicture: vi.fn(),
  }
  const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
  const items = () => [...document.querySelectorAll('[role=menu] [role=menuitem]')].map((each) => each.textContent)
  const rightClick = () =>
    act(
      async () =>
        void document
          .querySelector('[data-diagram-viewer] img')!
          .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 25 })),
    )
  await act(async () => root.render(<VisualCommentsProvider value={null}>{picture('alone')}</VisualCommentsProvider>))
  await click('Open alone')
  await rightClick()
  expect(items()).toEqual(['Copy image', 'Save picture…'])
  await act(async () => root.render(<VisualCommentsProvider value={chat}>{picture('alone')}</VisualCommentsProvider>))
  await rightClick()
  expect(items()).toEqual(['Leave a comment', 'Copy image', 'Save picture…'])
  await act(async () => document.querySelector<HTMLElement>('[role=menuitem]')!.click())
  expect(comment.mock.calls[0]?.[0]).toMatchObject({ visual: { kind: 'picture', spot: { x: 25, y: 25 } } })
  box.mockRestore()
})
