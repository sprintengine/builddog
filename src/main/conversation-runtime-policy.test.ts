import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { ConversationRuntime } from './conversation-runtime'
import { createMockConversationProvider } from './providers/mock-conversation-provider'

// A chat on this machine is held to this machine's managed policy, whichever
// client asked for it: the runtime is where a window's, a paired desktop's,
// the phone's and an agent tool's start all end.
test('a chat on a CLI that the managed policy does not allow is refused before anything starts', async () => {
  const prepared: string[] = []
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [createMockConversationProvider()],
    getProviderById: () => undefined,
    prepareChatFolder: async (input) => {
      prepared.push(input.workspaceRoot)
      return { ok: true }
    },
  })
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['codex'] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const started = await runtime.startSession({
      workspaceRoot: '/Users/dev/project',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'claude-agent',
      modelId: 'default',
    })
    assert.equal(started.ok, false)
    assert.match(
      started.ok ? '' : started.message,
      /Acme manages BuildDog on this computer, and does not allow claude-code/u,
    )
    assert.deepEqual(prepared, [])
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})
