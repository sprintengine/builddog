import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { ConversationRuntime } from './conversation-runtime'
import { createMockConversationProvider } from './providers/mock-conversation-provider'
import type { ConversationEvent } from '../shared/conversation-runtime'
import type { PolicyPermissionCap } from '../shared/policy/policy-schema'

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

function capAt(maxPermissionMode: PolicyPermissionCap) {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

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
      /Acme manages BuildDog on this computer and doesn’t allow claude-code/u,
    )
    assert.deepEqual(prepared, [])
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('under a cap below Bypass a chat starts and restarts without the tools it was to use unasked, and says so once', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'runtime-policy-'))
  const mock = createMockConversationProvider()
  const given: Array<string[] | undefined> = []
  const events: ConversationEvent[] = []
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [
      {
        ...mock,
        startSession: (input) => {
          given.push(input.allowedTools)
          return mock.startSession(input)
        },
      },
    ],
    getProviderById: () => undefined,
  })
  runtime.onEvent((event) => events.push(event))
  const start = async () => {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'mock-provider',
      modelId: 'mock-model',
      permissionPreset: 'manual',
      allowedTools: ['Bash'],
    })
    assert.ok(started.ok, started.ok ? '' : started.message)
    await runtime.stopSession({ sessionId: started.session.sessionId })
  }
  const notes = () => events.flatMap((event) => (event.payload?.notice ? [String(event.payload.notice)] : []))

  await start()
  assert.deepEqual(given, [['Bash']])
  assert.deepEqual(notes(), [])

  capAt('auto')
  await start()
  await start()
  assert.deepEqual(given.slice(1), [undefined, undefined])
  assert.equal(notes().length, 1)
  assert.match(notes()[0]!, /Acme manages BuildDog on this computer/u)
  await runtime.shutdown()
  await rm(workspaceRoot, { recursive: true, force: true })
})
