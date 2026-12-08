// Your tests: `npm test` runs test/*.test.ts with `node --test`, loading the
// source as Studio loads it (see AGENTS.md). `openSurface` opens the panel in
// a headless viewer that runs BuildDog's own surface reader, as a client of
// BuildDog does, and acts on it as the person would: `type`, `press`, `move`,
// `choose`, `confirm`, `dismiss`. Open two to see two viewers side by side.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFakeMainHost, openSurface, type OpenedSurface } from '@builddog/extension-sdk/testing'

import { activate } from '../extension/src/main'
import { manifest } from './manifest'

async function started() {
  const fake = createFakeMainHost({ manifest })
  activate(fake.host)
  return fake
}

/** The titles of the cards in a lane, in order. */
function cardsIn(view: OpenedSurface, laneId: string): string[] {
  const lane = view.tree() && findLane(view.tree()!, laneId)
  return (lane?.children ?? []).flatMap((card) =>
    typeof card === 'object' && card.type === 'BoardCard' ? [String(card.props.title)] : [],
  )
}

type Node = { type: string; props: Record<string, unknown>; children: Array<Node | string> }
function findLane(node: Node, laneId: string): Node | null {
  if (node.type === 'Lane' && node.props.id === laneId) return node
  for (const child of node.children) {
    const found = typeof child === 'object' ? findLane(child, laneId) : null
    if (found) return found
  }
  return null
}

test('a task typed and added is on the board, for every viewer', async () => {
  const fake = await started()
  const one = await openSurface(fake, { panelId: 'tasks' })
  const two = await openSurface(fake, { panelId: 'tasks' })
  await one.type({ label: 'New task' }, 'Water the plants')
  await one.press({ role: 'button', text: 'Add' })
  await two.settled()
  assert.equal(one.valueOf({ label: 'New task' }), '', 'the box is cleared for the next one')
  assert.equal(one.read('/view/draft'), undefined)
  for (const view of [one, two]) {
    assert.deepEqual(cardsIn(view, 'todo'), ['Water the plants'])
    assert.deepEqual(view.errors, [])
  }
  // The other viewer's draft was its own.
  assert.equal(two.read('/view/draft'), undefined)
  await one.close()
  await two.close()
})

test('a task is kept for the workspace, and an empty one is refused', async () => {
  const fake = await started()
  const view = await openSurface(fake, { panelId: 'tasks' })
  await view.press({ role: 'button', text: 'Add' })
  assert.deepEqual(
    view.refusals.map((each) => each.sentence),
    ['A task needs a title.'],
  )
  await view.type({ label: 'New task' }, 'Call the plumber')
  await view.press({ role: 'button', text: 'Add' })
  const stored = fake.services.storage.peek('tasks.ws-app') as { lanes: Array<{ cards: unknown[] }> }
  assert.equal(stored.lanes[0]!.cards.length, 1)
  await view.close()
})

test("a task opens in this viewer's drawer, moves to Done, and is deleted after the dialog", async () => {
  const fake = await started()
  const view = await openSurface(fake, { panelId: 'tasks' })
  await view.type({ label: 'New task' }, 'Write the guide')
  await view.press({ role: 'button', text: 'Add' })

  await view.press({ type: 'BoardCard', label: 'Write the guide' })
  assert.equal(view.find({ type: 'Drawer' })?.props.open, true)
  assert.ok(view.find({ type: 'Heading', text: 'Write the guide' }))
  await view.dismiss({ type: 'Drawer' })

  await view.move({ type: 'BoardCard', label: 'Write the guide' }, { toLaneId: 'done', index: 0 })
  assert.deepEqual(cardsIn(view, 'todo'), [])
  assert.deepEqual(cardsIn(view, 'done'), ['Write the guide'])

  await view.choose({ type: 'BoardCard', label: 'Write the guide' }, 'Delete')
  await view.confirm({ type: 'Dialog' })
  assert.equal(view.find({ type: 'BoardCard' }), null)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.close()
})

test('a BuildDog that cannot serve a surface panel is not asked to', () => {
  const fake = createFakeMainHost({ manifest, capabilities: [] })
  activate(fake.host)
  assert.deepEqual(fake.panels.registered(), [])
})
