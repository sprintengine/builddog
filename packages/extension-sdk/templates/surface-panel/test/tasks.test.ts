// Your tests: `npm test` runs test/*.test.ts with `node --test`, loading the
// source as Studio loads it (see AGENTS.md). `openSurface` opens the panel in
// a headless viewer that runs BuildDog's own surface reader, as a client of
// BuildDog does, and acts on it as the person would: `type`, `press`,
// `choose`, `confirm`, `dismiss`. Open two to see two viewers side by side.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFakeMainHost, openSurface } from '@builddog/extension-sdk/testing'

import { activate } from '../extension/src/main'
import { manifest } from './manifest'

async function started() {
  const fake = createFakeMainHost({ manifest })
  activate(fake.host)
  return fake
}

test('a task typed and added is on the list, for every viewer', async () => {
  const fake = await started()
  const one = await openSurface(fake, { panelId: 'tasks' })
  const two = await openSurface(fake, { panelId: 'tasks' })
  await one.type({ label: 'New task' }, 'Water the plants')
  await one.press({ role: 'button', text: 'Add' })
  await two.settled()
  assert.equal(one.valueOf({ label: 'New task' }), '', 'the box is cleared for the next one')
  for (const view of [one, two]) {
    assert.equal(view.find({ type: 'ListItem', label: 'Water the plants' })?.props.description, 'To do')
    assert.deepEqual(view.errors, [])
  }
  // The other viewer's draft was its own.
  assert.equal(two.read('/view/draft'), '')
  await one.close()
  await two.close()
})

test('a task is kept for the workspace', async () => {
  const fake = await started()
  const view = await openSurface(fake, { panelId: 'tasks' })
  await view.type({ label: 'New task' }, 'Call the plumber')
  await view.press({ role: 'button', text: 'Add' })
  const stored = fake.services.storage.peek('tasks.ws-app') as { tasks: unknown[] }
  assert.equal(stored.tasks.length, 1)
  await view.close()
})

test("a task opens in this viewer's drawer; its menu marks it done, or deletes it after the dialog", async () => {
  const fake = await started()
  const view = await openSurface(fake, { panelId: 'tasks' })
  await view.type({ label: 'New task' }, 'Write the guide')
  await view.press({ role: 'button', text: 'Add' })

  await view.press({ type: 'ListItem', label: 'Write the guide' })
  assert.equal(view.find({ type: 'Drawer' })?.props.open, true)
  await view.dismiss({ type: 'Drawer' })

  await view.choose({ type: 'ListItem', label: 'Write the guide' }, 'Done or not')
  assert.equal(view.find({ type: 'ListItem', label: 'Write the guide' })?.props.description, 'Done')

  await view.choose({ type: 'ListItem', label: 'Write the guide' }, 'Delete')
  await view.confirm({ type: 'Dialog' })
  assert.equal(view.find({ type: 'ListItem' }), null)
  assert.ok(view.find({ type: 'EmptyState' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  await view.close()
})
