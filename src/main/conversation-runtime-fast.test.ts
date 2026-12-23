import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'

import { testChatDatabase } from '../../tests/studio-database'
import { ConversationRuntime } from './conversation-runtime'
import { createMockConversationProvider } from './providers/mock-conversation-provider'

// The faster speed of a chat's model can cost more, so a turn asks for it only
// where the chat has it on and the model it runs on says that it has one.

async function chat(on: boolean) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'conversation-fast-'))
  const adapter = createMockConversationProvider({ liveModelSwitch: true, reasoningEfforts: ['low', 'high'] })
  adapter.listModels = () => ['quick', 'plain']
  adapter.setModel = async () => ({ ok: true })
  const speeds: unknown[] = []
  const efforts: unknown[] = []
  const sendTurn = adapter.sendTurn.bind(adapter)
  adapter.sendTurn = (input) => {
    speeds.push(input.fast)
    efforts.push(input.reasoningEffort)
    return sendTurn(input)
  }
  const record = { fast: on }
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
    fastMode: () => ({ on: record.fast, clear: () => (record.fast = false) }),
    modelTraits: async (_providerId, modelId) =>
      modelId === 'quick' ? { fastMode: true, effortLevels: ['low', 'high', 'max', 'ultra'] } : {},
  })
  const started = await runtime.startSession({
    workspaceRoot,
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: adapter.id,
    modelId: 'quick',
    permissionPreset: 'bypass',
  })
  if (!started.ok) throw new Error(started.message)
  const { sessionId } = started.session
  return {
    record,
    speeds,
    efforts,
    runtime,
    // Taken once the turn before it has ended.
    send: (reasoningEffort?: string) =>
      vi.waitFor(async () => {
        const sent = await runtime.sendTurn({
          sessionId,
          message: 'Hello',
          ...(reasoningEffort ? { reasoningEffort } : {}),
        })
        if (!sent.ok) throw new Error(sent.message)
      }),
    model: (modelId: string) => runtime.setModel({ sessionId, modelId }),
  }
}

test('a turn runs at the speed that the chat shows, off being said as well as on', async () => {
  const f = await chat(true)
  await f.send()
  f.record.fast = false
  await f.send()
  expect(f.speeds).toEqual([true, false])
  await f.runtime.shutdown()
})

test('a model with no faster speed is never asked for it, and the pick does not come back with the old model', async () => {
  const f = await chat(true)
  expect((await f.model('plain')).ok).toBe(true)
  await f.send()
  expect(f.speeds).toEqual([undefined])
  expect(f.record.fast).toBe(false)
  await f.model('quick')
  await f.send()
  expect(f.speeds).toEqual([undefined, false])
  await f.runtime.shutdown()
})

test('a turn runs at the picked effort where its model lists it, and at the nearest cheaper one where not', async () => {
  const f = await chat(false)
  await f.send('ultra')
  await f.model('plain')
  await f.send('ultra')
  await f.send()
  expect(f.efforts).toEqual(['ultra', 'high', undefined])
  await f.runtime.shutdown()
})
