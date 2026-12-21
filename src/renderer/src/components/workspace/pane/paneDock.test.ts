import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Model, RowNode, TabNode, TabSetNode, type IJsonModel, type IJsonTabSetNode } from 'flexlayout-react'

import { dockOfTabset, dockTab, paneTabJson, paneTabNodeId } from './paneDock'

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
