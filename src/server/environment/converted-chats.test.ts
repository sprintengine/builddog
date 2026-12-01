import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import { openTestDatabase } from '../../../tests/studio-database'
import type { EnvironmentClients } from '../../shared/environment-clients'
import { createConvertedChatRelease, createConvertedChatsStore } from './converted-chats'
import { studioMigrationStores } from './environment-migration-stores'

// Where the records format 10 let go of stood for: the hand-over reads the
// records still to deliver from here, and a distribution lets go of its own
// record of a chat that is this computer's now, record only, on its connect.

async function seeded() {
  const database = openTestDatabase()
  const rows: Array<[string, string, string, string | null, number, string | null, string | null]> = [
    ['ssh-1', 'ssh:build-box', 'ssh-1', 'env-box:ssh-1', 0, JSON.stringify({ id: 'ssh-1', agents: {} }), null],
    ['ssh-2', 'ssh:build-box', 'ssh-2', 'env-box:ssh-2', 0, null, null],
    ['wsl-term', 'wsl:Ubuntu', 'wsl-term', 'env-own:wsl-term', 1, null, JSON.stringify({ chat: true })],
    ['wsl-mixed', 'wsl:Ubuntu', 'wsl-mixed', null, 0, null, JSON.stringify({ agents: ['t1', 't2'] })],
    ['attached', 'tailnet:pair-1', 'remote-1', null, 0, null, null],
  ]
  for (const row of rows)
    await database.run(
      'INSERT INTO converted_chats (old_id, route, chat_id, address, here, body, release) VALUES (?, ?, ?, ?, ?, ?, ?)',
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

function distribution(answers: Record<string, { ok: boolean; reason?: string }> = {}) {
  const sent: Array<Record<string, unknown>> = []
  const client = {
    async request(method: string, params: { command?: Record<string, unknown> }) {
      if (method === 'workspaceSync.snapshot') return { sequence: 1, state: { primaryWorkspaceWindowId: 'primary' } }
      if (method === 'workspaceSync.dispatch') {
        sent.push(params.command!)
        const payload = params.command!.payload as { workspaceId: string }
        const answer = answers[payload.workspaceId] ?? { ok: true }
        return answer.ok ? { ok: true, event: {} } : { ok: false, reason: answer.reason, message: 'no' }
      }
      throw new Error(`not served: ${method}`)
    },
  } as unknown as StudioClient
  const clients: EnvironmentClients = {
    clientFor: async () => ({ ok: true, client, name: 'WSL: Ubuntu' }),
    onConnected: () => () => undefined,
  }
  return { sent, clients }
}

test('a distribution lets go of its record of a chat that is this computer now, record only, once; safe twice', async () => {
  const database = await seeded()
  const chats = createConvertedChatsStore(database)
  const { sent, clients } = distribution()
  const release = createConvertedChatRelease({ chats, clients, waiting: () => [] })
  await release('wsl:Ubuntu')
  const stamp = (index: number) => (sent[index]!.payload as { configEditedAt: number }).configEditedAt
  assert.deepEqual(sent, [
    {
      type: 'workspace.update_agent',
      payload: { workspaceId: 'wsl-mixed', agentId: 't1', patch: null, configEditedAt: stamp(0), recordOnly: true },
    },
    {
      type: 'workspace.update_agent',
      payload: { workspaceId: 'wsl-mixed', agentId: 't2', patch: null, configEditedAt: stamp(1), recordOnly: true },
    },
    { type: 'workspace.remove', payload: { workspaceId: 'wsl-term', recordOnly: true } },
  ])
  assert.ok(chats.list().every((chat) => chat.release === null))
  await release('wsl:Ubuntu')
  assert.equal(sent.length, 3, 'nothing is asked again')
  assert.ok(
    createConvertedChatsStore(database)
      .list()
      .every((chat) => chat.release === null),
    'kept so',
  )
})

test('a release waits for the hand-over to the same machine, and one the machine no longer has is done', async () => {
  const database = await seeded()
  const chats = createConvertedChatsStore(database)
  const { sent, clients } = distribution({ 'wsl-term': { ok: false, reason: 'unknown_workspace' } })
  let waiting = ['wsl:Ubuntu']
  const release = createConvertedChatRelease({ chats, clients, waiting: () => waiting })
  await release('wsl:Ubuntu')
  assert.deepEqual(sent, [], 'not while something of the route still waits for its hand-over')
  waiting = []
  await release('wsl:Ubuntu')
  assert.equal(chats.list().find((chat) => chat.oldId === 'wsl-term')?.release, null)
})

test('a release the machine refuses stays, and goes again on the next connect', async () => {
  const database = await seeded()
  const chats = createConvertedChatsStore(database)
  const { sent, clients } = distribution({ 'wsl-term': { ok: false, reason: 'unknown_command_type' } })
  const logs: string[] = []
  await createConvertedChatRelease({ chats, clients, waiting: () => [], log: (line) => logs.push(line) })('wsl:Ubuntu')
  assert.deepEqual(chats.list().find((chat) => chat.oldId === 'wsl-term')?.release, { chat: true })
  assert.equal(logs.length, 1)
  assert.equal(sent.length, 3)
})
