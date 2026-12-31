// @vitest-environment jsdom
import { Model, type IJsonModel } from 'flexlayout-react'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { readSubagentViews, resetSubagentViews } from '../components/panels/agentChat/subagentViewStack'
import { useWorkspaceStore } from '../store/workspaceStore'
import { revealAgentTerminalTab } from './agentTabReveal'
import { layoutSeededFromAgents, registerModel, revealAgentTabOnMount, unregisterModel } from './modelRegistry'
import { windowViewsOf, type SeedRecord } from './windowViews.test-helper'

// A thread is an agent of its project's record, so what asks for an agent's tab
// can name one: a match in what a thread said, a session's row, a link.

const WS = 'storefront'
const agents = {
  main: { id: 'main', name: 'Main' },
  thread: { id: 'thread', name: 'Fix tax', subagentOf: { agentId: 'main', startedAt: 1 } },
  deeper: { id: 'deeper', name: 'Look it up', subagentOf: { agentId: 'thread', startedAt: 2 } },
}
const tab = { type: 'tab', id: 'main', component: 'agent', config: { agentId: 'main' } }
const layout = {
  global: {},
  borders: [],
  layout: { type: 'row', children: [{ type: 'tabset', id: 'chats', children: [tab] }] },
} as IJsonModel
let model: Model
const opened = () => readSubagentViews(WS, 'main').map((view) => (view.kind === 'chat' ? view.agentId : view.kind))
const tabs = () => JSON.stringify(model.toJson()).match(/"agentId":"\w+"/gu)

beforeEach(() => {
  useWorkspaceStore.setState({
    ...windowViewsOf([{ id: WS, name: 'Storefront', folderPath: null, agents }] as unknown as SeedRecord[]),
  })
  model = Model.fromJson(layout)
  registerModel(WS, model)
})
afterEach(() => {
  unregisterModel(WS)
  resetSubagentViews()
})

test('a thread that is asked for as an agent opens at its project\u2019s side, and never as a tab in the middle', () => {
  expect(revealAgentTerminalTab({ workspaceId: WS, agentId: 'thread', name: 'Fix tax' })).toBe(true)
  expect(opened()).toEqual(['thread'])
  revealAgentTabOnMount(WS, 'deeper', 'Look it up')
  expect(opened()).toEqual(['thread', 'deeper'])
  expect(tabs()).toEqual(['"agentId":"main"'])
})

test('a chat that is laid out from its agents has a tab for its own, and none for its sub-agents', () => {
  const empty = { global: {}, borders: [], layout: { type: 'row', children: [] } } as IJsonModel
  const seeded = JSON.stringify(layoutSeededFromAgents(empty, agents))
  expect(seeded).toContain('"agentId":"main"')
  expect(seeded).not.toContain('thread')
})
