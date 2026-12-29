import { testChatDatabase } from '../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { defaultAgent } from '../../shared/agent-state'
import type { ConversationSubagent } from '../../../packages/conversation-protocol/src/public'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { createMockConversationProvider } from '../../main/providers/mock-conversation-provider'
import { createConversationGatewayHost, type ConversationListWorkspace } from './conversation-host'

// A device following a chat here reads that chat's sub-agents as this machine's
// own panel does (`conversation-subagents`), and the list a device's
// sidebar reads goes on leaving them out.

const SIGNED_OUT = { kind: 'auth_expired' as const, retryable: false }
const PARENT = { workspaceId: 'workspace', agentId: 'parent' }

async function fixture(
  elsewhere?: NonNullable<Parameters<typeof createConversationGatewayHost>[7]>['subagentsElsewhere'],
) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'conversation-subagents-'))
  const adapter = createMockConversationProvider()
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
  })
  const conversation = { providerId: adapter.id, modelId: 'mock-model' }
  const record: ConversationListWorkspace = {
    name: 'Project',
    createdAt: 1,
    agents: {
      parent: { name: 'Router work', conversation },
      'child-late': {
        name: 'Cursor · grok-4.7',
        conversation,
        subagentOf: { agentId: 'parent', startedAt: 3_000, task: 'Review the sidebar' },
      },
      'child-done': {
        name: 'Reviewer',
        conversation,
        subagentOf: { agentId: 'parent', startedAt: 2_000, task: 'Review the calendar' },
        subagentReadOnly: true,
        subagentEnd: { at: 2_500, status: 'failed', error: '401 Unauthorized', failure: SIGNED_OUT },
      },
      'not-this-chats': {
        name: 'Another chat’s',
        conversation,
        subagentOf: { agentId: 'second', startedAt: 1_000, task: 'Something else' },
      },
    },
  }
  const listeners = new Set<() => void>()
  const host = createConversationGatewayHost(
    runtime,
    () => workspaceRoot,
    () => [{ workspaceRoot, workspaceId: PARENT.workspaceId }],
    undefined,
    undefined,
    undefined,
    undefined,
    {
      workspaceOf: () => record,
      ...(elsewhere ? { subagentsElsewhere: elsewhere } : {}),
      subagentChanges: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      subagentPullRequests: (chat) =>
        chat.agentId === 'child-late'
          ? [{ number: 12, state: 'open', url: 'https://example.com/pull/12', title: 'Fix the sidebar' }]
          : [],
    },
  )
  const start = (agentId: string) =>
    runtime.startSession({
      workspaceRoot,
      workspaceId: PARENT.workspaceId,
      agentId,
      providerId: adapter.id,
      modelId: 'mock-model',
      permissionPreset: 'manual',
    })
  return {
    host,
    runtime,
    record,
    start,
    moved: () => {
      for (const listener of [...listeners]) listener()
    },
    watching: () => listeners.size,
    async close() {
      await runtime.shutdown()
      await rm(workspaceRoot, { recursive: true, force: true })
    },
  }
}

test('a chat’s own sub-agents are said, oldest first, and no other chat’s', async () => {
  const f = await fixture()
  try {
    const told: ConversationSubagent[][] = []
    const stop = f.host.watchSubagents!(PARENT, (subagents) => told.push(subagents))
    assert.equal(told.length, 1, 'told now')
    assert.deepEqual(
      told[0].map((subagent) => [subagent.agentId, subagent.title, subagent.status, subagent.task]),
      [
        ['child-done', 'Reviewer', 'failed', 'Review the calendar'],
        ['child-late', 'Cursor · grok-4.7', 'stopped', 'Review the sidebar'],
      ],
    )
    const done = told[0][0]
    assert.equal(done.readOnly, true)
    assert.equal(done.endedAt, 2_500)
    assert.equal(done.error, '401 Unauthorized')
    assert.deepEqual(done.failure, SIGNED_OUT, 'what kind it was, for the sign-in that a device offers')
    assert.equal(done.providerId, 'mock-provider')
    assert.equal(done.modelId, 'mock-model')
    assert.equal(done.capabilities?.approvals, true, 'what it can do, as a listed chat says it')
    assert.equal(done.sessionId, undefined, 'it has no session to name')
    stop()
    assert.equal(f.watching(), 0)
  } finally {
    await f.close()
  }
})

test('a row names the branch cut for it and the pull requests its agent opened', async () => {
  const f = await fixture()
  try {
    const agents = f.record.agents!
    f.record.agents = {
      ...agents,
      'child-late': {
        ...agents['child-late']!,
        execution: { mode: 'current_workspace', worktreeId: null, cwd: '/Users/dev/wt', branch: 'thread/sidebar' },
      },
    }
    const told: ConversationSubagent[][] = []
    f.host.watchSubagents!(PARENT, (subagents) => told.push(subagents))
    const [done, late] = told[0]
    assert.equal(late.branch, 'thread/sidebar')
    assert.equal(late.pullRequests?.[0]?.number, 12)
    assert.equal(done.branch, undefined)
    assert.equal(done.pullRequests, undefined)
  } finally {
    await f.close()
  }
})

test('a message to one that waits for its turn is refused, so that it does not start without its task', async () => {
  const f = await fixture()
  try {
    const agents = f.record.agents!
    const start = { cli: 'codex', prompt: 'Review the sidebar', startedBy: { kind: 'nobody' as const } }
    f.record.agents = { ...agents, 'child-late': { ...agents['child-late']!, subagentQueued: { at: 1, start } } }
    const key = f.host.resolveKey(PARENT.workspaceId, 'child-late')!
    const sent = await f.host.command(key, 'phone', 'c1', { kind: 'send', message: 'Hurry' })
    assert.equal(sent.ok, false)
    assert.match(sent.message ?? '', /starts by itself/u)
    const listed = f.runtime.listSessions()
    assert.deepEqual(listed.ok && listed.sessions, [])
  } finally {
    await f.close()
  }
})

test('a row moves with its session and its record, and nothing is said when it reads the same', async () => {
  const f = await fixture()
  try {
    const told: ConversationSubagent[][] = []
    f.host.watchSubagents!(PARENT, (subagents) => told.push(subagents))
    const started = await f.start('child-late')
    assert.ok(started.ok)
    f.moved()
    assert.equal(told.length, 2)
    const late = told.at(-1)?.find((subagent) => subagent.agentId === 'child-late')
    assert.equal(late?.status, 'starting')
    assert.equal(late?.sessionId, started.session.sessionId)
    assert.equal(late?.permissionPreset, 'manual')
    f.moved()
    assert.equal(told.length, 2, 'the same list is not said again')
    const agents = f.record.agents!
    f.record.agents = {
      ...agents,
      'child-late': { ...agents['child-late']!, subagentEnd: { at: 4_000, status: 'stopped' } },
    }
    f.moved()
    assert.equal(told.length, 3)
    assert.deepEqual(
      told
        .at(-1)
        ?.filter((subagent) => subagent.agentId === 'child-late')
        .map((subagent) => [subagent.status, subagent.endedAt]),
      [['stopped', 4_000]],
    )
  } finally {
    await f.close()
  }
})

test('the list goes on leaving a sub-agent out, while its parent is listed and it can be followed', async () => {
  const f = await fixture()
  try {
    assert.ok((await f.start('parent')).ok)
    assert.ok((await f.start('child-late')).ok)
    assert.deepEqual(
      (await f.host.list()).map((thread) => thread.agentId),
      ['parent'],
    )
    assert.equal(f.host.resolveKey(PARENT.workspaceId, 'child-late')?.agentId, 'child-late')
  } finally {
    await f.close()
  }
})

test('a host built without a way to hear them watches nothing', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'conversation-subagents-'))
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [createMockConversationProvider()],
    getProviderById: () => undefined,
  })
  try {
    const host = createConversationGatewayHost(
      runtime,
      () => workspaceRoot,
      () => [],
    )
    assert.equal(host.watchSubagents, undefined)
  } finally {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('a project’s thread on another machine is a row like the others, with where it is', async () => {
  const far = { environmentId: 'env-build', chatId: 'far-1', machine: 'build-box' }
  let away = false
  const f = await fixture({
    agentsOf: () => ({
      'child-far': {
        ...defaultAgent('child-far', 'Linux'),
        subagentOf: { agentId: 'parent', startedAt: 4_000, task: 'Try it on Linux' },
        execution: { mode: 'worktree', worktreeId: null, cwd: null, branch: 'agent/linux' },
      },
    }),
    session: ({ agentId }) =>
      agentId === 'child-far'
        ? ({
            sessionId: 'conv-far',
            status: 'active',
            phase: 'waiting_for_input',
            waitingFor: 'Which distribution?',
            permissionPreset: 'auto',
          } as never)
        : undefined,
    placeOf: ({ agentId }) => (agentId === 'child-far' ? { ...far, ...(away ? { away: true } : {}) } : null),
  })
  try {
    const told: ConversationSubagent[][] = []
    const stop = f.host.watchSubagents!(PARENT, (subagents) => told.push(subagents))
    const row = () => told.at(-1)!.find((each) => each.agentId === 'child-far')
    assert.deepEqual(
      told[0]!.map((each) => each.agentId),
      ['child-done', 'child-late', 'child-far'],
    )
    assert.deepEqual(row()?.elsewhere, far)
    assert.deepEqual(
      [row()?.status, row()?.waitingFor, row()?.branch, row()?.permissionPreset, row()?.sessionId],
      ['needs_input', 'Which distribution?', 'agent/linux', 'auto', undefined],
      'its session is its own server’s to name',
    )
    assert.equal(told[0]!.find((each) => each.agentId === 'child-late')?.elsewhere, undefined)
    away = true
    f.moved()
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.deepEqual(row()?.elsewhere, { ...far, away: true })
    stop()
  } finally {
    await f.close()
  }
})
