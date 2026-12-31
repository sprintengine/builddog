import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Actions, Model, RowNode, TabNode, TabSetNode, type IJsonModel, type IJsonTabSetNode } from 'flexlayout-react'

import { savedLayoutWithAgentTab } from './agentTabLayout.test-helper'
import { dockOfTabset, dockTab, layoutWithoutRetiredTabs, paneTabJson, paneTabNodeId } from './paneDock'

// Where a tool's tab lands in a chat's layout. These layouts are never drawn,
// so every strip measures as nothing, and a strip's place is what it was made
// for (its `dock` config) or, for the chats' own strip, `center`.

const CHATS: IJsonTabSetNode = {
  type: 'tabset',
  id: 'chats',
  weight: 60,
  children: [{ type: 'tab', id: 'chat', component: 'agent' }],
}

function layout(children: IJsonTabSetNode[] = [CHATS]): Model {
  return Model.fromJson({ global: {}, borders: [], layout: { type: 'row', children } } as IJsonModel)
}

function strip(model: Model, paneTabId: string): TabSetNode {
  const node = model.getNodeById(paneTabNodeId(paneTabId))
  assert.ok(node instanceof TabNode, `tab ${paneTabId} is in the layout`)
  const parent = node.getParent()
  assert.ok(parent instanceof TabSetNode)
  return parent
}

/** A strip's share of the row it stands in. */
function share(tabset: TabSetNode): number {
  const row = tabset.getParent() as RowNode
  const total = row.getChildren().reduce((sum, child) => sum + (child as TabSetNode | RowNode).getWeight(), 0)
  return tabset.getWeight() / total
}

test('a layout saved with a thread in the middle of its project opens without that tab', () => {
  const agent = (id: string) => ({ type: 'tab', id, name: id, component: 'agent', config: { agentId: id } })
  const saved = {
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        { type: 'tabset', id: 'a', children: [agent('main')] },
        { type: 'tabset', id: 'b', children: [agent('thread')] },
      ],
    },
  } as IJsonModel
  const opened = JSON.stringify(layoutWithoutRetiredTabs(saved, (id) => id === 'thread'))
  assert.ok(opened.includes('"main"') && !opened.includes('"thread"'))
})

test('a tool docked left or right gets a strip of its own at that edge of the layout', () => {
  for (const [dock, index, expected] of [
    ['left', 0, 0.2],
    ['right', 1, 0.22],
  ] as const) {
    const model = layout()
    assert.equal(dockTab(model, paneTabJson({ id: 't' }, 'Tool'), dock, true), true)
    const tabset = strip(model, 't')
    assert.equal(tabset.getParent(), model.getRootRow())
    assert.equal(model.getRootRow()!.getChildren().indexOf(tabset), index, `${dock} stands at its edge`)
    assert.equal(dockOfTabset(model, tabset), dock, 'and the strip remembers what it was made for')
    assert.ok(Math.abs(share(tabset) - expected) < 1e-9, `${dock} takes its share of the row`)
  }
})

test('a tool docked at the bottom gets a strip under everything, the full width of the layout', () => {
  const model = layout()
  dockTab(model, paneTabJson({ id: 't' }, 'Tool'), 'bottom', true)
  const tabset = strip(model, 't')
  const column = tabset.getParent() as RowNode
  assert.equal(column.getChildren().at(-1), tabset, 'the last in the column')
  assert.ok(column.getChildren().includes(model.getNodeById('chats') as TabSetNode), 'below the chats')
  assert.equal(dockOfTabset(model, tabset), 'bottom')
  assert.ok(Math.abs(share(tabset) - 0.3) < 1e-9)
})

test('a tool docked beside the chats splits their width, and the two keep what the chats had', () => {
  const files: IJsonTabSetNode = {
    type: 'tabset',
    id: 'files',
    weight: 40,
    config: { dock: 'left' },
    children: [{ type: 'tab', id: 'pane-f', component: 'pane-tab', config: { paneTabId: 'f' } }],
  }
  const model = layout([files, CHATS])
  dockTab(model, paneTabJson({ id: 't' }, 'Tool'), 'beside', true)
  const tabset = strip(model, 't')
  const chats = model.getNodeById('chats') as TabSetNode
  const row = model.getRootRow()!.getChildren()
  assert.equal(row.indexOf(tabset), row.indexOf(chats) + 1, 'right after the chats')
  assert.ok(Math.abs(chats.getWeight() + tabset.getWeight() - 60) < 1e-9)
  assert.equal((model.getNodeById('files') as TabSetNode).getWeight(), 40, 'the strip at the left keeps its width')
  assert.equal(dockOfTabset(model, tabset), 'beside')
})

test('a second tool docked in the same place joins the strip already there', () => {
  const model = layout()
  dockTab(model, paneTabJson({ id: 'a' }, 'A'), 'left', true)
  dockTab(model, paneTabJson({ id: 'b' }, 'B'), 'left', false)
  assert.equal(strip(model, 'a'), strip(model, 'b'))
  assert.equal(strip(model, 'a').getSelectedNode()?.getId(), paneTabNodeId('a'), 'one docked behind stays behind')
})

test('a tool docked in the centre is one more tab of the chats’ strip', () => {
  const model = layout()
  dockTab(model, paneTabJson({ id: 't' }, 'Tool'), 'center', true)
  assert.equal(strip(model, 't').getId(), 'chats')
})

test('the chats’ strip is the centre, and a strip made for a place says so', () => {
  const model = layout([
    CHATS,
    {
      type: 'tabset',
      id: 'tools',
      config: { dock: 'right' },
      children: [{ type: 'tab', id: 'pane-t', component: 'pane-tab', config: { paneTabId: 't' } }],
    },
    {
      type: 'tabset',
      id: 'loose',
      children: [{ type: 'tab', id: 'pane-u', component: 'pane-tab', config: { paneTabId: 'u' } }],
    },
  ])
  assert.equal(dockOfTabset(model, model.getNodeById('chats') as TabSetNode), 'center')
  assert.equal(dockOfTabset(model, model.getNodeById('tools') as TabSetNode), 'right')
  assert.equal(
    dockOfTabset(model, model.getNodeById('loose') as TabSetNode),
    'beside',
    'a strip that has not been laid out yet stands beside the chats',
  )
})

// ── Layouts saved while the agent's summary was a tab ──────────────────────

function contentsOf(json: IJsonModel): Record<string, string[]> {
  const strips: Record<string, string[]> = {}
  Model.fromJson(json).visitNodes((node) => {
    if (node instanceof TabSetNode) strips[node.getId()] = node.getChildren().map((child) => child.getId())
  })
  return strips
}

const KEPT = {
  left: [paneTabNodeId('files')],
  chats: ['chat', 'file'],
  bottom: [paneTabNodeId('shell')],
}

test("a saved layout opens without the agent's tab, and its strip goes with it", () => {
  const opened = layoutWithoutRetiredTabs(savedLayoutWithAgentTab())
  assert.ok(opened)
  assert.deepEqual(contentsOf(opened), KEPT, 'no empty strip is left, and every other tab is where it was')
  assert.equal(layoutWithoutRetiredTabs(opened), null, 'the layout is changed once')
  const model = Model.fromJson(opened)
  const chats = model.getNodeById('chats') as TabSetNode
  assert.ok(Math.abs(share(chats) - 50 / 70) < 0.01, 'the strips beside it take its room by their weights')
})

test("a strip that the agent's tab shared keeps its other tools, with one of them in front", () => {
  const opened = layoutWithoutRetiredTabs(
    savedLayoutWithAgentTab([
      { id: 'web', name: 'Browser' },
      { id: 'plan', name: 'Plan' },
    ]),
  )
  assert.ok(opened)
  assert.deepEqual(contentsOf(opened), { ...KEPT, right: [paneTabNodeId('web'), paneTabNodeId('plan')] })
  const right = Model.fromJson(opened).getNodeById('right') as TabSetNode
  assert.ok(right.getSelectedNode(), 'a tool is in front of the strip')
})

test("a layout saved with the agent's strip maximised opens with every strip in view", () => {
  const saved = savedLayoutWithAgentTab()
  const maximised = Model.fromJson(saved)
  maximised.doAction(Actions.maximizeToggle('right'))
  const opened = layoutWithoutRetiredTabs(maximised.toJson())
  assert.ok(opened)
  assert.equal(Model.fromJson(opened).getMaximizedTabset(), undefined)
  assert.deepEqual(contentsOf(opened), KEPT)
})

test("a layout with no agent's tab is left as it is", () => {
  assert.equal(layoutWithoutRetiredTabs(layout().toJson()), null)
})
