// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'

import { useWorkspaceStore } from '../../../store/workspaceStore'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'
import { focusChatComposer, registerMountedChatView, respondToModelPickerToggle } from './mountedChatViews'
import {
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
