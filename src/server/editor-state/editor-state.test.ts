import assert from 'node:assert/strict'
import { test } from 'vitest'

import { createEditorStates } from './editor-state'

// What a chat's editor shows: `read` answers with the latest opening, and
// `shows` with every file that the editor has shown, so that a tab which a
// client still holds can be saved after the agent opens something else.

const file = (path: string) => ({ path, displayPath: path, name: path, range: null })

test('a file that the editor showed before stays saveable after the agent opens another file or a diff', () => {
  const states = createEditorStates()
  states.record('chat', { files: [file('/a.ts')], diff: null })
  states.record('chat', { files: [file('/b.ts')], diff: null })
  states.record('chat', {
    files: [],
    diff: {
      repoRoot: '/',
      step: { kind: 'uncommitted' },
      scope: null,
      changelistId: null,
      paths: null,
      totalChangedFiles: 1,
      files: ['c.ts'],
      focusPath: null,
      focusKind: null,
      focusRange: null,
      focusSide: 'modified',
    },
  })
  assert.deepEqual(states.read('chat')?.files, [], 'read answers with the latest opening only')
  assert.equal(states.shows('chat', '/a.ts'), true)
  assert.equal(states.shows('chat', '/b.ts'), true)
  assert.equal(states.shows('other chat', '/a.ts'), false, 'another chat never showed it')
})

test('each chat remembers its most recent 200 paths, and they go with the chat when it falls out of the 500', () => {
  const states = createEditorStates()
  states.record('chat', { files: [file('/first.ts')], diff: null })
  for (let i = 0; i < 199; i++) states.record('chat', { files: [file(`/${i}.ts`)], diff: null })
  // Shown again, so it is the most recent and outlasts the next path.
  states.record('chat', { files: [file('/first.ts')], diff: null })
  states.record('chat', { files: [file('/new.ts')], diff: null })
  assert.equal(states.shows('chat', '/first.ts'), true)
  assert.equal(states.shows('chat', '/0.ts'), false, 'the oldest path is dropped')
  assert.equal(states.shows('chat', '/new.ts'), true)

  for (let i = 0; i < 500; i++) states.record(`chat ${i}`, { files: [file('/x.ts')], diff: null })
  assert.equal(states.read('chat'), null)
  assert.equal(states.shows('chat', '/first.ts'), false)
  assert.equal(states.shows('chat 0', '/x.ts'), true)
})
