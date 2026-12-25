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
import { setMachinePolicyForTests } from '../policy/machine-policy'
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
    claude?: Partial<StudioCliRuntime>
    claudeCan?: Partial<ConversationCapabilities>
    /** A chat that has said nothing: its session is open, or could not start at all. */
    unspoken?: 'open' | 'never started'
    /** The models that Codex names for its chats, where it names its own. */
    named?: string[]
    agent?: Record<string, unknown>
    /** The models with a faster speed, for a chat that runs at it. */
    fast?: string[]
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
    setModel: async () => ({ ok: true }),
    sendTurn: (input) => [
      { ...input, id: '', createdAt: 0, type: 'turn_started', payload: { turnId: input.turnId } },
      { ...input, id: '', createdAt: 0, type: 'session_updated', payload: { providerSessionId: `${id}-session` } },
      { ...input, id: '', createdAt: 0, type: 'turn_completed', payload: { turnId: input.turnId } },
    ],
  })
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [
      agent('claude-agent', 'claude-code-model', options.claudeCan),
      agent('codex-agent', 'codex-model', options.codexCan),
    ],
    getProviderById: () => undefined,
  })
  if (options.named) {
    const models = options.named.map((id) => ({ id }))
    vi.spyOn(runtime, 'listAgentModels').mockResolvedValue(models)
  }
  const rows = [
    row('claude-code', {
      permissionModes: [{ id: 'plan', label: 'Plan', preset: 'manual', readOnly: true }],
      ...options.claude,
    }),
    ...(options.codex === null ? [] : [row('codex', options.codex)]),
  ]
  const choices: AgentChoicePatch[] = []
  const resumes = vi.fn(() => ({ ok: true as const }))
  const host = createConversationGatewayHost(
    runtime,
    (id) => (id === key.workspaceId ? workspaceRoot : null),
    () => [{ workspaceRoot, workspaceId: key.workspaceId }],
    // As the chat's record holds it.
    () => choices.at(-1)?.cliPermissionPreset ?? options.preset ?? 'bypass',
    () => null,
    async (providerId) => {
      const cli = providerId === 'codex-agent' ? 'codex' : 'claude-code'
      const id = `${cli}-model`
      const traits = options.fast?.includes(id) ? { fastMode: true as const } : {}
      return options.fast
        ? { cli, cliLabel: cli, options: [{ id, effortLevels: ['low', 'high'], ...traits }, { id: 'plain' }] }
        : null
    },
    {},
    {
      workspaceOf: () =>
        ({
          name: 'Chat',
          createdAt: 1,
          agents: { agent: { ...options.agent, cliPermissionMode: choices.at(-1)?.cliPermissionMode } },
        }) as never,
      agentClis: {
        list: async (cli) => {
          const clis = rows.filter((entry) => !cli || entry.id === cli)
          return clis.length ? { ok: true, clis } : { ok: false, code: 'unknown_cli', message: 'unknown' }
        },
      },
      writeAgentChoice: (_key, patch) => choices.push(patch),
      reasoningEffortOf: () => 'max',
      fastOf: () =>
        choices.findLast((choice) => 'conversationFast' in choice)?.conversationFast ??
        (options.fast !== undefined && !choices.some((choice) => 'conversationFast' in choice)),
      usageLimits: { list: () => ({}) as never, onChanged: () => () => undefined, update: resumes },
    },
  )
  cleanups.push(async () => {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  })
  if (options.unspoken !== 'never started') {
    const started = await runtime.startSession({
      ...key,
      providerId: 'claude-agent',
      modelId: 'claude-code-model',
      permissionPreset: options.preset ?? 'auto',
      ...(options.mode ? { permissionMode: options.mode } : {}),
    })
    if (!started.ok) throw new Error(started.message)
    if (!options.unspoken) await runtime.sendTurn({ sessionId: started.session.sessionId, message: 'check the tag' })
  }
  let moves = 0
  const move = (modelId = 'codex-model', cli = 'codex', limit?: ConversationPermissionPreset) =>
    host.command(key, 'phone', `switch-${++moves}`, { kind: 'setModel', modelId, cli }, undefined, { limit })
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

test.each([
  ['none' as const, undefined, 'manual' as const],
  ['auto' as const, 'acceptEdits', 'manual' as const],
])(
  'taken back, the move puts back %s (%s) and the effort, but for a caller held below it',
  async (preset, mode, there) => {
    const claude: Partial<StudioCliRuntime> = {
      permissionPresets: ['none', 'auto', 'bypass'],
      permissionModes: [{ id: 'acceptEdits', label: 'Accept edits', preset: 'auto' }],
    }
    const f = await fixture({ preset, mode, claude })
    expect(await f.move()).toMatchObject({ ok: true, notice: expect.stringContaining('Manual') })
    expect(f.choices.at(-1)).toMatchObject({ cliPermissionPreset: there, conversationReasoningEffort: undefined })
    // Manual has nothing as strict there, so a device held to Manual is refused.
    expect(await f.move('claude-code-model', 'claude-code', 'manual')).toMatchObject({ ok: false })
    expect(await f.move('claude-code-model', 'claude-code')).toEqual({ ok: true })
    expect(f.choices.at(-1)).toMatchObject({ cliPermissionPreset: preset, cliPermissionMode: mode })
    expect(await f.agentOf()).toBe('claude-agent')
  },
)

test.each(['open', 'never started'] as const)(
  'a chat with no messages (%s) goes back to the permission it had, under the same limits',
  async (unspoken) => {
    const only: ConversationPermissionPreset[] = ['none', 'bypass']
    const options = {
      preset: 'none' as const,
      unspoken,
      claudeCan: { permissionPresets: only },
      agent: { conversation: { providerId: 'claude-agent', modelId: 'claude-code-model' } },
    }
    const f = await fixture(options)
    expect(await f.move()).toMatchObject({ ok: true, notice: expect.stringContaining('Manual') })
    expect(await f.move('claude-code-model', 'claude-code', 'manual')).toMatchObject({ ok: false })
    expect(await f.move('claude-code-model', 'claude-code')).toEqual({ ok: true })
    expect(f.choices.at(-1)).toMatchObject({ cliPermissionPreset: 'none' })

    // A message to the new agent ends that: nothing is left to take back.
    const spoken = await fixture(options)
    await spoken.move()
    await spoken.host.command(spoken.key, 'phone', 'send', { kind: 'send', message: 'go on' })
    expect(await spoken.move('claude-code-model', 'claude-code')).toMatchObject({ ok: false })
  },
)

test('a preset that only a chat with the agent has is put back, unless the managed policy takes it away', async () => {
  const f = await fixture({
    claude: { permissionPresets: ['none', 'bypass'] },
    claudeCan: { permissionPresets: ['none', 'auto', 'bypass'] },
  })
  const capAt = (maxPermissionMode: 'manual' | 'auto') =>
    setMachinePolicyForTests({
      state: 'managed',
      policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode } } },
      source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
      fingerprint: '0123456789abcdef',
    })
  try {
    expect(await f.move()).toEqual({ ok: true })
    capAt('manual')
    expect(await f.move('claude-code-model', 'claude-code')).toMatchObject({ ok: false })
    capAt('auto')
    expect(await f.move('claude-code-model', 'claude-code')).toEqual({ ok: true })
    expect(f.choices.at(-1)).toMatchObject({ cliPermissionPreset: 'auto' })
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('a permission that the person set since the move is not loosened by taking it back', async () => {
  const f = await fixture({ preset: 'bypass' })
  await f.move()
  f.choices.push({ cliPermissionPreset: 'manual' })
  expect(await f.move('claude-code-model', 'claude-code')).toEqual({ ok: true })
  expect(f.choices.at(-1)).toMatchObject({ cliPermissionPreset: 'manual' })
})

test('an agent that names its own models takes those, and not its terminal’s', async () => {
  const f = await fixture({ codexCan: { models: [] }, named: ['named'] })
  expect(await f.move('codex-model')).toMatchObject({ ok: false, code: 'unsupported_model' })
  expect(await f.move('named')).toEqual({ ok: true })
})

test('a mode of the chat’s own goes along where the new agent has it, and is else made stricter', () => {
  const dontAsk = { id: 'dontAsk', label: 'Don’t ask', preset: 'manual' }
  const pick = (cli: string, preset: ConversationPermissionPreset, mode: string) =>
    switchPermission({ preset, mode, readOnly: false }, row(cli, { permissionModes: [dontAsk] }), undefined)
  expect(pick('grok', 'manual', 'dontAsk')).toEqual({ preset: 'manual', mode: { id: 'dontAsk', label: 'Don’t ask' } })
  expect(pick('codex', 'manual', 'dontAsk')).toEqual({ preset: 'manual' })
  expect(pick('codex', 'auto', 'acceptEdits')).toEqual({ preset: 'manual' })
})

const fastAfter = (f: Awaited<ReturnType<typeof fixture>>) => f.choices.map((choice) => choice.conversationFast)

test('a move drops the faster speed where the new model has none, and taking it back puts it back', async () => {
  const f = await fixture({ fast: ['claude-code-model'], codexCan: { reasoningEfforts: ['low', 'high', 'max'] } })
  await f.move()
  expect(f.choices.at(-1)).toMatchObject({ conversationFast: undefined })
  expect('conversationFast' in f.choices.at(-1)!).toBe(true)
  // The agent runs Max, and the model that was picked does not.
  expect(f.choices.at(-1)).toMatchObject({ conversationReasoningEffort: undefined })
  await f.move('claude-code-model', 'claude-code')
  expect(f.choices.at(-1)).toMatchObject({ conversationFast: true })
})

test('a move keeps the faster speed on a model that has one, and never turns on what the person turned off', async () => {
  const f = await fixture({ fast: ['claude-code-model', 'codex-model'] })
  await f.move()
  expect(fastAfter(f)).toEqual([undefined])
  expect('conversationFast' in f.choices[0]!).toBe(false)
  f.choices.push({ ...f.choices.at(-1), conversationFast: undefined })
  await f.move('claude-code-model', 'claude-code')
  expect(fastAfter(f)).not.toContain(true)
})

test('a chat at the standard speed stays at it when it moves there and back', async () => {
  const f = await fixture({ fast: ['claude-code-model', 'codex-model'] })
  f.choices.push({ cliPermissionPreset: 'auto', conversationFast: undefined })
  await f.move()
  await f.move('claude-code-model', 'claude-code')
  expect(fastAfter(f)).not.toContain(true)
})

test('a change to a model with no faster speed turns it off for good, so no later move or model brings it back', async () => {
  const f = await fixture({ fast: ['claude-code-model', 'codex-model'], claudeCan: { liveModelSwitch: true } })
  expect(await f.host.command(f.key, 'phone', 'plain', { kind: 'setModel', modelId: 'plain' })).toEqual({ ok: true })
  expect('conversationFast' in f.choices[0]!).toBe(true)
  await f.host.command(f.key, 'phone', 'first', { kind: 'setModel', modelId: 'claude-code-model' })
  await f.move()
  expect(f.choices).toHaveLength(3)
  expect(fastAfter(f)).not.toContain(true)

  // The record says on, and the model that the chat has shows no switch: hidden in Settings since.
  const hidden = await fixture({ fast: ['codex-model'] })
  await hidden.move()
  expect('conversationFast' in hidden.choices[0]!).toBe(true)
  expect(fastAfter(hidden)).toEqual([undefined])
})

test('a chat lists only the permission levels within the managed policy’s cap', async () => {
  const f = await fixture()
  const presets = async () => (await f.host.list())[0]?.capabilities?.permissionPresets
  const before = await presets()
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode: 'auto' } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    expect(await presets()).toEqual(['manual', 'auto'])
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
  // A provider that runs every level says nothing where there is no cap.
  expect(before).toBeUndefined()
})
