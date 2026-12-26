import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test } from 'vitest'

import { copy } from '../../../../shared/copy'
import { AgentNotificationsSetting } from './AgentNotificationsSetting'

// Settings, Chats: which chats raise a banner. Both values are main's.

const words = copy.settings.agentNotificationsSetting

let root: Root
let container: HTMLElement

const toggle = () => container.querySelector<HTMLElement>('[role="switch"]')

beforeEach(() => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const g = globalThis as unknown as Record<string, unknown>
  g.window = dom.window
  g.document = dom.window.document
  g.navigator = dom.window.navigator
  g.HTMLElement = dom.window.HTMLElement
  g.HTMLButtonElement = dom.window.HTMLButtonElement
  g.Node = dom.window.Node
  g.MouseEvent = dom.window.MouseEvent
  g.getComputedStyle = dom.window.getComputedStyle
  g.IS_REACT_ACT_ENVIRONMENT = true
  container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
})

test('finished turns are switched off on their own, and the switch goes with the banners', async () => {
  const writes: boolean[] = []
  ;(window as unknown as { api: object }).api = {
    getAgentNotifications: async () => 'banner',
    setAgentNotifications: async (mode: string) => mode,
    getFinishedTurnNotifications: async () => true,
    setFinishedTurnNotifications: async (enabled: boolean) => {
      writes.push(enabled)
      return enabled
    },
  }
  await act(async () => root.render(<AgentNotificationsSetting />))
  assert.ok(container.textContent?.includes(words.finishedTurnsHelp))
  assert.equal(toggle()?.getAttribute('aria-checked'), 'true')
  await act(async () => toggle()!.click())
  assert.deepEqual(writes, [false])

  const off = [...container.querySelectorAll('button')].find((button) => button.textContent === words.off)
  await act(async () => off!.click())
  assert.equal(toggle(), null)
})
