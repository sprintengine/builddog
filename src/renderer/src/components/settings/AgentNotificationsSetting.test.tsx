import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test } from 'vitest'

import { MACOS_NOTIFICATION_SETTINGS_URL } from '../../../../shared/agent-notifications'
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

test('a test banner says how it went, and where to look when the system held it back', async () => {
  let shown = false
  const opened: string[] = []
  ;(window as unknown as { api: object }).api = {
    platform: 'darwin',
    getAgentNotifications: async () => 'banner',
    getFinishedTurnNotifications: async () => true,
    testAgentNotification: async () => ({ shown }),
    openExternal: async (url: string) => {
      opened.push(url)
      return { ok: true }
    },
  }
  const button = (name: string) =>
    [...container.querySelectorAll('button')].find((each) => each.textContent === name) as HTMLButtonElement
  await act(async () => root.render(<AgentNotificationsSetting />))
  assert.equal(button(words.openSystemSettings), undefined)
  await act(async () => button(words.sendATest).click())
  assert.ok(container.textContent?.includes(words.notShown))
  await act(async () => button(words.openSystemSettings).click())
  assert.deepEqual(opened, [MACOS_NOTIFICATION_SETTINGS_URL])
  shown = true
  await act(async () => button(words.sendATest).click())
  assert.ok(container.textContent?.includes(words.sent))
})
