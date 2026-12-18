// Your tests: `npm test` runs test/*.test.ts with `node --test`, loading the
// source as Studio loads it (see AGENTS.md). `openSurface` opens the panel in
// a headless viewer that runs BuildDog's own surface reader, as a client of
// BuildDog does, and acts on it as the person would: `type`, `press`. Open
// two to see two viewers side by side.

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFakeMainHost, openSurface, type OpenedSurface } from '@builddog/extension-sdk/testing'

import { activate, type NotesModel } from '../extension/src/main'
import { manifest } from './manifest'

function started() {
  const fake = createFakeMainHost({
    manifest,
    workspaces: [
      { id: 'ws-app', name: 'App', folderPath: '/Users/dev/projects/app', mode: 'standard' },
      { id: 'ws-docs', name: 'Docs', folderPath: '/Users/dev/projects/docs', mode: 'standard' },
    ],
  })
  activate(fake.host)
  return fake
}

/** The notes that a viewer shows, newest first. */
function notesIn(view: OpenedSurface): string[] {
  return ((view.read('/notes') ?? []) as NotesModel['notes']).map((note) => note.text)
}

async function write(view: OpenedSurface, text: string): Promise<void> {
  await view.type({ label: 'New note' }, text)
  await view.press({ role: 'button', text: 'Add' })
}

test('a note written in one viewer shows in every viewer, newest first, and is kept', async () => {
  const fake = started()
  const one = await openSurface(fake, { panelId: 'notes' })
  const two = await openSurface(fake, { panelId: 'notes' })
  assert.ok(one.find({ type: 'EmptyState', label: 'No notes yet' }))

  await write(one, 'The tests need a database running.')
  await write(one, 'Ask about the release date.')
  await two.settled()
  for (const view of [one, two]) {
    assert.deepEqual(notesIn(view), ['Ask about the release date.', 'The tests need a database running.'])
    assert.ok(view.find({ type: 'Text', text: 'Ask about the release date.' }))
    assert.equal(view.find({ type: 'EmptyState' }), null)
    assert.deepEqual(view.errors, [])
  }
  assert.equal(one.valueOf({ label: 'New note' }), '', 'the box is empty for the next note')
  assert.equal(two.read('/view/draft'), undefined, 'the other viewer wrote nothing')

  const stored = fake.services.storage.peek('notes.ws-app') as NotesModel
  assert.equal(stored.count, 2)
  assert.deepEqual(fake.undeclared, [], 'everything it used is declared in extension/extension.json')
  await one.close()
  await two.close()
})

test('an empty note is refused, and a note is deleted', async () => {
  const fake = started()
  const view = await openSurface(fake, { panelId: 'notes' })
  await view.press({ role: 'button', text: 'Add' })
  assert.deepEqual(
    view.refusals.map((each) => each.sentence),
    ['A note needs some words.'],
  )

  await write(view, 'Call the plumber')
  await view.press({ role: 'button', label: 'Delete Call the plumber' })
  assert.deepEqual(notesIn(view), [])
  assert.deepEqual((fake.services.storage.peek('notes.ws-app') as NotesModel).notes, [])
  await view.close()
})

test('each workspace has notes of its own', async () => {
  const fake = started()
  const app = await openSurface(fake, { panelId: 'notes', workspaceId: 'ws-app' })
  const docs = await openSurface(fake, { panelId: 'notes', workspaceId: 'ws-docs' })
  await write(app, 'Only for the app')
  await docs.settled()
  assert.deepEqual(notesIn(app), ['Only for the app'])
  assert.deepEqual(notesIn(docs), [])
  await app.close()
  await docs.close()
})

test('a BuildDog that cannot serve a surface panel is not asked to', () => {
  const fake = createFakeMainHost({ manifest, capabilities: [] })
  activate(fake.host)
  assert.deepEqual(fake.panels.registered(), [])
})
