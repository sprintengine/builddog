import { testChatDatabase } from '../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { ConversationRuntime } from '../../main/conversation-runtime'
import { createMockConversationProvider } from '../../main/providers/mock-conversation-provider'
import { beforeChatSessionStart } from './studio-core'

// A chat started from a window is an agent's launch as much as a terminal
// agent is: everything that listens for one hears it, so that agent sync
// reads the setups that the chat is about to read.

test("a chat's session start is heard as an agent's launch, before the setup import is waited for", async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'chat-session-start-'))
  const heard: string[] = []
  const adapter = createMockConversationProvider({})
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
    beforeSessionStart: beforeChatSessionStart({
      noteAgentLaunch: () => heard.push('launch'),
      beforeAgentStart: async ({ cli }) => void heard.push(`import ${cli}`),
    }),
  })
  try {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: adapter.id,
      modelId: adapter.listModels()[0]!,
      permissionPreset: 'bypass',
    })
    assert.ok(started.ok)
    assert.deepEqual(heard, ['launch', `import ${adapter.id}`])
  } finally {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})
