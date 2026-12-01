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

test("this computer's chat is its own Studio's, by its id", async () => {
  useWorkspaceStore.setState(windowViewsOf([{ id: 'own-1', name: 'Own', agents: {} }]))
  expect(await paneChatOf('own-1')).toEqual({ environment: null, chatId: 'own-1' })
})
