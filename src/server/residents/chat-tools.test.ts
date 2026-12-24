import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ToolCall } from '../../../packages/client-runtime/src/public'
import { parseStudioToolsetOffer } from '../../../packages/studio-protocol/src/public'
import {
  createConversationChatTools,
  type ConversationChatControl,
} from '../../main/automation/conversation-chat-tools'
import { createConversationTools } from '../../main/automation/conversation-tools'
import type { ConversationLaunchRequest } from '../../main/conversation-launch-service'
import type { CliPermissionPreset } from '../../shared/cli-permission-preset'
import { isBeyondLimit } from '../../shared/permission-ceiling'
import type { McpToolRegistration } from '../../shared/modules/mcp-tools'
import { createMachineTools } from '../core/machine-tools'
import { createResidentChats, type KeptChatLeave } from './chat-tools'

// What the desktop lets a dog bot do with the person's other chats, on the
// desktop's own tools, with the chats and the launch behind them stood in for.

const HOME = '11111111-2222-3333-4444-555555555555'
const OWN = '99999999-2222-3333-4444-555555555555'
const HOUR = 60 * 60_000
const never = () => assert.fail('nothing asked for this')

function harness(runningAt: CliPermissionPreset = 'auto') {
  const state = {
    availability: 'on' as 'on' | 'off' | 'policy',
    ceiling: 'auto' as CliPermissionPreset,
    startsAt: 'auto' as CliPermissionPreset,
    now: 1_000,
    leaves: [] as KeptChatLeave[],
    /** The agent CLIs on each machine, by its environment id. */
    clis: { home: { 'claude-code': true, codex: true } } as Record<string, Record<string, boolean>>,
  }
  const launched: ConversationLaunchRequest[] = []
  const sent: Array<{ message: string; limit: string | undefined }> = []
  const told: string[] = []
  const chats: ConversationChatControl = {
    find: async (ref) => ({
      ok: true,
      chat: {
        route: null,
        workspaceId: ref.chatId,
        agents: ['agent-1'],
        title: 'Fix login',
        keyOf: (agentId) => ({ workspaceRoot: '/Users/dev/app', workspaceId: ref.chatId, agentId }),
      },
    }),
    chatTitle: () => 'Fix login',
    session: () => undefined,
    // As the BuildDog that holds the chat answers a command that is held to a limit.
    command: async (_target, _clientId, _commandId, command, limit, strictLimit) => {
      if (isBeyondLimit(runningAt, { limit, strictLimit }))
        return { ok: false, code: 'ceiling_exceeded', message: 'It runs looser.' }
      if (command.kind === 'send') sent.push({ message: command.message, limit })
      return { ok: true }
    },
    readPage: async () => ({ ok: true, events: [], hasMore: false, before: null }),
  }
  const lifecycle = { settle: never, visit: never, markUnread: never, snooze: never, highlight: never }
  const shared = { resolveAgentPermissionPreset: never }
  const other = (name: string): McpToolRegistration => ({
    name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    handler: never,
  })
  const tools = [
    ...createConversationTools({
      ...shared,
      lifecycle: { ...lifecycle, setAutoSettle: never },
      linkLaunchedAgent: never,
      launch: async (request) => {
        launched.push(request)
        return {
          ok: true,
          workspaceId: 'ws-new',
          agentId: 'agent-1',
          name: 'Ada',
          cli: request.cli ?? 'last-picked',
          providerId: 'claude-agent',
          modelId: 'default',
          sessionId: 'conv_1',
        }
      },
    }),
    ...createConversationChatTools({ ...shared, chats }),
    ...createMachineTools({ clients: null }),
    ...['terminal.create', 'agent.launch', 'tailnet.status', 'browser.open', 'secret.fetch', 'workspace.create'].map(
      other,
    ),
    ...['workspace.list', 'workspace.status', 'workspace.checkout', 'agent.status', 'machine.added_later'].map(other),
  ]
  const residents = createResidentChats({
    reach: {
      tools: () => tools,
      chatNamed: async (input) => ({
        chat: `${HOME}:${String(input.workspaceId ?? String(input.chat).split(':')[1])}`,
        title: 'Fix login',
        machine: 'mac-mini',
        ...(runningAt === 'none' ? { ownSettings: true as const } : {}),
      }),
      installedClis: async (environmentId) => state.clis[environmentId ?? 'home'] ?? null,
      ceiling: () => state.ceiling,
      startsAt: () => state.startsAt,
    },
    availability: () => state.availability,
    residentOf: async (chat) => (chat.workspaceId === 'chat-r1' ? { id: 'r1', name: 'Biscuit' } : null),
    ownEnvironmentId: () => OWN,
    leavesOf: () => state.leaves,
    setLeaves: (_id, leaves) => void (state.leaves = leaves),
    tell: (_id, message) => void told.push(message),
    now: () => state.now,
  })
  const sets = residents.toolsets()
  const call = async (name: string, input: Record<string, unknown> = {}, workspaceId = 'chat-r1') => {
    const [set, tool] = name.split('.') as [string, string]
    const result = await sets
      .get(set)!
      .find((each) => each.name === tool)!
      .handler(input, { conversation: { workspaceId, agentId: 'agent-1' } } as ToolCall)
    assert.ok(typeof result !== 'string')
    return result.structuredContent as Record<string, any>
  }
  return { state, launched, sent, told, residents, sets, call }
}

test('only the tools and the parameters on the list are offered, and nothing that opens a machine', () => {
  const { sets } = harness()
  const offered = [...sets].flatMap(([set, tools]) => tools.map((tool) => `${set}.${tool.name}`))
  assert.deepEqual(offered.sort(), [
    'agent.status',
    'conversation.create',
    'conversation.interrupt',
    'conversation.read',
    'conversation.send',
    'conversation.wait',
    'machine.list',
    'workspace.checkout',
    'workspace.list',
    'workspace.status',
  ])
  const params = (set: string, name: string) =>
    Object.keys((sets.get(set)!.find((tool) => tool.name === name)!.inputSchema as { properties: object }).properties)
  assert.deepEqual(params('conversation', 'create').sort(), [
    'cli',
    'cliModel',
    'effort',
    'environment',
    'inWorktree',
    'mode',
    'name',
    'noProject',
    'prompt',
    'workspaceId',
    'worktree',
    'worktreeName',
  ])
  assert.deepEqual(params('conversation', 'send').sort(), ['agentId', 'chat', 'message', 'mode', 'workspaceId'])
  // The server in the container takes each of them as it stands.
  for (const [name, tools] of sets) {
    const list = tools.map(({ handler: _handler, ...tool }) => tool)
    const parsed = parseStudioToolsetOffer({ name, tools: list })
    assert.ok(parsed.ok, JSON.stringify(parsed))
  }
})

test('a parameter that is not offered is refused, and so is a caller that is no agent of this kind', async () => {
  const { call, launched } = harness()
  for (const extra of [
    { permissionPreset: 'bypass' },
    { permissionMode: 'bypassPermissions' },
    { container: { place: { kind: 'local' } } },
    { skills: ['x'] },
    { images: ['/etc/passwd'] },
    { startCommand: 'sh' },
  ]) {
    const refused = await call('conversation.create', { workspaceId: 'ws-1', prompt: 'Go.', ...extra })
    assert.equal(refused.error.code, 'invalid_arguments', JSON.stringify(extra))
  }
  assert.equal((await call('machine.list', {}, 'chat-somebody')).error.code, 'not_allowed')
  assert.equal(launched.length, 0)
})

test('while the switch is off or the policy says no, every tool is refused in words that say where to go', async () => {
  const { call, state, sets } = harness()
  state.availability = 'off'
  for (const [set, tools] of sets)
    for (const tool of tools) {
      const { error } = await call(`${set}.${tool.name}`, { prompt: 'Go.', message: 'Go.' })
      assert.equal(error.code, 'turned_off')
      assert.match(error.message, /Settings, then Dog bots/u)
    }
  state.availability = 'policy'
  assert.match((await call('machine.list')).error.message, /organisation/u)
})

test('a chat that it starts is a new one below full access, marked as from it', async () => {
  const { call, launched, state } = harness()
  const made = await call('conversation.create', { workspaceId: 'ws-1', prompt: 'Fix the login page.' })
  assert.equal(made.conversation.workspaceId, 'ws-new')
  const [request] = launched
  assert.deepEqual(
    [request!.permissionPreset, request!.newChat, request!.cli, request!.startedBy],
    ['auto', true, 'claude-code', { kind: 'agent', ceiling: 'auto' }],
  )
  assert.match(
    request!.prompt!,
    /^Fix the login page\.\n\n\[Sent by the person's dog bot "Biscuit" .* not by the person\.\]$/u,
  )
  // The person's own choice for that CLI is stricter.
  state.startsAt = 'manual'
  await call('conversation.create', { workspaceId: 'ws-1', prompt: 'Go.', cli: 'codex' })
  assert.deepEqual([launched[1]!.cli, launched[1]!.permissionPreset], ['codex', 'manual'])
  // An agent that the person added by hand cannot be held below full access.
  assert.equal(
    (await call('conversation.create', { workspaceId: 'ws-1', prompt: 'Go.', cli: 'acp-mine' })).error.code,
    'not_allowed',
  )
  assert.equal((await call('conversation.create', { workspaceId: 'ws-1' })).error.code, 'invalid_arguments')
  assert.equal(launched.length, 2)
})

test('a chat runs on an agent that is installed on its machine and that can be held below full access', async () => {
  const { call, launched, state } = harness()
  const create = (input: object = {}) => call('conversation.create', { workspaceId: 'ws-1', prompt: 'Go.', ...input })
  // Claude Code is not on this machine, and Codex is.
  state.clis.home = { 'claude-code': false, codex: true, cursor: true }
  await create()
  assert.equal(launched[0]!.cli, 'codex')
  // Neither of the two is, and Cursor takes the level.
  state.clis.home = { cursor: true, antigravity: true }
  await create()
  assert.equal(launched[1]!.cli, 'cursor')
  // Cursor and Kimi Code take no Manual, and would run on their own settings in its place.
  state.startsAt = 'manual'
  state.clis.home = { codex: true, cursor: true, 'kimi-code': true, grok: false }
  for (const cli of ['cursor', 'kimi-code']) {
    const { error } = await create({ cli })
    assert.equal(error.code, 'not_allowed')
    assert.match(error.message, /below full access.*"cli" can be "codex"\.$/u)
  }
  assert.match((await create({ cli: 'grok' })).error.message, /"grok" is not installed on that machine.*"codex"/u)
  // Another machine has its own.
  const there = '33333333-2222-3333-4444-555555555555'
  state.clis[there] = { 'claude-code': false, grok: true }
  const refused = await create({ environment: there, cli: 'claude-code' })
  assert.match(refused.error.message, /"claude-code" is not installed.*"cli" can be "grok"\.$/u)
  state.clis[there] = { cursor: true }
  assert.match((await create({ environment: there })).error.message, /No agent that you can use is installed/u)
  assert.equal(launched.length, 2)
})

test('the container that it lives in is no machine to work on', async () => {
  const { call } = harness()
  for (const [name, input] of [
    ['conversation.read', { chat: `${OWN}:chat-r2` }],
    ['conversation.send', { chat: `builddog://chat/${OWN}/chat-r2`, message: 'Hello.' }],
    ['conversation.create', { environment: OWN, workspaceId: 'x', prompt: 'Go.' }],
  ] as const)
    assert.equal((await call(name, input)).error.code, 'not_allowed', name)
})

test('a message to a chat below full access goes at once, marked as from it and held to that level', async () => {
  const { call, sent, state } = harness()
  assert.equal((await call('conversation.send', { workspaceId: 'ws-1', message: 'How is it going?' })).ok, true)
  assert.match(sent[0]!.message, /^\[Sent by the person's dog bot "Biscuit" .*\]\n\nHow is it going\?$/u)
  assert.equal(sent[0]!.limit, 'auto')
  assert.deepEqual(state.leaves, [])
})

test('a chat with full access takes a message only after the person said yes to that chat', async () => {
  const { call, sent, state, residents, told } = harness('bypass')
  const chat = `${HOME}:ws-1`
  const send = (workspaceId = 'ws-1') => call('conversation.send', { workspaceId, message: 'Deploy it.' })
  assert.equal((await send()).error.code, 'needs_the_person')
  assert.deepEqual(state.leaves, [{ chat, title: 'Fix login', machine: 'mac-mini', state: 'waiting', at: 1_000 }])
  // Asking again asks nothing new, and the chat's address names the same chat as its id does.
  assert.equal((await call('conversation.send', { chat, message: 'Deploy it.' })).error.code, 'needs_the_person')
  assert.equal(state.leaves.length, 1)
  assert.equal(sent.length, 0)

  assert.deepEqual(residents.allow('r1', chat), { ok: true })
  assert.match(told[0]!, /^Yes/u)
  assert.equal((await send()).ok, true)
  assert.equal((await send()).ok, true)
  assert.equal(sent.length, 2)
  // The yes is for that chat alone.
  assert.equal((await send('ws-2')).error.code, 'needs_the_person')

  // Taken back.
  assert.deepEqual(residents.forbid('r1', chat), { ok: true })
  assert.equal((await send()).error.code, 'not_allowed')
  assert.equal(sent.length, 2)
})

test('a chat that is left to its agent’s own settings may have full access, so it needs the yes too', async () => {
  const { call, sent, state, residents } = harness('none')
  const send = () => call('conversation.send', { workspaceId: 'ws-1', message: 'Deploy it.' })
  const { error } = await send()
  assert.equal(error.code, 'needs_the_person')
  assert.match(error.message, /own settings, which may give it full access/u)
  assert.equal(state.leaves[0]!.ownSettings, true)
  assert.equal(sent.length, 0)
  assert.deepEqual(residents.allow('r1', `${HOME}:ws-1`), { ok: true })
  assert.equal((await send()).ok, true)
  assert.equal(sent.length, 1)
})

test('a no holds for a day, and an agent cannot pile up questions', async () => {
  const { call, state, residents, told } = harness('bypass')
  const send = (workspaceId: string) => call('conversation.send', { workspaceId, message: 'Go.' })
  await send('ws-1')
  assert.deepEqual(residents.forbid('r1', `${HOME}:ws-1`), { ok: true })
  assert.match(told[0]!, /^No/u)
  assert.equal((await send('ws-1')).error.code, 'not_allowed')
  // A yes needs a question that is open.
  assert.equal(residents.allow('r1', `${HOME}:ws-1`).ok, false)
  assert.equal(residents.allow('r1', `${HOME}:ws-9`).ok, false)
  state.now += 25 * HOUR
  assert.equal((await send('ws-1')).error.code, 'needs_the_person')
  for (const chat of ['ws-2', 'ws-3', 'ws-4', 'ws-5']) await send(chat)
  assert.equal(state.leaves.filter((leave) => leave.state === 'waiting').length, 3)
})
