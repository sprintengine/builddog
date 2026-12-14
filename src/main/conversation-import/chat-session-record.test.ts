import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { createChatSessionRecord } from './chat-session-record'

const roots = new Set<string>()
afterEach(async () => {
  await Promise.all(Array.from(roots, (root) => rm(root, { recursive: true, force: true })))
  roots.clear()
})

test('a session that a chat ran stays on record after the chat is gone, across a restart', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'builddog-chat-sessions-'))
  roots.add(dataDir)
  const record = createChatSessionRecord(() => dataDir)
  record.note('ses_one')
  record.note('ses_two')
  record.note('ses_one')
  assert.deepEqual([...(await record.ids())], ['ses_one', 'ses_two'])
  const again = createChatSessionRecord(() => dataDir)
  assert.deepEqual([...(await again.ids())], ['ses_one', 'ses_two'])
})
