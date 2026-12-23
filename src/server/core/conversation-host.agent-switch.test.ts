import { testChatDatabase } from '../../../tests/studio-database'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'

import type { StudioCliRuntime } from '../../../packages/studio-protocol/src/public'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { createMockConversationProvider } from '../../main/providers/mock-conversation-provider'
import type { ConversationProviderAdapter } from '../../main/providers/conversation-provider-adapter'
import type { ConversationCapabilities, ConversationPermissionPreset } from '../../shared/conversation-runtime'
import { switchPermission } from './conversation-agent-switch'
import { createConversationGatewayHost, type AgentChoicePatch } from './conversation-host'

// A chat moved to another agent from its model picker (`setModel` with a
// `cli`): what this machine checks first, and what its record says after.

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

const row = (id: string, more: Partial<StudioCliRuntime> = {}): StudioCliRuntime => ({
  id,
  displayName: id === 'codex' ? 'Codex' : 'Claude Code',
  permissionPresets: ['none', 'manual', 'auto', 'bypass'],
  catalog: { models: [{ id: `${id}-model` }] },
  ...more,
})

async function fixture(
  options: {
    preset?: ConversationPermissionPreset
    mode?: string
    codex?: Partial<StudioCliRuntime> | null
    codexCan?: Partial<ConversationCapabilities>
    agent?: Record<string, unknown>
  } = {},
) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'conversation-agent-switch-'))
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  // An agent whose turn is over at once, and asks for nothing.
  const agent = (
    id: string,
    model: string,
    can: Partial<ConversationCapabilities> = {},
  ): ConversationProviderAdapter => ({
    ...createMockConversationProvider({ resume: true, ...can }),
    id,
    sessions: 'stateful',
    listModels: () => [model],
    sendTurn: (input) => [
      { ...input, id: '', createdAt: 0, type: 'turn_started', payload: { turnId: input.turnId } },
      { ...input, id: '', createdAt: 0, type: 'turn_completed', payload: { turnId: input.turnId } },
    ],
  })
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [agent('claude-agent', 'claude-code-model'), agent('codex-agent', 'codex-model', options.codexCan)],
    getProviderById: () => undefined,
  })
  const rows = [
    row('claude-code', { permissionModes: [{ id: 'plan', label: 'Plan', preset: 'manual', readOnly: true }] }),
    ...(options.codex === null ? [] : [row('codex', options.codex)]),
  ]
  const choices: AgentChoicePatch[] = []
  const resumes = vi.fn(() => ({ ok: true as const }))
  const host = createConversationGatewayHost(
    runtime,
    (id) => (id === key.workspaceId ? workspaceRoot : null),
    () => [{ workspaceRoot, workspaceId: key.workspaceId }],
    () => 'bypass',
    () => null,
    async () => null,
    {},
    {
      workspaceOf: () => ({ name: 'Chat', createdAt: 1, agents: { agent: options.agent } }) as never,
      agentClis: {
        list: async (cli) => {
          const clis = rows.filter((entry) => !cli || entry.id === cli)
          return clis.length ? { ok: true, clis } : { ok: false, code: 'unknown_cli', message: 'unknown' }
        },
      },
      writeAgentChoice: (_key, patch) => choices.push(patch),
      reasoningEffortOf: () => 'max',
      usageLimits: { list: () => ({}) as never, onChanged: () => () => undefined, update: resumes },
    },
  )
  cleanups.push(async () => {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  })
  const started = await runtime.startSession({
    ...key,
    providerId: 'claude-agent',
    modelId: 'claude-code-model',
    permissionPreset: options.preset ?? 'auto',
    ...(options.mode ? { permissionMode: options.mode } : {}),
  })
  if (!started.ok) throw new Error(started.message)
  await runtime.sendTurn({ sessionId: started.session.sessionId, message: 'check the tag' })
  const move = (modelId = 'codex-model', cli = 'codex') =>
    host.command(key, 'phone', `switch-${choices.length}`, { kind: 'setModel', modelId, cli })
  // The agent that the chat's listing names, which its next message starts.
  const agentOf = async () => {
    const listed = await runtime.listThreads(key)
    return listed.ok ? listed.threads[0]?.providerId : undefined
  }
  return { key, host, runtime, choices, resumes, move, agentOf }
}

test('the chat moves, its record names the new agent, and only the next message starts it', async () => {
  const f = await fixture()
  const start = vi.spyOn(f.runtime, 'startSession')
  expect(await f.move()).toEqual({ ok: true })
  expect(start).not.toHaveBeenCalled()
  expect(f.choices).toEqual([
    {
      conversation: { providerId: 'codex-agent', modelId: 'codex-model' },
      cliPermissionPreset: 'auto',
      cliPermissionMode: undefined,
      // An effort that the new agent does not run at goes.
      conversationReasoningEffort: undefined,
    },
  ])
  expect(f.resumes).toHaveBeenCalledWith({ workspaceId: 'workspace', agentId: 'agent' }, 'dismiss', false)
  expect(await f.agentOf()).toBe('codex-agent')
  await f.host.command(f.key, 'phone', 'send', { kind: 'send', message: 'go on' })
  expect(start.mock.calls[0]?.[0]).toMatchObject({ providerId: 'codex-agent', modelId: 'codex-model' })
})

test('a chat at rest moves without its old agent being started', async () => {
  const f = await fixture()
  const live = f.runtime.listSessions({ workspaceId: 'workspace', agentId: 'agent' })
  await f.runtime.stopSession({ sessionId: live.ok ? live.sessions[0]!.sessionId : '' })
  const start = vi.spyOn(f.runtime, 'startSession')
  expect(await f.move()).toEqual({ ok: true })
  expect(start).not.toHaveBeenCalled()
})

test('naming the agent that the chat has is an ordinary change of model', async () => {
  const f = await fixture()
  const moved = vi.spyOn(f.runtime, 'switchAgent')
  await f.move('claude-code-model', 'claude-code')
  expect(moved).not.toHaveBeenCalled()
})

test('the nearest stricter permission is taken, and said, where the new agent lacks the chat’s', async () => {
  const f = await fixture({ codexCan: { permissionPresets: ['manual', 'bypass'] } })
  expect(await f.move()).toMatchObject({ ok: true, notice: expect.stringContaining('Manual') })
  expect(f.choices[0]).toMatchObject({ cliPermissionPreset: 'manual' })
})

test.each([
  ['an agent that this machine does not list', { codex: null }, 'codex-model'],
  ['a model that the agent does not have', {}, 'claude-code-model'],
  [
    'an agent with nothing as strict',
    { preset: 'manual' as const, codex: { permissionPresets: ['bypass'] } },
    'codex-model',
  ],
  ['a read-only chat, by an agent with no such mode', { preset: 'manual' as const, mode: 'plan' }, 'codex-model'],
  [
    'a chat that plans, by an agent that cannot',
    { agent: { conversationMode: 'plan' }, codexCan: { planMode: false } },
    'codex-model',
  ],
  ['a sub-agent’s chat', { agent: { subagentOf: { agentId: 'parent' } } }, 'codex-model'],
])('refused, with the chat left as it was: %s', async (_name, options, modelId) => {
  const f = await fixture(options)
  expect(await f.move(modelId)).toMatchObject({ ok: false, message: expect.any(String) })
  expect(f.choices).toEqual([])
  expect(await f.agentOf()).toBe('claude-agent')
})

test('the permission never gets looser, and an agent’s own settings are never relied on', () => {
  const codex = row('codex', {
    permissionModes: [
      { id: 'terminal-only', label: 'Read only in a terminal', preset: 'manual', readOnly: true },
      { id: 'workspace', label: 'Read only', preset: 'manual', readOnly: true },
    ],
  })
  const pick = (preset: ConversationPermissionPreset, readOnly = false, offered?: ConversationPermissionPreset[]) =>
    switchPermission({ preset, readOnly }, codex, offered)
  expect(pick('bypass')).toEqual({ preset: 'bypass' })
  expect(pick('auto')).toEqual({ preset: 'auto' })
  expect(pick('none')).toEqual({ preset: 'manual' })
  expect(pick('auto', false, ['none', 'bypass'])).toBeNull()
  expect(pick('manual', true)).toEqual({ preset: 'manual', mode: { id: 'workspace', label: 'Read only' } })
})
