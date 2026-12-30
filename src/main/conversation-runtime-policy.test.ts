import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import { ConversationApprovalRuleStore } from './conversation-approval-rules'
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

test('under a cap of Manual no saved rule answers and none can be saved, and the rules work again once it is lifted', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'runtime-policy-rules-'))
  const mock = createMockConversationProvider()
  const database = testChatDatabase()
  const rules = new ConversationApprovalRuleStore(database)
  const events: ConversationEvent[] = []
  const runtime = new ConversationRuntime({
    database,
    approvalRules: rules,
    adapters: [
      {
        ...mock,
        // Each turn asks to run the same command.
        sendTurn: async (input) =>
          ((await mock.sendTurn(input)) as ConversationEvent[]).map((event) =>
            event.type === 'approval_requested'
              ? { ...event, payload: { ...event.payload, action: 'Bash', input: { command: 'npm publish' } } }
              : event,
          ),
      },
    ],
    getProviderById: () => undefined,
  })
  runtime.onEvent((event) => events.push(event))
  const asks = async (agentId: string) => {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId,
      providerId: 'mock-provider',
      modelId: 'mock-model',
      permissionPreset: 'manual',
    })
    assert.ok(started.ok, started.ok ? '' : started.message)
    const { sessionId } = started.session
    void runtime.sendTurn({ sessionId, message: 'Publish it' })
    const asked = () => events.find((event) => event.sessionId === sessionId && event.type === 'approval_requested')
    for (let waited = 0; !asked() && waited < 2000; waited += 10) await new Promise((done) => setTimeout(done, 10))
    const payload = asked()?.payload
    assert.ok(payload)
    return { sessionId, payload, requestId: String(payload.requestId) }
  }

  const first = await asks('first')
  assert.equal(first.payload.rememberable, true)
  const always = { approved: true, decision: 'always' as const }
  assert.ok((await runtime.respondToRequest({ ...first, ...always })).ok)
  assert.equal((await asks('second')).payload.autoApproved, true)

  capAt('manual')
  const held = await asks('third')
  assert.equal(held.payload.autoApproved, undefined)
  assert.equal(held.payload.rememberable, false)
  for (const decision of ['always', 'conversation'] as const) {
    const refused = await runtime.respondToRequest({ ...held, approved: true, decision })
    assert.match(refused.ok ? '' : refused.message, /Acme manages BuildDog.*You can allow this once/u)
  }
  // A tool request that a program calls a question is still a tool request.
  assert.equal((await runtime.respondToRequest({ ...held, approved: true, requestKind: 'question' })).ok, false)
  assert.ok((await runtime.respondToRequest({ ...held, approved: true, decision: 'once' })).ok)
  assert.equal((await rules.list()).length, 1, 'the rule is kept')

  setMachinePolicyForTests({ state: 'unmanaged' })
  assert.equal((await asks('fourth')).payload.autoApproved, true)
  await runtime.shutdown()
  await rm(workspaceRoot, { recursive: true, force: true })
})
