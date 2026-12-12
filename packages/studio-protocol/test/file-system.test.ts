import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_FILE_SYSTEM_METHODS } from '../src/file-system'
import { STUDIO_CAPABILITIES, STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY } from '../src/handshake'
import { STUDIO_METHODS, parseStudioMethodParams } from '../src/methods'

test('listing a folder’s folders is held as starting a chat there is, behind its own capability', () => {
  const spec = STUDIO_FILE_SYSTEM_METHODS['files.listFolders']
  assert.equal(STUDIO_METHODS['files.listFolders'], spec)
  // A client that reads files but starts no chat lists no folders for one.
  assert.equal(spec.scope, 'conversation:create')
  assert.equal(spec.mutation, false)
  assert.equal(spec.owner, undefined)
  assert.equal(spec.capability, STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY)
  // Listed in the order they were added: `chat-containers` came next.
  assert.equal(
    STUDIO_CAPABILITIES.indexOf('chat-containers'),
    STUDIO_CAPABILITIES.indexOf('new-chat-folder-browse') + 1,
  )
  // The rest of the family stays behind `file-system`, so a Studio before the listing still serves it.
  for (const [method, other] of Object.entries(STUDIO_FILE_SYSTEM_METHODS))
    if (method !== 'files.listFolders' && method !== 'projects.icon')
      assert.equal(other.capability, 'file-system', method)
})

test('a project’s icon is held as the list of its chats is, behind its own capability', () => {
  const spec = STUDIO_FILE_SYSTEM_METHODS['projects.icon']
  assert.equal(spec.scope, 'workspaces:read')
  assert.equal(spec.mutation, false)
  assert.equal(spec.capability, 'project-icons')
  assert.equal(parseStudioMethodParams('projects.icon', { folder: '' }).ok, false)
})

test('a folder is named by a path, `~` included', () => {
  for (const path of ['~', '~/code', '/home/dev', 'C:\\Users\\dev'])
    assert.deepEqual(parseStudioMethodParams('files.listFolders', { path }), { ok: true, params: { path } })
  for (const params of [{}, { path: '' }, { path: 7 }, { path: 'a\0b' }])
    assert.equal(parseStudioMethodParams('files.listFolders', params).ok, false)
})
