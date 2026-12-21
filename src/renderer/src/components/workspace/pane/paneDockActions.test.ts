import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Actions, Model, type IJsonModel } from 'flexlayout-react'

import type { Workspace, WorkspacePaneState } from '../../../../../shared/workspace'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { windowViewsOf, type SeedRecord } from '../../../utils/windowViews.test-helper'
import { registerModel } from '../../../utils/modelRegistry'
import { agentCardJson, paneTabJson } from './paneDock'
import { closeActiveToolTab } from './paneDockActions'

// Primary+W on a tool's strip closes the tool through the store, as the tab's
// own X does. Deleting only the layout's tab skips the layout's cleanup, so the
// tool would stay open and its tab would come back.

const WS = 'ws-close-tool'

async function seed(paneState: WorkspacePaneState): Promise<void> {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.setState({
    ...windowViewsOf([
      { id: WS, name: 'Close', folderPath: '/Users/dev/close', agents: {}, paneState } as unknown as Workspace,
    ] as SeedRecord[]),
  })
}

async function paneNow(): Promise<WorkspacePaneState | undefined> {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  return chatViewOfWorkspace(useWorkspaceStore.getState(), WS)?.paneState
}

function layoutWith(tabId: string): Model {
  const model = Model.fromJson({
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        { type: 'tabset', id: 'chats', children: [{ type: 'tab', id: 'chat', component: 'agent' }] },
        { type: 'tabset', id: 'tools', children: [paneTabJson({ id: tabId }, 'Files'), agentCardJson('Agent')] },
      ],
    },
  } as IJsonModel)
  registerModel(WS, model)
  return model
}

test('Primary+W on a tool in front of the active strip closes the tool in the store', async () => {
  await seed({ open: true, activeTabId: 'files', tabs: [{ id: 'files', kind: 'files' }] } as WorkspacePaneState)
  const model = layoutWith('files')
  model.doAction(Actions.setActiveTabset('tools'))

  assert.equal(closeActiveToolTab(WS), true)
  assert.deepEqual(
    (await paneNow())?.tabs.map((tab) => tab.id),
    [],
  )
})

test('Primary+W on the agent summary hides it in the store', async () => {
  await seed({ open: true, tabs: [] } as unknown as WorkspacePaneState)
  const model = layoutWith('files')
  model.doAction(Actions.selectTab('agent-card'))
  model.doAction(Actions.setActiveTabset('tools'))

  assert.equal(closeActiveToolTab(WS), true)
  assert.equal((await paneNow())?.open, false)
})

test('Primary+W on a chat is left to the layout', async () => {
  await seed({ open: true, tabs: [] } as unknown as WorkspacePaneState)
  const model = layoutWith('files')
  model.doAction(Actions.setActiveTabset('chats'))

  assert.equal(closeActiveToolTab(WS), false)
})
