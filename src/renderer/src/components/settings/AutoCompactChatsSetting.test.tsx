// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { useWorkspaceStore } from '../../store/workspaceStore'
import { AutoCompactChatsSetting } from './AutoCompactChatsSetting'

// Settings ▸ Agents' default for Auto compact: what it does in one line, and
// the switch every chat left unset follows.

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useWorkspaceStore.getState().setAutoCompactChats(false)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root.render(<AutoCompactChatsSetting />))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const toggle = () => host.querySelector<HTMLElement>('[role="switch"]')!

test('the row says it is a default and what Auto compact does', () => {
  expect(host.textContent).toContain('Auto compact chats by default')
  expect(host.textContent).toContain('just before its prompt cache expires')
  expect(host.textContent).toContain('A chat’s own menu can switch it for that chat.')
  expect(toggle().getAttribute('aria-checked')).toBe('false')
})

test('switching it on stores the default', () => {
  act(() => toggle().click())
  expect(useWorkspaceStore.getState().appSettings.autoCompactChats).toBe(true)
  expect(toggle().getAttribute('aria-checked')).toBe('true')
})
