import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

test("a chat's history that could not be read when its record was planned is read and planned the next time", async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createEnvironmentMigration } = await import('./environment-migration')
  const { machineSpellingOf } = await import('../../shared/machine-spelling')
  const database = openTestDatabase()
  const body = {
    id: 'wsl-1',
    name: 'repo',
    folderPath: 'C:\\code\\repo',
    hostId: 'wsl:Ubuntu',
    agents: { a1: { conversation: { providerId: 'mock-provider' } } },
  }
  await database.run(
    'INSERT INTO converted_chats (old_id, route, chat_id, address, here, body) VALUES (?, ?, ?, ?, ?, ?)',
    ['wsl-1', 'wsl:Ubuntu', 'wsl-1', null, 0, JSON.stringify(body)],
  )
  const sources = mkdtempSync(join(tmpdir(), 'converted-history-'))
  const transcript = join(sources, 'a1.jsonl')
  const chats = createConvertedChatsStore(database)
  const stores = studioMigrationStores({
    convertedChats: chats,
    scheduledAgents: { loaded: async () => undefined, list: () => [], remove: async () => undefined } as never,
    scheduledMessages: {
      state: () => ({ messages: [] }),
      carriedOf: () => null,
      loaded: async () => undefined,
    } as never,
    usageLimitResumes: { state: () => ({ notices: [] }) } as never,
    pullRequests: { whenLoaded: async () => undefined, handingOver: () => [] } as never,
    // The transcript is not there to read the first time (a transient failure).
    chatSources: async () => [{ place: 'store', path: 'a1.jsonl', source: transcript }],
  })
  const dataDir = mkdtempSync(join(tmpdir(), 'converted-handover-'))
  const migration = createEnvironmentMigration({
    dataDir,
    stores,
    clients: {
      clientFor: async () => ({ ok: false, code: 'unavailable', message: 'away' }),
      onConnected: () => () => undefined,
    },
    spellingOf: () => machineSpellingOf('wsl:Ubuntu'),
  })
  const planned = () =>
    (
      JSON.parse(readFileSync(join(dataDir, 'environment-migration.json'), 'utf8')) as {
        environments: Record<string, { records: Array<{ kind: string; id: string }> }>
      }
    ).environments['wsl:Ubuntu']!.records.map((record) => `${record.kind} ${record.id}`)

  await migration.plan()
  assert.deepEqual(planned(), ['workspace wsl-1'])
  assert.equal(chats.waitingBodies().length, 1, 'the record is kept until its history is planned too')

  writeFileSync(transcript, '{"line":1}\n')
  await migration.plan()
  assert.deepEqual(planned(), ['workspace wsl-1', 'chat wsl-1:a1'])
  assert.deepEqual(chats.waitingBodies(), [], 'and let go of once it is')
})

test('a start reaches the machines a hand-over waits for, and those a converted record is still to go to, and no other', async () => {
  const { routesToHandOverAtStart } = await import('./converted-chats')
  const chats = createConvertedChatsStore(await seeded())
  // ssh:build-box still has a record to deliver; the WSL distribution and the paired desktop do not.
  assert.deepEqual(routesToHandOverAtStart([], chats), ['ssh:build-box'])
  assert.deepEqual(routesToHandOverAtStart(['ssh:mac-mini', 'ssh:build-box'], chats), ['ssh:mac-mini', 'ssh:build-box'])
  await chats.letGo('ssh-1')
  assert.deepEqual(routesToHandOverAtStart([], chats), [])
})
