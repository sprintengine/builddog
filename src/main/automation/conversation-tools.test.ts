import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { CliPermissionPreset } from '../../shared/cli-permission-preset'
import type { LaunchedAgentLink } from '../agent-launch-notices'
import type { ConversationLaunchRequest, ConversationLaunchResult } from '../conversation-launch-service'
import {
  CONVERSATION_MUTATION_TOOL_NAMES,
  createConversationTools,
  type ConversationToolsDeps,
} from './conversation-tools'
import { isStudioGatewayMutation } from './studio-gateway-tools'
import { requiredScopeForTool } from './tailnet/tailnet-scopes'

// conversation.create never touches a chat's rest; its tests leave it unreachable.
const noLifecycle = {
  settle: () => assert.fail('conversation.create does not settle'),
  visit: () => assert.fail('conversation.create does not visit'),
  markUnread: () => assert.fail('conversation.create does not mark anything unread'),
  snooze: () => assert.fail('nothing is snoozed here'),
  highlight: () => assert.fail('nothing is starred here'),
  setAutoSettle: () => assert.fail('no Auto-settle is switched here'),
}

function tool(
  launch: (request: ConversationLaunchRequest) => Promise<ConversationLaunchResult>,
  ceiling: CliPermissionPreset = 'bypass',
  makeProjectlessFolder?: (prompt: string | null) => Promise<string>,
) {
  const [registration] = createConversationTools({
    launch,
    ...(makeProjectlessFolder ? { makeProjectlessFolder } : {}),
    resolveAgentPermissionPreset: () => ceiling,
    permissionModesOf: (cli) =>
      cli === 'claude-code'
        ? [
            { id: 'manual', label: 'Manual', level: 'manual' },
            { id: 'acceptEdits', label: 'Accept edits', level: 'auto' },
            { id: 'plan', label: 'Plan', level: 'manual', readOnly: true },
          ]
        : [],
    lifecycle: noLifecycle,
  })
  assert.equal(registration?.name, 'conversation.create')
  return registration!
}

test("starting, settling, visiting, marking a chat unread and its row menu's marks are audited mutations needing conversation:operate", () => {
  assert.deepEqual(
    [...CONVERSATION_MUTATION_TOOL_NAMES],
    [
      'conversation.create',
      'conversation.settle',
      'conversation.visit',
      'conversation.mark_unread',
      'conversation.snooze',
      'conversation.highlight',
      'conversation.auto_settle',
      'conversation.change_project',
      'conversation.compact',
    ],
  )
  for (const name of CONVERSATION_MUTATION_TOOL_NAMES) {
    assert.equal(isStudioGatewayMutation(name), true, name)
    assert.equal(requiredScopeForTool(name, true), 'conversation:operate', name)
  }
})

test('conversation.create forwards the launch and answers with the ids a pane follows', async () => {
  const requests: ConversationLaunchRequest[] = []
  const handler = tool(async (request) => {
    requests.push(request)
    return {
      ok: true,
      workspaceId: 'ws-1',
      agentId: 'agent-codex-1',
      name: 'Ada',
      cli: 'codex',
      providerId: 'codex-agent',
      modelId: 'default',
      sessionId: 'conv_1',
    }
  }).handler
  const result = await handler({ workspaceId: ' ws-1 ', cli: 'codex', prompt: 'hi', permissionPreset: 'bypass_all' })
  assert.deepEqual(withoutStarter(requests), [
    { workspaceId: 'ws-1', cli: 'codex', prompt: 'hi', permissionPreset: 'bypass' },
  ])
  // An agent's chat keeps that it was the agent's, under its own ceiling.
  assert.deepEqual((requests[0] as { startedBy?: unknown }).startedBy, { kind: 'agent', ceiling: null })
  // Its prompt is the agent's, which the extensions' prompt hooks check.
  assert.deepEqual((requests[0] as { promptHookAs?: unknown }).promptHookAs, { inputKind: 'launch', from: 'agent' })
  assert.equal(result.isError, undefined)
  assert.deepEqual((result.structuredContent as { conversation: unknown }).conversation, {
    workspaceId: 'ws-1',
    agentId: 'agent-codex-1',
    name: 'Ada',
    cli: 'codex',
    providerId: 'codex-agent',
    modelId: 'default',
    sessionId: 'conv_1',
  })
})

test('conversation.create refuses bad arguments and passes a launch refusal through', async () => {
  let launched = 0
  const handler = tool(async () => {
    launched += 1
    return { ok: false, code: 'cli_not_conversational', message: 'no chat' }
  }).handler
  const missing = await handler({})
  assert.equal((missing.structuredContent as { error: { code: string } }).error.code, 'invalid_arguments')
  const badPreset = await handler({ workspaceId: 'ws-1', permissionPreset: 'yolo' })
  assert.equal((badPreset.structuredContent as { error: { code: string } }).error.code, 'invalid_arguments')
  const badNewChat = await handler({ workspaceId: 'ws-1', newChat: 'yes' })
  assert.equal((badNewChat.structuredContent as { error: { code: string } }).error.code, 'invalid_arguments')
  assert.equal(launched, 0)
  const refused = await handler({ workspaceId: 'ws-1', cli: 'kimi-code' })
  assert.equal(refused.isError, true)
  assert.deepEqual((refused.structuredContent as { error: unknown }).error, {
    code: 'cli_not_conversational',
    message: 'no chat',
  })
})

test('conversation.create asks for a chat of its own when newChat is set, and declares the argument', async () => {
  const requests: ConversationLaunchRequest[] = []
  const registration = tool(async (request) => {
    requests.push(request)
    return {
      ok: true,
      workspaceId: 'ws-new',
      agentId: 'agent-1',
      name: 'Ada',
      cli: 'codex',
      providerId: 'codex-agent',
      modelId: 'default',
      sessionId: 'conv_2',
    }
  })
  const schema = registration.inputSchema as { properties: Record<string, { type: string }> }
  assert.equal(schema.properties.newChat?.type, 'boolean')
  const result = await registration.handler({ workspaceId: 'ws-1', newChat: true, prompt: 'hi' })
  await registration.handler({ workspaceId: 'ws-1', newChat: false })
  assert.deepEqual(withoutStarter(requests), [
    { workspaceId: 'ws-1', newChat: true, prompt: 'hi' },
    { workspaceId: 'ws-1' },
  ])
  assert.equal(
    (result.structuredContent as { conversation: { workspaceId: string } }).conversation.workspaceId,
    'ws-new',
  )
})

test('conversation.create under no project starts in a folder of its own, made for the chat', async () => {
  const requests: ConversationLaunchRequest[] = []
  const folders: Array<string | null> = []
  const handler = tool(
    async (request) => {
      requests.push(request)
      return { ok: false, code: 'launch_failed', message: 'stopped here' }
    },
    'bypass',
    async (prompt) => {
      folders.push(prompt)
      return '/Users/dev/.sprintengine/chats/hello'
    },
  ).handler
  await handler({ noProject: true, prompt: 'Say hello' })
  assert.deepEqual(folders, ['Say hello'])
  assert.deepEqual(requests[0]?.newChatIn, { folderPath: '/Users/dev/.sprintengine/chats/hello' })
  assert.equal(requests[0]?.workspaceId, undefined)
  assert.equal(requests[0]?.newChat, undefined)
})

test('conversation.create refuses no project beside a workspace or a worktree, leaving no folder behind', async () => {
  let made = 0
  const handler = tool(
    async () => assert.fail('nothing launches'),
    'bypass',
    async () => {
      made += 1
      return '/Users/dev/.sprintengine/chats/x'
    },
  ).handler
  for (const args of [
    { noProject: true, workspaceId: 'ws-1' },
    { noProject: true, worktree: true },
    { noProject: true, inWorktree: '/Users/dev/wt' },
  ]) {
    const refused = await handler(args)
    assert.equal((refused.structuredContent as { error: { code: string } }).error.code, 'invalid_arguments')
  }
  assert.equal(made, 0)
})

test('conversation.create links the calling agent to the chat it started, unless asked not to', async () => {
  const links: LaunchedAgentLink[] = []
  const [registration] = createConversationTools({
    launch: async () => ({
      ok: true,
      workspaceId: 'ws-1',
      agentId: 'agent-codex-1',
      name: 'Ada',
      cli: 'codex',
      providerId: 'codex-agent',
      modelId: 'default',
      sessionId: 'conv_1',
    }),
    resolveAgentPermissionPreset: () => 'bypass',
    lifecycle: noLifecycle,
    linkLaunchedAgent: (link) => (links.push(link), { linked: true as const }),
  })
  const caller = { metadata: { kind: 'studio-agent' as const, workspaceId: 'ws-1', agentId: 'agent-lead' } }
  const linked = await registration!.handler({ workspaceId: 'ws-1' }, caller)
  assert.equal((linked.structuredContent as { notifyParent: boolean }).notifyParent, true)
  assert.deepEqual(links, [
    {
      parent: { workspaceId: 'ws-1', agentId: 'agent-lead' },
      child: {
        workspaceId: 'ws-1',
        agentId: 'agent-codex-1',
        sessionId: 'conv_1',
        transport: 'conversation',
        name: 'Ada',
      },
    },
  ])

  const quiet = await registration!.handler({ workspaceId: 'ws-1', notifyParent: false }, caller)
  assert.equal((quiet.structuredContent as { notifyParent: boolean }).notifyParent, false)
  const remote = await registration!.handler({ workspaceId: 'ws-1' }, { metadata: { kind: 'remote-tailnet' } })
  assert.equal((remote.structuredContent as { notifyParent: boolean }).notifyParent, false)
  assert.equal(links.length, 1)

  // A gateway that cannot type into its callers says so rather than promising.
  const unlinked = await tool(async () => ({
    ok: true,
    workspaceId: 'ws-1',
    agentId: 'agent-codex-1',
    name: 'Ada',
    cli: 'codex',
    providerId: 'codex-agent',
    modelId: 'default',
    sessionId: 'conv_1',
  })).handler({ workspaceId: 'ws-1' }, caller)
  assert.equal((unlinked.structuredContent as { notifyParent: boolean }).notifyParent, false)
  assert.match((unlinked.structuredContent as { notifyParentReason: string }).notifyParentReason, /agent\.status/u)
})

const agentCaller = { metadata: { kind: 'studio-agent' as const, workspaceId: 'ws-1', agentId: 'agent-lead' } }

const launchedChat: ConversationLaunchResult = {
  ok: true,
  workspaceId: 'ws-1',
  agentId: 'agent-1',
  name: 'Ada',
  cli: 'claude-code',
  providerId: 'claude-agent',
  modelId: 'opus',
  sessionId: 'conv_1',
}

test('conversation.create forwards a turn mode, and refuses one that is not a mode', async () => {
  const requests: ConversationLaunchRequest[] = []
  const create = tool(async (request) => (requests.push(request), launchedChat))
  assert.ok((await create.handler({ workspaceId: 'ws-1', cli: 'cursor', mode: 'ask' })).structuredContent)
  assert.equal(requests[0]?.mode, 'ask')
  await create.handler({ workspaceId: 'ws-1', mode: 'default' })
  assert.equal(requests[1]?.mode, undefined)
  const bad = await create.handler({ workspaceId: 'ws-1', mode: 'yolo' })
  assert.equal((bad.structuredContent as { error?: { code?: string } }).error?.code, 'invalid_arguments')
  assert.equal(requests.length, 2)
})

test("conversation.create takes a mode its chat runs, at that mode's level and under the caller's cap", async () => {
  const requests: ConversationLaunchRequest[] = []
  const create = tool(async (request) => (requests.push(request), launchedChat))
  const named = await create.handler({ workspaceId: 'ws-1', cli: 'claude-code', permissionMode: 'acceptEdits' })
  assert.equal(named.isError, undefined, JSON.stringify(named.structuredContent))
  assert.equal(requests[0]?.permissionPreset, 'auto')
  assert.equal(requests[0]?.permissionMode, 'acceptEdits')

  const code = (result: Awaited<ReturnType<typeof create.handler>>) =>
    (result.structuredContent as { error?: { code?: string } }).error?.code
  // `plan` is the CLI's in a terminal; a chat is put in it with `mode`.
  assert.equal(
    code(await create.handler({ workspaceId: 'ws-1', cli: 'claude-code', permissionMode: 'plan' })),
    'unknown_permission_mode',
  )
  assert.equal(code(await create.handler({ workspaceId: 'ws-1', permissionMode: 'acceptEdits' })), 'invalid_arguments')

  const capped = tool(async () => assert.fail('a looser mode does not launch'), 'manual')
  assert.equal(
    code(await capped.handler({ workspaceId: 'ws-1', cli: 'claude-code', permissionMode: 'acceptEdits' }, agentCaller)),
    'permission_escalation',
  )
})

function containerTool(
  createInContainer?: ConversationToolsDeps['createInContainer'],
  ceiling: CliPermissionPreset = 'bypass',
) {
  const [registration] = createConversationTools({
    launch: async () => assert.fail('a chat in a container is not launched here'),
    resolveAgentPermissionPreset: () => ceiling,
    lifecycle: noLifecycle,
    ...(createInContainer ? { createInContainer } : {}),
  })
  return registration!
}

test('conversation.create with a container asks for one through the shared request, and answers with its address', async () => {
  const asked: Parameters<NonNullable<ConversationToolsDeps['createInContainer']>>[0][] = []
  const create = containerTool(async (input) => {
    asked.push(input)
    return {
      ok: true,
      conversation: {
        workspaceId: 'chat-1',
        agentId: 'agent-claude-1',
        sessionId: 'conv_9',
        name: 'Ada',
        cli: 'claude-code',
        providerId: 'claude-agent',
        modelId: 'default',
        container: { machine: 'ctr-1', environmentId: 'env_container_1' },
      },
      // The steps that its making took, as the shell said them.
      ...(input.workspaceId === null
        ? { setup: ['Checking Docker on this Mac…', 'Installing Codex for the containers on this Mac…'] }
        : {}),
    }
  }, 'manual')
  const result = await create.handler(
    {
      workspaceId: 'ws-1',
      prompt: 'hi',
      cli: 'claude-code',
      container: { place: { kind: 'ssh', machine: 'build-box' } },
    },
    agentCaller,
  )
  assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent))
  assert.equal(asked.length, 1)
  assert.deepEqual(asked[0]!.place, { kind: 'ssh', machine: 'build-box' })
  assert.equal(asked[0]!.workspaceId, 'ws-1')
  // Held to the calling agent's ceiling before the shell is asked.
  assert.equal(asked[0]!.request.permissionPreset, 'manual')
  assert.equal(asked[0]!.request.prompt, 'hi')
  const answer = result.structuredContent as Record<string, unknown>
  assert.equal(answer.chat, 'env_container_1:chat-1')
  assert.deepEqual(answer.container, { place: { kind: 'ssh', machine: 'build-box' } })
  assert.equal(answer.notifyParent, false)
  assert.equal(typeof answer.notifyParentReason, 'string')
  assert.equal((answer.conversation as { agentId: string }).agentId, 'agent-claude-1')

  // Under no project, the container starts empty. The answer lists how its container was set up.
  const projectless = await create.handler({ noProject: true, container: { place: { kind: 'local' } } }, agentCaller)
  assert.equal(asked[1]!.workspaceId, null)
  assert.deepEqual((projectless.structuredContent as { container: unknown }).container, {
    place: { kind: 'local' },
    setup: ['Checking Docker on this Mac…', 'Installing Codex for the containers on this Mac…'],
  })
})

test("conversation.create refuses a container with the protocol's rules, and says where none is made", async () => {
  const create = containerTool(async () => assert.fail('a refused create asks for no container'))
  const code = async (args: Record<string, unknown>) =>
    ((await create.handler(args)).structuredContent as { error?: { code?: string } }).error?.code
  const local = { place: { kind: 'local' } }
  assert.equal(await code({ workspaceId: 'ws-1', container: {} }), 'invalid_arguments')
  assert.equal(await code({ workspaceId: 'ws-1', container: { place: { kind: 'ssh' } } }), 'invalid_arguments')
  assert.equal(
    await code({ workspaceId: 'ws-1', newChat: true, worktree: true, container: local }),
    'invalid_arguments',
  )
  assert.equal(await code({ workspaceId: 'ws-1', skills: ['review'], container: local }), 'invalid_arguments')
  assert.equal(
    await code({ workspaceId: 'ws-1', environment: 'env_0123456789abcdef', container: local }),
    'invalid_arguments',
  )
  const off = containerTool()
  const refused = await off.handler({ workspaceId: 'ws-1', container: local })
  assert.equal((refused.structuredContent as { error?: { code?: string } }).error?.code, 'unavailable')
  // A refusal from the shell is passed on as it is.
  const failing = containerTool(async () => ({ ok: false, code: 'conversation_start_failed', message: 'no remote' }))
  const failed = await failing.handler({ workspaceId: 'ws-1', container: local })
  assert.deepEqual((failed.structuredContent as { error: unknown }).error, {
    code: 'conversation_start_failed',
    message: 'no remote',
  })
})

test('a retried create in a container joins the one in flight, so one request makes one container', async () => {
  let asked = 0
  let finish: (outcome: { ok: false; code: string; message: string }) => void = () => undefined
  const create = containerTool(() => {
    asked += 1
    return new Promise((resolve) => (finish = resolve))
  })
  const args = { workspaceId: 'ws-1', prompt: 'hi', container: { place: { kind: 'local' } } }
  const first = create.handler(args, agentCaller)
  const retry = create.handler({ ...args }, agentCaller)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(asked, 1)
  finish({ ok: false, code: 'conversation_start_failed', message: 'Docker is not running.' })
  assert.deepEqual(await first, await retry)
  // Once it has answered, the same request is a new one.
  void create.handler(args, agentCaller)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(asked, 2)
})

/** The launch requests as they were, but for who started them and what their prompt is (asserted where it matters). */
function withoutStarter<T>(requests: T[]): T[] {
  return requests.map((request) => {
    const {
      startedBy: _starter,
      promptHookAs: _hookAs,
      ...rest
    } = request as T & {
      startedBy?: unknown
      promptHookAs?: unknown
    }
    return rest as T
  })
}

// The first bytes of a PNG, enough for the sniff that tells a picture from a file that only wears its name.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])

async function pictureFile(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'create-images-'))
  const path = join(folder, 'mockup.png')
  await writeFile(path, PNG)
  return path
}

const startedThere: ConversationLaunchResult = {
  ok: true,
  workspaceId: 'ws-far',
  agentId: 'agent-1',
  name: 'Ada',
  cli: 'claude-code',
  providerId: 'claude-agent',
  modelId: 'default',
  sessionId: 'conv_far',
}

test('conversation.create sends the pictures that `images` names with the first message of a chat here', async () => {
  const picture = await pictureFile()
  const requests: ConversationLaunchRequest[] = []
  const handler = tool(async (request) => {
    requests.push(request)
    return { ...startedThere, workspaceId: 'ws-1' }
  }).handler
  const result = await handler({ workspaceId: 'ws-1', prompt: 'Build this screen.', images: [picture] })
  assert.equal(result.isError, undefined)
  assert.equal(requests[0]!.prompt, 'Build this screen.')
  assert.deepEqual(
    requests[0]!.attachments?.map(({ mediaType, name, byteLength, dataBase64 }) => ({
      mediaType,
      name,
      byteLength,
      dataBase64,
    })),
    [{ mediaType: 'image/png', name: 'mockup.png', byteLength: PNG.length, dataBase64: PNG.toString('base64') }],
  )
  // Pictures go with words, and a chat started with none carries none.
  const refused = await handler({ workspaceId: 'ws-1', images: [picture] })
  assert.equal((refused.structuredContent as { error: { code: string } }).error.code, 'invalid_arguments')
  await handler({ workspaceId: 'ws-1', prompt: 'hi' })
  assert.equal(requests.at(-1)!.attachments, undefined)
})

test('conversation.create on another machine starts the chat without its prompt, then sends it with the pictures', async () => {
  const picture = await pictureFile()
  const launches: Array<Record<string, unknown>> = []
  const firsts: Array<Record<string, unknown>> = []
  const [create] = createConversationTools({
    launch: async () => assert.fail('the chat starts on the machine that holds the project'),
    environments: {
      place: async () => ({ ok: true, route: 'ssh:build-box', workspaceId: 'ws-far' }),
      lifecycle: () => assert.fail('no lifecycle call here'),
      launch: async (_route, request) => {
        launches.push(request)
        return startedThere
      },
    },
    firstMessageThere: async (input) => {
      firsts.push({ ...input, images: input.images.map((image) => image.name) })
      return { ok: true }
    },
    resolveAgentPermissionPreset: () => 'bypass',
    lifecycle: noLifecycle,
  })
  const result = await create!.handler({
    workspaceId: 'ws-far',
    environment: 'env-ssh',
    prompt: 'Build this screen.',
    images: [picture],
  })
  assert.equal(result.isError, undefined)
  assert.equal(launches[0]!.prompt, undefined)
  assert.deepEqual(firsts, [
    {
      route: 'ssh:build-box',
      chat: { workspaceId: 'ws-far', agentId: 'agent-1' },
      message: 'Build this screen.',
      images: ['mockup.png'],
    },
  ])
})
