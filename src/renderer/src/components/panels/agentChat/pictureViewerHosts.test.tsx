// @vitest-environment jsdom
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { ConversationLinkProvider } from './conversationLinks'
import { OpenDiagramButton } from './diagramViewer'
import { QueuedMessageRows } from './queuedTurnBubble'
import { TimelineRow, type TimelineChrome } from './timelineRows'

// The viewer is on the body, but in React's tree it is inside the row that
// opened it: nothing done in it may be taken for something done to the row.

let root: Root
let host: HTMLDivElement
const clipboardWriteImage = vi.fn(async (_image: { pngBase64: string }) => undefined)
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  clipboardWriteImage.mockClear()
  ;(window as unknown as { api: unknown }).api = { platform: 'darwin', clipboardWriteImage }
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

const attachment = (name: string): ConversationImageAttachment => ({
  id: name,
  name: `${name}.png`,
  mediaType: 'image/png',
  dataBase64: btoa(name),
  byteLength: name.length,
})
const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
const click = (name: string) => act(async () => button(name)!.click())
const viewer = () => document.querySelector('[data-diagram-viewer]')
const fire = (target: Element, event: Event) => act(async () => void target.dispatchEvent(event))
const rightClick = (target: Element) =>
  fire(target, new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
const press = (key: string, more: KeyboardEventInit = {}) =>
  fire(viewer()!, new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
const menu = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)

test('a queued message’s picture opens, and only a press on the message itself takes it back', async () => {
  const edited = vi.fn()
  const moved = vi.fn()
  const row = (id: string, text: string, attachments: ConversationImageAttachment[]) => ({
    id,
    text,
    attachments,
    sendNow: null,
    onEdit: edited,
  })
  function Queue() {
    const [rows] = useState([row('q', 'look', [attachment('one'), attachment('two')]), row('p', '', [attachment('p')])])
    return <QueuedMessageRows rows={rows} shortcutLabel="x" onMove={moved} />
  }
  await act(async () => root.render(<Queue />))
  await click('Open one.png')
  expect(viewer()).not.toBeNull()
  await fire(viewer()!, new MouseEvent('pointerdown', { bubbles: true }))
  await press('ArrowDown', { altKey: true })
  await click('Zoom in')
  await click('Close')
  expect(viewer()).toBeNull()
  expect(edited).not.toHaveBeenCalled()
  expect(moved).not.toHaveBeenCalled()
  expect(host.querySelector('button button')).toBeNull()
  // The words take it back, and a message of pictures alone has words for it too.
  const edits = [...host.querySelectorAll<HTMLButtonElement>('button')].filter((each) =>
    /^(look|1 image)$/u.test(each.textContent ?? ''),
  )
  expect(edits).toHaveLength(2)
  for (const each of edits) await act(async () => each.click())
  expect(edited).toHaveBeenCalledTimes(2)
})

test('a right-click in the viewer copies the picture that is shown, and never the message', async () => {
  const entry = { kind: 'user', id: 'u', text: 'two pictures', attachments: [attachment('one'), attachment('two')] }
  await act(async () =>
    root.render(
      <ConversationLinkProvider viewKey="v" workspaceId="w" agentId="a" cwd="/w" workspaceRoot="/w">
        <TimelineRow row={{ kind: 'user', id: 'u', entry } as never} chrome={{} as TimelineChrome} />
      </ConversationLinkProvider>,
    ),
  )
  // The message is a row on the page, as the list draws it.
  host.firstElementChild!.setAttribute('data-conversation-row-kind', 'user')
  await click('Open one.png')
  await press('ArrowRight')
  await rightClick(viewer()!.querySelector('img')!)
  expect(menu()).toEqual(['Copy image', 'Save picture…', 'Open in another app'])
  await act(async () => document.querySelector<HTMLElement>('[role="menuitem"]')!.click())
  expect(clipboardWriteImage.mock.calls.map(([image]) => image.pngBase64)).toEqual([btoa('two')])
  expect(menu()).toEqual([])
  // Beside the picture there is no menu, and Escape still closes the viewer.
  await rightClick(viewer()!)
  expect(menu()).toEqual([])
  await press('Escape')
  expect(viewer()).toBeNull()
})

test('a diagram’s viewer keeps its keys and what is done in it from the reply around it', async () => {
  const heard = vi.fn()
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"></svg>'
  await act(async () =>
    root.render(
      <div onClick={heard} onKeyDown={heard} onContextMenu={heard}>
        <OpenDiagramButton svg={svg} source="graph LR" />
      </div>,
    ),
  )
  await click('Open diagram')
  heard.mockClear()
  const zoom = () => viewer()!.querySelector('[data-zoom]')!.getAttribute('data-zoom')
  const fitted = zoom()
  await press('+')
  expect(zoom()).not.toBe(fitted)
  await press('0')
  expect(zoom()).toBe(fitted)
  await rightClick(viewer()!)
  await press('Escape')
  expect(viewer()).toBeNull()
  expect(heard).not.toHaveBeenCalled()
})
