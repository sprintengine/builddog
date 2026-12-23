import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { ConversationLaunchRequest } from '../../../main/conversation-launch-service'
import { createResidentChats, type ResidentChatsDeps } from './resident-chats'

type Record_ = { id: string; settledAt?: number; agents: Record<string, { resident?: string; cli?: string }> }

function harness(overrides: Partial<ResidentChatsDeps> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'residents-'))
  const records: Record_[] = [{ id: 'w-other', agents: { a: {} } }]
  const launches: ConversationLaunchRequest[] = []
  const compacted: string[] = []
  const switched: string[] = []
  const make = () =>
    createResidentChats({
      home,
      browser: true,
      records: () => records,
      launch: async (request) => {
        await Promise.resolve()
        launches.push(request)
        const id = `w-${launches.length}`
        records.push({ id, agents: { r: { resident: request.resident!, cli: request.cli }, sub: {} } })
        return { ok: true, workspaceId: id, agentId: 'r' } as never
      },
      permissionPreset: () => 'auto',
      installedClis: async () => ({ 'claude-code': true }),
      setModel: async (chat, modelId) => switched.push(`${chat.workspaceId} ${modelId}`) > 0,
      setAutoCompact: (id) => compacted.push(id),
      unsettle: (id) => delete records.find((record) => record.id === id)!.settledAt,
      deleteChat: async (id) => {
        records.splice(
          records.findIndex((record) => record.id === id),
          1,
        )
        return { ok: true }
      },
      ...overrides,
    })
  return { home, records, launches, compacted, switched, make, chats: make() }
}

test('a chat is made once, in its own folder, at the preset that the policy allows', async () => {
  const { home, launches, compacted, chats } = harness()
  const [first, second] = await Promise.all([
    chats.chat({ id: 'biscuit', name: 'Biscuit', job: 'Look after the invoices.' }),
    chats.chat({ id: 'biscuit', name: 'Biscuit' }),
  ])
  assert.deepEqual(first, { ok: true, result: { workspaceId: 'w-1', agentId: 'r', created: true } })
  assert.deepEqual(second, { ok: true, result: { workspaceId: 'w-1', agentId: 'r', created: false } })
  assert.equal(launches.length, 1)
  assert.deepEqual(launches[0]?.newChatIn, { folderPath: join(home, 'agents', 'biscuit') })
  assert.equal(launches[0]?.permissionPreset, 'auto')
  assert.equal(launches[0]?.resident, 'biscuit')
  assert.deepEqual(compacted, ['w-1'])
})

test('its chat takes each model chosen in Settings once, and never moves to another CLI', async () => {
  const { launches, switched, chats } = harness()
  const open = (cli: string, model: string) => chats.chat({ id: 'biscuit', name: 'Biscuit', model: { cli, model } })
  await open('claude-code', 'one')
  await open('claude-code', 'one')
  assert.deepEqual(switched, [])
  await open('claude-code', 'two')
  // One that was picked in the chat since then is not taken back.
  await open('claude-code', 'two')
  assert.deepEqual(switched, ['w-1 two'])
  await open('codex', 'three')
  assert.deepEqual(switched, ['w-1 two'])
  assert.equal(launches.length, 1)
})

test('its instructions carry its name, job and notes after a restart, and only to its own agent', async () => {
  const { home, chats, make } = harness()
  await chats.chat({ id: 'biscuit', name: 'Biscuit', job: 'Look after the invoices.' })
  // Opened again with no job, as the desktop does later: the job stays.
  await chats.chat({ id: 'biscuit', name: 'Rusk' })
  writeFileSync(join(home, 'agents', 'biscuit', 'notes.md'), 'The person pays on Fridays.')
  const restarted = make()
  const instruction = await restarted.instructionFor({ workspaceId: 'w-1', agentId: 'r' })
  assert.match(instruction!, /You are Rusk/u)
  assert.match(instruction!, /Look after the invoices\./u)
  assert.match(instruction!, /The person pays on Fridays\./u)
  assert.equal(await restarted.instructionFor({ workspaceId: 'w-1', agentId: 'sub' }), null)
  assert.equal(await restarted.instructionFor({ workspaceId: 'w-other', agentId: 'a' }), null)
  assert.equal(restarted.residentOf({ workspaceId: 'w-1' }), 'biscuit')
  assert.equal(restarted.residentOf({ workspaceId: 'w-other' }), null)
})

test('forgetting one deletes its chat and folder, and leaves the folder when the chat stays', async () => {
  const kept = harness({ deleteChat: async () => ({ ok: false, message: 'Its history is in use.' }) })
  await kept.chats.chat({ id: 'biscuit', name: 'Biscuit' })
  assert.equal((await kept.chats.forget('biscuit')).ok, false)
  assert.ok(existsSync(join(kept.home, 'agents', 'biscuit')))

  const { home, records, chats } = harness()
  await chats.chat({ id: 'biscuit', name: 'Biscuit' })
  await chats.chat({ id: 'rusk', name: 'Rusk' })
  assert.deepEqual(await chats.forget('biscuit'), { ok: true, result: {} })
  assert.equal(existsSync(join(home, 'agents', 'biscuit')), false)
  assert.ok(existsSync(join(home, 'agents', 'rusk')))
  assert.deepEqual(
    records.map((record) => record.id),
    ['w-other', 'w-2'],
  )
  assert.equal((await chats.forget('../agents')).ok, false)
  assert.ok(existsSync(join(home, 'agents', 'rusk')))
})
