// @vitest-environment jsdom
//
// The outline that a window draws while a tab from another window is dragged
// over it, and what it tells main. The rule for which window takes which tab
// is tabDragSignal.test.ts; here are the window's own events.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { TabDropOutline } from './TabDropOutline'
import { tabDragSignalType, type DropWindow } from './tabDragSignal'

const secondWindow: DropWindow = { at: { kind: 'workspace', windowId: 'workspace-b' }, workspaceId: null }
const chatType = tabDragSignalType({ tab: { kind: 'chat' }, workspaceId: 'chat-a', windowId: 'primary' })
const fileType = tabDragSignalType({ tab: { kind: 'file' }, workspaceId: 'chat-a', windowId: 'primary' })

let root: Root | null = null
let host: HTMLElement | null = null
let report: ReturnType<typeof vi.fn>

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  report = vi.fn()
  ;(window as unknown as { api: unknown }).api = { reportTabDropTarget: report }
  host = document.createElement('div')
  document.body.append(host)
  const child = document.createElement('span')
  child.id = 'inner'
  document.body.append(child)
  root = createRoot(host)
  await act(async () => root!.render(<TabDropOutline window={secondWindow} />))
})

afterEach(async () => {
  await act(async () => root?.unmount())
  document.body.replaceChildren()
  root = null
  host = null
})

/** Fire a drag event as the browser would, and say whether it was accepted. */
async function drag(type: string, types: string[], target: Element = document.body): Promise<boolean> {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { types, dropEffect: 'none' } })
  await act(async () => {
    target.dispatchEvent(event)
  })
  return event.defaultPrevented
}

const outline = (): Element | null => document.querySelector('[data-testid="tab-drop-outline"]')

test('a tab that would land here lights the window up until the drag leaves it', async () => {
  expect(await drag('dragenter', [chatType])).toBe(true)
  expect(outline()).not.toBe(null)
  expect(report).toHaveBeenLastCalledWith(true)
  // Moving from one element to the next enters the new one before it leaves the old.
  await drag('dragenter', [chatType], document.getElementById('inner')!)
  await drag('dragleave', [chatType])
  expect(outline()).not.toBe(null)
  expect(await drag('dragover', [chatType])).toBe(true)
  await drag('dragleave', [chatType], document.getElementById('inner')!)
  expect(outline()).toBe(null)
  expect(report).toHaveBeenLastCalledWith(false)
  expect(report).toHaveBeenCalledTimes(2)
})

test('a drop takes the outline away and leaves main to forget the window once the source has asked', async () => {
  await drag('dragenter', [chatType])
  await drag('drop', [chatType])
  expect(outline()).toBe(null)
  expect(report).toHaveBeenCalledTimes(1)
  expect(report).toHaveBeenLastCalledWith(true)
})

test('a tab that would not land here, or a drag that is not a tab, shows nothing and is not accepted', async () => {
  expect(await drag('dragenter', [fileType])).toBe(false)
  expect(await drag('dragover', ['text/plain'])).toBe(false)
  expect(outline()).toBe(null)
  expect(report).not.toHaveBeenCalled()
})
