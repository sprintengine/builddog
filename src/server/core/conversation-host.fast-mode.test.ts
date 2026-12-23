import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'

import { testChatDatabase } from '../../../tests/studio-database'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { createMockConversationProvider } from '../../main/providers/mock-conversation-provider'
import { createConversationGatewayHost, type AgentChoicePatch } from './conversation-host'

// A chat's Fast switch (`conversation-fast-mode`), as a window, a paired
// machine and the phone all set it: kept on the chat's record, and taken only
// for a model that says it has a faster speed.

async function fixture(modelHasFast: boolean) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'conversation-fast-host-'))
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  const adapter = createMockConversationProvider({})
  const modelId = adapter.listModels()[0]!
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
  })
  let fast = false
  const written: AgentChoicePatch[] = []
  const host = createConversationGatewayHost(
    runtime,
    (id) => (id === key.workspaceId ? workspaceRoot : null),
    () => [{ workspaceRoot, workspaceId: key.workspaceId }],
    () => 'bypass',
    () => null,
    async () => ({
      cli: 'mock',
      cliLabel: 'Mock',
      options: [{ id: modelId, ...(modelHasFast ? { fastMode: true as const } : {}) }],
    }),
    {},
    {
      fastOf: () => fast,
      writeAgentChoice: (_key, patch) => {
        written.push(patch)
        if ('conversationFast' in patch) fast = patch.conversationFast === true
      },
    },
  )
  const started = await runtime.startSession({
    ...key,
    providerId: adapter.id,
    modelId,
    permissionPreset: 'bypass',
  })
  if (!started.ok) throw new Error(started.message)
  return {
    host,
    runtime,
    written,
    leaveOn: () => (fast = true),
    set: (id: string, on: boolean) => host.command(key, 'phone', id, { kind: 'setFastMode', on }),
  }
}

test('the switch is written to the chat, and the list says that it is on', async () => {
  const f = await fixture(true)
  expect(await f.host.list()).not.toMatchObject([{ fast: true }])
  expect(await f.set('one', true)).toEqual({ ok: true })
  expect(await f.host.list()).toMatchObject([{ fast: true }])
  expect(await f.set('two', false)).toEqual({ ok: true })
  expect(f.written).toEqual([{ conversationFast: true }, { conversationFast: undefined }])
  await f.runtime.shutdown()
})

test('a model with no faster speed is refused it, and is never listed as on it', async () => {
  const f = await fixture(false)
  expect(await f.set('one', true)).toMatchObject({ ok: false, message: 'This model has no Fast speed.' })
  expect(f.written).toEqual([])
  f.leaveOn()
  expect('fast' in (await f.host.list())[0]!).toBe(false)
  await f.runtime.shutdown()
})
