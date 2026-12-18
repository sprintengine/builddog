// Your tests: `npm test` runs test/*.test.ts with `node --test`, loading the
// source as Studio loads it (see AGENTS.md). `openSurface` opens the door in
// a headless viewer that runs BuildDog's own surface reader, as a client of
// BuildDog does. A door is in no workspace. The viewer reads the door's list
// as the sidebar draws it with `nav()`, and presses a row with
// `selectNavRow`, as the person would.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFakeMainHost, openSurface } from '@builddog/extension-sdk/testing'

import { activate } from '../extension/src/main'
import { manifest } from './manifest'

const workspaces = [
  { id: 'ws-app', name: 'App', folderPath: '/Users/dev/projects/app', mode: 'standard' },
  { id: 'ws-scratch', name: 'Scratch', folderPath: null, mode: 'standard' },
]

function started(open = workspaces) {
  const fake = createFakeMainHost({ manifest, workspaces: open })
  activate(fake.host)
  return fake
}

test('the door lists the open workspaces in the sidebar, and shows where the picked one lives', async () => {
  const fake = started()
  const one = await openSurface(fake, { panelId: 'workspaces' })
  const two = await openSurface(fake, { panelId: 'workspaces' })
  assert.deepEqual(
    one.nav()?.items.map((row) => [row.label, row.section]),
    [
      ['App', undefined],
      ['Scratch', 'Without a folder'],
    ],
  )
  assert.ok(one.find({ text: 'Pick a workspace to see where it lives.' }))

  await one.selectNavRow('ws-app')
  assert.equal(one.nav()?.selected, 'ws-app')
  assert.ok(one.find({ type: 'Heading', text: 'App' }))
  assert.ok(one.find({ text: '/Users/dev/projects/app' }))
  assert.equal(one.find({ text: 'Pick a workspace to see where it lives.' }), null)
  await one.selectNavRow('ws-scratch')
  assert.ok(one.find({ text: 'This workspace has no folder.' }))

  // The other viewer picked nothing: each window and phone picks its own row.
  await two.settled()
  assert.equal(two.nav()?.selected, null)
  assert.equal(two.find({ type: 'Heading' }), null)
  for (const view of [one, two]) assert.deepEqual(view.errors, [])
  assert.deepEqual(fake.undeclared, [], 'everything it used is declared in extension/extension.json')
  await one.close()
  await two.close()
})

test('a workspace opened or removed while the door is open shows in its list', async () => {
  const fake = started()
  const view = await openSurface(fake, { panelId: 'workspaces' })
  await view.selectNavRow('ws-scratch')

  const docs = { id: 'ws-docs', name: 'Docs', folderPath: '/Users/dev/projects/docs', mode: 'standard' }
  fake.services.workspaces.add(docs)
  await fake.events.fire('workspace.created', {
    workspaceId: docs.id,
    name: docs.name,
    kind: 'folder',
    folderPath: docs.folderPath,
    branch: null,
  })
  await view.settled()
  assert.deepEqual(
    view.nav()?.items.map((row) => row.label),
    ['App', 'Scratch', 'Docs'],
  )

  // The picked workspace is removed: the door asks for another.
  fake.services.workspaces.remove('ws-scratch')
  await fake.events.fire('workspace.removed', {
    workspaceId: 'ws-scratch',
    name: 'Scratch',
    kind: 'folder',
    folderPath: null,
    branch: null,
  })
  await view.settled()
  assert.deepEqual(
    view.nav()?.items.map((row) => row.label),
    ['App', 'Docs'],
  )
  assert.ok(view.find({ text: 'Pick a workspace to see where it lives.' }))
  assert.deepEqual(view.errors, [])
  await view.close()
})

test('with no workspace open, the door says so', async () => {
  const fake = started([])
  const view = await openSurface(fake, { panelId: 'workspaces' })
  assert.deepEqual(view.nav()?.items, [])
  assert.ok(view.find({ type: 'EmptyState', label: 'No workspace is open' }))
  assert.equal(view.find({ text: 'Pick a workspace to see where it lives.' }), null)
  await view.close()
})

test('a BuildDog that cannot serve a surface door is not asked to', () => {
  const fake = createFakeMainHost({ manifest, capabilities: [] })
  activate(fake.host)
  assert.deepEqual(fake.panels.registered(), [])
})
