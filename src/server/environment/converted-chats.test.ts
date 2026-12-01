import assert from 'node:assert/strict'
import { test } from 'vitest'

import { openTestDatabase } from '../../../tests/studio-database'
import { createConvertedChatsStore } from './converted-chats'
import { studioMigrationStores } from './environment-migration-stores'

// Where the records format 10 let go of stood for: the hand-over reads the
// records still to deliver from here, and lets each go once it is planned.

async function seeded() {
  const database = openTestDatabase()
  const rows: Array<[string, string, string, string | null, number, string | null]> = [
    ['ssh-1', 'ssh:build-box', 'ssh-1', 'env-box:ssh-1', 0, JSON.stringify({ id: 'ssh-1', agents: {} })],
    ['ssh-2', 'ssh:build-box', 'ssh-2', 'env-box:ssh-2', 0, null],
    ['wsl-term', 'wsl:Ubuntu', 'wsl-term', 'env-own:wsl-term', 1, null],
    ['wsl-mixed', 'wsl:Ubuntu', 'wsl-mixed', null, 0, null],
    ['attached', 'tailnet:pair-1', 'remote-1', null, 0, null],
  ]
  for (const row of rows)
    await database.run(
      'INSERT INTO converted_chats (old_id, route, chat_id, address, here, body) VALUES (?, ?, ?, ?, ?, ?)',
      row,
    )
  return database
}

test('the records still to hand over are read from where format 10 left them, and let go of once planned', async () => {
  const database = await seeded()
  const chats = createConvertedChatsStore(database)
  assert.deepEqual(chats.waitingBodies(), [
    { oldId: 'ssh-1', route: 'ssh:build-box', body: { id: 'ssh-1', agents: {} } },
  ])
  await chats.letGo('ssh-1')
  assert.deepEqual(chats.waitingBodies(), [])
  // Kept so: a later start reads no body either, and still knows where the chat went.
  const again = createConvertedChatsStore(database)
  assert.deepEqual(again.waitingBodies(), [])
  assert.equal(again.list().find((chat) => chat.oldId === 'ssh-1')?.address, 'env-box:ssh-1')
})

test("the hand-over hands a former SSH chat's pull request row and held message to its machine", async () => {
  const database = await seeded()
  const stores = studioMigrationStores({
    convertedChats: createConvertedChatsStore(database),
    scheduledAgents: { loaded: async () => undefined, list: () => [], remove: async () => undefined } as never,
    scheduledMessages: {
      state: () => ({
        messages: [
          { id: 'm-1', workspaceId: 'ssh-2', agentId: 'a1', text: 'later', sendAt: 5, createdAt: 1 },
          { id: 'm-2', workspaceId: 'wsl-term', agentId: 'a1', text: 'here', sendAt: 5, createdAt: 1 },
        ],
      }),
      carriedOf: () => null,
      loaded: async () => undefined,
    } as never,
    usageLimitResumes: { state: () => ({ notices: [] }) } as never,
    pullRequests: {
      whenLoaded: async () => undefined,
      handingOver: (ids: Set<string>) =>
        [
          { url: 'https://example.com/pr/1', workspaceId: 'ssh-2' },
          { url: 'https://example.com/pr/2', workspaceId: 'wsl-term' },
        ].filter((row) => ids.has(row.workspaceId)),
    } as never,
  })
  const found = await stores.collect()
  assert.deepEqual(
    found.map((record) => `${record.kind} ${record.id} ${record.route}`).sort(),
    [
      'pull-request https://example.com/pr/1 ssh:build-box',
      'scheduled-message m-1 ssh:build-box',
      'workspace ssh-1 ssh:build-box',
    ],
    "a WSL terminal chat that is this computer's keeps its own",
  )
})
