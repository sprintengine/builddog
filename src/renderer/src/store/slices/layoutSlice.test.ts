import assert from 'node:assert/strict'

import type { IJsonModel } from 'flexlayout-react'
import type { LayoutTemplate, Workspace, WorkspaceWindowState } from '../../../../shared/workspace'
import { ownChatView } from '../../../../shared/chat-views.test-helper'
import { useWorkspaceStore } from '../workspaceStore'
import { chatViewOfWorkspace, windowChatView } from '../windowChatViews'
import { createLayoutSlice } from './layoutSlice'
import { test } from 'vitest'

test('layoutSlice', async () => {
  const standardTemplate: LayoutTemplate = {
    id: 'layout-test',
    name: 'Layout Test',
    description: 'Layout test template',
    layout: {
      global: { tabSetEnableDrop: true, tabEnableClose: false },
      borders: [],
      layout: {
        type: 'row',
        children: [
          {
            type: 'tabset',
            weight: 100,
            children: [{ type: 'tab', name: 'Editor', component: 'editor' }],
          },
        ],
      },
    },
  }

  // A chat's layout is its view's (`windowChatViews.ts`): the record names
  // the chat, its view holds the layout.
  const carrier = {
    workspaces: [{ id: 'carrier-workspace' } as Workspace],
    chatViews: [windowChatView(ownChatView('carrier-workspace', standardTemplate.layout))],
    workspaceWindows: [] as WorkspaceWindowState[],
  }
  // The layout a drag leaves behind: updateLayout writes it through, on the bare
  // carrier and through the real store alike.
  const draggedLayout: IJsonModel = {
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        { type: 'tabset', weight: 60, children: [{ type: 'tab', name: 'Editor', component: 'editor' }] },
        {
          type: 'tabset',
          weight: 40,
          children: [{ type: 'tab', name: 'Agent', component: 'agent', config: { agentId: 'a-1' } }],
        },
      ],
    },
  }
  const layoutSlice = createLayoutSlice((mutator) => mutator(carrier))
  layoutSlice.updateLayout('carrier-workspace', draggedLayout)
  assert.deepEqual(carrier.chatViews[0].layoutModel, draggedLayout)

  const workspaceId = useWorkspaceStore.getState().addWorkspace(standardTemplate, { name: 'Layout Workspace' })
  useWorkspaceStore.getState().updateLayout(workspaceId, draggedLayout)
  assert.deepEqual(chatViewOfWorkspace(useWorkspaceStore.getState(), workspaceId)?.layoutModel, draggedLayout)

  console.log('layoutSlice.test.ts: ok')
})
