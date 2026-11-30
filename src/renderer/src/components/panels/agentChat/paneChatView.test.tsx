// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { windowViewsOf } from '../../../utils/windowViews.test-helper'
import type { PaneChat } from './paneChat'

const { useWorkspaceStore } = await import('../../../store/workspaceStore')
const { usePaneChat } = await import('./paneChat')

// A pane column's chat is read off its view (`windowChatViews.ts`): the route
// and the chat id there, a waiting view's included; the machine's name is its
// record's.

async function paneChatOf(workspaceId: string): Promise<PaneChat> {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  let seen: PaneChat | null = null
  function Probe() {
    seen = usePaneChat(workspaceId)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  await act(async () => root.unmount())
  return seen!
}

const attached = {
  id: 'attached-1',
  name: 'Router work',
  agents: {},
  remoteOrigin: { connectionId: 'pair-1', machineName: 'mac-mini', workspaceId: 'far-chat' },
} as never

test("this computer's chat is its own Studio's, by its id", async () => {
  useWorkspaceStore.setState(windowViewsOf([{ id: 'own-1', name: 'Own', agents: {} }]))
  expect(await paneChatOf('own-1')).toEqual({ environment: null, chatId: 'own-1' })
})

test("a waiting view's chat is its route's, by its chat id there", async () => {
  useWorkspaceStore.setState(windowViewsOf([attached]))
  expect(useWorkspaceStore.getState().chatViews[0]?.key).toBe('waiting:tailnet:pair-1|far-chat')
  expect(await paneChatOf('attached-1')).toEqual({
    environment: { route: 'tailnet:pair-1', name: 'mac-mini' },
    chatId: 'far-chat',
    listed: { connectionId: 'pair-1' },
  })
})

test('a placed view reads the same chat at its address', async () => {
  useWorkspaceStore.setState(windowViewsOf([attached], { known: { 'tailnet:pair-1': 'env-desk-b-000000000001' } }))
  expect(useWorkspaceStore.getState().chatViews[0]?.key).toBe('env-desk-b-000000000001:far-chat')
  expect(await paneChatOf('attached-1')).toEqual({
    environment: { route: 'tailnet:pair-1', name: 'mac-mini' },
    chatId: 'far-chat',
    listed: { connectionId: 'pair-1' },
  })
})
