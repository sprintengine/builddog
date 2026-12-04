// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { useReturnedPromptStore, type ReturnedPrompt } from '../../../store/returnedPromptStore'
import { ReturnedPromptRows } from './ReturnedPromptRows'

// A first message that never reached its agent shows in that agent's chat,
// with Copy message, until the person dismisses it. The bell was the only
// place it survived before.

let root: Root
let host: HTMLDivElement
let copied: string[] = []

function heldMessage(over: Partial<ReturnedPrompt> = {}): ReturnedPrompt {
  return {
    id: 'p-1',
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    title: 'Iris did not get your first message',
    reason: 'Kimi Code exited before it was ready; nothing was typed.',
    text: 'Refactor the parser\nand keep the tests green',
    at: '2026-12-04T14:02:00.000Z',
    ...over,
  }
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  copied = []
  ;(window as unknown as { api: unknown }).api = {
    clipboardWriteText: async (text: string) => void copied.push(text),
  }
  useReturnedPromptStore.setState({ prompts: [] })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const copyButton = () =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === 'Copy message')

test('the message shows in its own chat, with why it was not typed', () => {
  useReturnedPromptStore.getState().add(heldMessage())
  useReturnedPromptStore.getState().add(heldMessage({ id: 'p-2', agentId: 'agent-2', text: 'another agent' }))
  act(() => root.render(<ReturnedPromptRows workspaceId="ws-1" agentId="agent-1" />))
  const rows = host.querySelectorAll('[data-returned-prompt]')
  expect(rows).toHaveLength(1)
  expect(host.textContent).toContain('Iris did not get your first message.')
  expect(host.textContent).toContain('exited before it was ready')
  expect(host.textContent).toContain('Refactor the parser')
  expect(host.textContent).not.toContain('another agent')
})

test('Copy message gives it back exactly as written', async () => {
  useReturnedPromptStore.getState().add(heldMessage())
  act(() => root.render(<ReturnedPromptRows workspaceId="ws-1" agentId="agent-1" />))
  await act(async () => {
    copyButton()!.click()
    await Promise.resolve()
  })
  expect(copied).toEqual(['Refactor the parser\nand keep the tests green'])
})

test('dismissing it takes it away; a chat with none draws nothing', () => {
  useReturnedPromptStore.getState().add(heldMessage())
  act(() => root.render(<ReturnedPromptRows workspaceId="ws-1" agentId="agent-1" />))
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.click())
  expect(useReturnedPromptStore.getState().prompts).toEqual([])
  expect(host.innerHTML).toBe('')
})

test('the same message is kept once', () => {
  useReturnedPromptStore.getState().add(heldMessage())
  useReturnedPromptStore.getState().add(heldMessage())
  expect(useReturnedPromptStore.getState().prompts).toHaveLength(1)
})
