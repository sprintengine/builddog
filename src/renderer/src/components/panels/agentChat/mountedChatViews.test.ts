// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'
import { PANEL_COMMAND_EVENT } from '../../../utils/panelCommands'
import { focusChatComposer, registerMountedChatView, respondToModelPickerToggle } from './mountedChatViews'
import {
  needThreads,
  openSubagentView,
  openWorkTab,
  placeSubagentViews,
  popSubagentView,
  resetSubagentViews,
} from './subagentViewStack'

afterEach(resetSubagentViews)

test('with a sub-agent at a chat’s right, what no chat has the keyboard for goes to the chat in the middle', () => {
  useWorkspaceStore.setState(
    windowViewsOf([{ id: 'ws', name: 'Storefront', folderPath: '/Users/dev/storefront', agents: {} }] as SeedRecord[]),
  )
  let focused: string | null = null
  const composer = vi.fn()
  const view = (agentId: string) =>
    registerMountedChatView({
      workspaceId: 'ws',
      agentId,
      isFocused: () => focused === agentId,
      toggleModelPicker: () => undefined,
      focusComposer: () => composer(agentId),
    })
  const answers = () => respondToModelPickerToggle()?.agentId
  const stops = [view('chat'), view('thread')]
  openSubagentView('ws', 'chat', { kind: 'chat', agentId: 'thread' }, 0)
  placeSubagentViews('ws', 'chat', 'beside')
  expect(answers()).toBe('chat')
  focusChatComposer('ws')
  expect(composer).toHaveBeenLastCalledWith('chat')
  focused = 'thread'
  expect(answers()).toBe('thread')
  // Where it covers the chat, it is the one that the person sees.
  focused = null
  placeSubagentViews('ws', 'chat', 'over')
  expect(answers()).toBe('thread')
  stops.forEach((stop) => stop())
})

test('a thread that a project keeps drawn out of sight answers nothing for the chat in the middle', () => {
  useWorkspaceStore.setState(
    windowViewsOf([{ id: 'ws', name: 'Storefront', folderPath: '/Users/dev/storefront', agents: {} }] as SeedRecord[]),
  )
  const view = (agentId: string) =>
    registerMountedChatView({
      workspaceId: 'ws',
      agentId,
      isFocused: () => false,
      toggleModelPicker: () => undefined,
    })
  const stops = [view('chat'), view('thread')]
  placeSubagentViews('ws', 'chat', 'work')
  stops.push(openWorkTab('ws', 'chat'))
  openSubagentView('ws', 'chat', { kind: 'chat', agentId: 'thread' }, 0)
  popSubagentView('ws', 'chat')
  expect(respondToModelPickerToggle()?.agentId).toBe('chat')
  stops.forEach((stop) => stop())
})

test.each(['work', 'beside', 'over'] as const)(
  'a sub-agent drawn only for its artifact answers nothing for the chat in the middle (%s)',
  (at) => {
    useWorkspaceStore.setState(
      windowViewsOf([
        { id: 'ws', name: 'Storefront', folderPath: '/Users/dev/storefront', agents: {} },
      ] as SeedRecord[]),
    )
    const restarted: string[] = []
    const composer = vi.fn()
    const view = (agentId: string, hasComposer = true) =>
      registerMountedChatView({
        workspaceId: 'ws',
        agentId,
        isFocused: () => false,
        toggleModelPicker: () => undefined,
        restartSession: () => void restarted.push(agentId),
        focusComposer: hasComposer ? () => composer(agentId) : undefined,
      })
    const restart = () =>
      window.dispatchEvent(new CustomEvent(PANEL_COMMAND_EVENT, { detail: { id: 'chat.restartSession' } }))
    const stopChat = view('chat', false)
    placeSubagentViews('ws', 'chat', at)
    const letGo = needThreads('ws', 'chat', ['thread'])
    const stopThread = view('thread')
    restart()
    expect(restarted).toEqual(['chat'])
    // The chat has no message box here, and the keyboard does not go to one that is out of sight.
    expect(focusChatComposer('ws')).toBe(false)
    stopChat()
    restart()
    expect(restarted).toEqual(['chat'])
    // Opened, it is a chat like any other.
    openSubagentView('ws', 'chat', { kind: 'chat', agentId: 'thread' }, 0)
    restart()
    expect(restarted).toEqual(['chat', 'thread'])
    letGo()
    stopThread()
  },
)
