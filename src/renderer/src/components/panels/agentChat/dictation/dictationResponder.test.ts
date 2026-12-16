// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest'

// Which composer the dictation shortcut (`chat.dictate`) reaches: a chat's or
// New chat's, as `mountedChatViews.ts` picks it.

vi.mock('../../../../store/workspaceStore', () => ({ useWorkspaceStore: { getState: () => ({}) } }))
vi.mock('../../../../store/windowChatViews', () => ({ selectActiveWorkspaceId: () => 'ws' }))

const { DICTATE_COMMAND, registerMountedChatView, registerNewChatComposer } = await import('../mountedChatViews')
const { dispatchPanelCommandEvent } = await import('../../../../utils/panelCommands')

const pressed: string[] = []
const unregister: Array<() => void> = []

function chatView(name: string, options: { focused?: boolean; workspaceId?: string } = {}) {
  unregister.push(
    registerMountedChatView({
      workspaceId: options.workspaceId ?? 'ws',
      agentId: name,
      isFocused: () => options.focused === true,
      toggleModelPicker: () => undefined,
      toggleDictation: () => pressed.push(name),
    }),
  )
}

function newChat(name: string, options: { focused?: boolean; shown?: boolean } = {}) {
  const drop = registerNewChatComposer({
    isFocused: () => options.focused === true,
    isShown: () => options.shown !== false,
    toggleDictation: () => pressed.push(name),
  })
  unregister.push(drop)
  return drop
}

afterEach(() => {
  for (const drop of unregister.splice(0)) drop()
  pressed.length = 0
})

describe('the dictation shortcut', () => {
  test('goes to the chat whose composer has the keyboard, over a New chat that is shown', () => {
    chatView('chat', { focused: true })
    newChat('new chat')
    dispatchPanelCommandEvent(DICTATE_COMMAND)
    expect(pressed).toEqual(['chat'])
  })

  test('goes to the New chat that has the keyboard', () => {
    chatView('chat')
    newChat('new chat', { focused: true })
    dispatchPanelCommandEvent(DICTATE_COMMAND)
    expect(pressed).toEqual(['new chat'])
  })

  test('goes to a New chat in front rather than to the chat that it covers', () => {
    chatView('chat')
    newChat('new chat')
    dispatchPanelCommandEvent(DICTATE_COMMAND)
    expect(pressed).toEqual(['new chat'])
  })

  test('goes to the active workspace’s chat while New chat is not shown', () => {
    chatView('chat')
    newChat('new chat', { shown: false })
    dispatchPanelCommandEvent(DICTATE_COMMAND)
    expect(pressed).toEqual(['chat'])
  })

  test('reaches a New chat with no chat drawn, and nothing once it is gone', () => {
    const drop = newChat('new chat')
    dispatchPanelCommandEvent(DICTATE_COMMAND)
    drop()
    dispatchPanelCommandEvent(DICTATE_COMMAND)
    expect(pressed).toEqual(['new chat'])
  })
})
