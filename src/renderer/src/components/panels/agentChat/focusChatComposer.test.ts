// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

// Where Primary+J puts the keyboard from a terminal (`terminal.focus`): the
// chat's composer, with the chat's tab brought forward first, because a
// terminal can share the chat's tabset and cover it.

vi.mock('../../../store/workspaceStore', () => ({ useWorkspaceStore: { getState: () => ({}) } }))
vi.mock('../../../store/windowChatViews', () => ({ selectActiveWorkspaceId: () => 'ws' }))

const { focusChatComposer, registerMountedChatView } = await import('./mountedChatViews')

const unregister: Array<() => void> = []
afterEach(() => unregister.splice(0).forEach((drop) => drop()))

test('the chat’s tab is shown before its composer takes the keyboard, and again once it has drawn', async () => {
  const steps: string[] = []
  unregister.push(
    registerMountedChatView({
      workspaceId: 'ws',
      agentId: 'chat-1',
      isFocused: () => false,
      toggleModelPicker: () => undefined,
      focusComposer: () => steps.push('focus'),
    }),
  )
  expect(focusChatComposer('ws', (agentId) => steps.push(`show ${agentId}`))).toBe(true)
  expect(steps).toEqual(['show chat-1', 'focus'])
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
  expect(steps).toEqual(['show chat-1', 'focus', 'focus'])
})

test('a workspace with no chat drawn takes nothing', () => {
  const shown: string[] = []
  expect(focusChatComposer('other', (agentId) => shown.push(agentId))).toBe(false)
  expect(shown).toEqual([])
})
