import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { StudioError, type StudioClient } from '../../../packages/client-runtime/src/public'
import type { McpConnectionContext, McpToolResult } from '../../shared/modules/mcp-tools'
import type { EnvironmentClients } from '../../shared/environment-clients'
import { isLooserCliPermissionPreset, type CliPermissionPreset } from '../../shared/cli-permission-preset'
import { createNodeStudioPlatform, resetStudioPlatform } from '../platform/platform'
import { readStudioEnvironmentId } from '../environment/environment-id'
import { createStudioCore } from './studio-core'
import { createStudioGateway } from './studio-gateway'

// The agents' chat tools take a chat's address or link, wherever the chat is:
// an SSH machine's chat is found and driven on that machine's Studio, routed
// by the environment registry the shell keeps (not by a record here); this
// Studio's own address is this core; a paired desktop's chat, which no tool
// here could reach before addresses either, is refused in words. A chat is
// started, settled, starred and the rest there too: the machine's own record
// is what changes, never a copy here.

let scratch = ''
let savedHome: string | undefined
beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'se-gateway-chat-tools-')))
  savedHome = process.env.HOME
  process.env.HOME = join(scratch, 'home')
  await mkdir(process.env.HOME, { recursive: true })
})
afterAll(async () => {
  if (savedHome === undefined) delete process.env.HOME
  else process.env.HOME = savedHome
  resetStudioPlatform()
  if (scratch) await rm(scratch, { recursive: true, force: true })
})

const stops: Array<() => Promise<void>> = []
/** Shut a core down once every test here is done, before the platform goes. */
const stopLater = (stop: () => Promise<void>) => stops.push(stop)
afterAll(async () => {
  for (const stop of stops) await stop()
})

const SSH_ROUTE = 'ssh:build-box'
const SSH_ROOT = 'ssh://build-box/home/dev/repo'

/** The SSH machine's Studio, as this desktop's client of it answers, with its own record of its chat. */
function sshMachine() {
  const asked: Array<{ method: string; params: Record<string, unknown> }> = []
  const capabilities: Array<string | null> = []
  const record: Record<string, unknown> = { settledAt: null, lastVisitedAt: 0, starred: false, color: null }
  // Whether its Studio takes a create's mode (`new-chat-mode`) and holds a
  // call to its caller's limit (`caller-limit`); refused before it is sent
  // otherwise, as the client runtime refuses it. `chatRuns` is how loose its
  // chat runs, which it holds a call with a limit to.
  const studio = { takesMode: true, takesLimit: true, chatRuns: 'auto' as CliPermissionPreset }
  // What the machine says of its chat's sessions: none once its server
  // restarted, or a read that fails.
  const chatPreset: {
    sessions: 'fail' | Array<Record<string, unknown>>
    listed: string | null
  } = {
    sessions: [{ permissionPreset: 'auto' }],
    listed: 'auto',
  }
  const client = {
    async request(method: string, params: Record<string, unknown>) {
      if (method === 'conversation.create' && params.mode !== undefined && !studio.takesMode)
        throw new StudioError(
          'unsupported_mode',
          'This copy of BuildDog is older than this app and cannot start a chat in a mode.',
        )
      if (params.limit !== undefined && !studio.takesLimit)
        throw new StudioError(
          'ceiling_exceeded',
          "This copy of BuildDog is older than this app and cannot hold a call to its caller's permission limit, so nothing was sent. Update it.",
        )
      asked.push({ method, params })
      if (
        method === 'conversation.send' &&
        typeof params.limit === 'string' &&
        isLooserCliPermissionPreset(studio.chatRuns, params.limit as CliPermissionPreset)
      )
        throw new StudioError('ceiling_exceeded', 'This conversation runs looser than the call may drive it at.')
      if (method.startsWith('conversation.') && 'workspaceId' in params && params.workspaceId !== 'ws-deploy')
        throw new StudioError('not_found', `No chat "${String(params.workspaceId)}".`)
      if (method === 'conversation.settle') {
        record.settledAt = params.settled === false ? null : 1234
        return { settledAt: record.settledAt }
      }
      if (method === 'conversation.visit') {
        record.lastVisitedAt = params.visitedAt ?? 99
        return { lastVisitedAt: record.lastVisitedAt }
      }
      if (method === 'conversation.markUnread') {
        record.lastVisitedAt = 7
        return { lastVisitedAt: 7 }
      }
      if (method === 'conversation.snooze') {
        record.snoozedUntil = params.until
        return { snoozedUntil: params.until }
      }
      if (method === 'conversation.highlight') {
        if (params.starred !== undefined) record.starred = params.starred
        if (params.color !== undefined) record.color = params.color
        return { starred: record.starred, color: record.color }
      }
      if (method === 'conversation.setAutoSettle') {
        record.autoSettle = params.enabled
        return { enabled: params.enabled }
      }
      if (method === 'conversation.create')
        return {
          conversation: {
            workspaceId: params.noProject ? 'ws-loose' : 'ws-new',
            agentId: 'agent-9',
            name: 'Started there',
            cli: 'claude-code',
            providerId: 'claude-agent',
            modelId: 'default',
            sessionId: 's-9',
          },
        }
      if (method === 'workspaces.list')
        return {
          workspaces: [{ id: 'ws-deploy', name: 'Deploy fix', folderPath: SSH_ROOT, agentIds: ['agent-1'] }],
        }
      if (method === 'session.list') {
        if (chatPreset.sessions === 'fail') throw new StudioError('unavailable', 'The machine went away.')
        return {
          ok: true,
          sessions: chatPreset.sessions.map((session) => ({
            sessionId: 's-1',
            workspaceId: 'ws-deploy',
            agentId: 'agent-1',
            status: 'ready',
            phase: 'completed',
            createdAt: 1,
            updatedAt: 2,
            ...session,
          })),
        }
      }
      if (method === 'conversation.list')
        return {
          conversations: [
            {
              workspaceId: 'ws-deploy',
              agentId: 'agent-1',
              title: 'Deploy fix',
              ...(chatPreset.listed ? { permissionPreset: chatPreset.listed } : {}),
            },
          ],
        }
      if (method === 'conversation.send') return {}
      throw new Error(`unexpected ${method}`)
    },
    conversations: {
      async loadEarlier(ref: unknown, before: number, turns: number) {
        asked.push({ method: 'conversation.loadEarlier', params: { ref, before, turns } })
        return { ok: true, page: { events: [], hasMore: false, beforeCursor: null } }
      },
    },
  } as unknown as StudioClient
  const clients: EnvironmentClients = {
    clientFor: async (route, capability) => {
      capabilities.push(capability ?? null)
      // As the desktop's client of the machine answers for a capability its
      // welcome lacks.
      if (route === SSH_ROUTE && capability === 'caller-limit' && !studio.takesLimit)
        return {
          ok: false,
          code: 'outdated',
          message: 'The BuildDog server on build-box is older than this app. Update it in Settings › Machines.',
        }
      return route === SSH_ROUTE
        ? { ok: true, client, name: 'build-box' }
        : { ok: false, code: 'unavailable', message: 'That machine cannot be reached from this computer.' }
    },
    onConnected: () => () => undefined,
  }
  return { clients, asked, record, capabilities, studio, chatPreset }
}

const script: McpConnectionContext = { metadata: { kind: 'external-local' } }
const body = (result: McpToolResult) => result.structuredContent as Record<string, any>

test("a tool given a link to an SSH machine's chat drives it there; a paired desktop's is refused in words", async () => {
  const dataDir = join(scratch, 'data')
  const machine = sshMachine()
  const core = createStudioCore(createNodeStudioPlatform({ dataDir, packaged: false, version: '0.0.0-test' }), {
    role: 'server',
    environmentClients: machine.clients,
  })
  const routesAsked: string[] = []
  const gateway = createStudioGateway(core, {
    environmentRoutes: async (environmentId) => {
      routesAsked.push(environmentId)
      if (environmentId === 'env-ssh') return [SSH_ROUTE]
      if (environmentId === 'env-paired') return ['tailnet:conn-1']
      // Paired and saved over SSH: the SSH route is the one this server holds.
      if (environmentId === 'env-both') return ['tailnet:conn-2', SSH_ROUTE]
      return []
    },
  })
  try {
    const tool = (name: string) => gateway.ownTools().find((each) => each.name === name)!
    const call = (name: string, args: Record<string, unknown>) =>
      tool(name).handler(args, script) as Promise<McpToolResult>

    const sent = await call('conversation.send', { chat: 'sprintengine://chat/env-ssh/ws-deploy', message: 'Ship it.' })
    assert.equal(sent.isError, undefined, JSON.stringify(body(sent)))
    assert.equal(body(sent).workspaceId, 'ws-deploy')
    const send = machine.asked.find((entry) => entry.method === 'conversation.send')
    assert.ok(send, 'the message went to the machine')
    assert.deepEqual(send.params.key, { workspaceId: 'ws-deploy', agentId: 'agent-1', workspaceRoot: SSH_ROOT })
    assert.equal(send.params.message, 'Ship it.')

    const read = await call('conversation.read', { chat: 'env-both:ws-deploy' })
    assert.equal(read.isError, undefined, JSON.stringify(body(read)))
    assert.equal(body(read).title, 'Deploy fix')
    assert.ok(machine.asked.some((entry) => entry.method === 'conversation.loadEarlier'))

    const paired = await call('conversation.read', { chat: 'env-paired:ws-p' })
    assert.equal(body(paired).error.code, 'unavailable')
    assert.match(body(paired).error.message, /paired desktop/u)

    const unknown = await call('conversation.read', { chat: 'env-gone:ws-p' })
    assert.equal(body(unknown).error.code, 'unknown_environment')

    const missing = await call('conversation.read', { chat: 'env-ssh:ws-nope' })
    assert.equal(body(missing).error.code, 'unknown_workspace')
    assert.match(body(missing).error.message, /build-box/u)

    // This Studio's own address is this core: no route is asked for.
    const asked = routesAsked.length
    const own = await call('conversation.read', { chat: `${readStudioEnvironmentId(dataDir)}:ws-nope` })
    assert.equal(body(own).error.code, 'unknown_workspace')
    assert.match(body(own).error.message, /this machine/u)
    assert.equal(routesAsked.length, asked)
  } finally {
    // Shut once the file is done: what the core starts must not be cut
    // short by a shutdown, nor log after the platform goes.
    stopLater(async () => {
      await gateway.shutdown()
      await core.shutdown()
    })
  }
})

test("an agent's message to a machine's chat carries its ceiling, which that machine holds the chat to", async () => {
  const dataDir = join(scratch, 'data-ceiling')
  const machine = sshMachine()
  const core = createStudioCore(createNodeStudioPlatform({ dataDir, packaged: false, version: '0.0.0-test' }), {
    role: 'server',
    environmentClients: machine.clients,
  })
  const gateway = createStudioGateway(core, {
    environmentRoutes: async (environmentId) => (environmentId === 'env-ssh' ? [SSH_ROUTE] : []),
  })
  try {
    // The caller: an agent here whose record holds it to `manual`.
    const project = join(scratch, 'home', 'ceiling')
    await mkdir(project, { recursive: true })
    const windowId = core.workspaceSyncService.getSnapshot().state.primaryWorkspaceWindowId
    const made = core.workspaceSyncService.dispatch({
      sourceWindowId: windowId,
      command: {
        type: 'workspace.created',
        payload: {
          workspace: {
            id: 'ws-caller',
            name: 'Caller',
            mode: 'standard',
            folderPath: project,
            templateId: 'standard',
            layoutModel: { global: {}, borders: [], layout: { type: 'row', children: [] } },
            agents: {
              'agent-c': { id: 'agent-c', runtimeKind: 'conversation', cli: 'claude', cliPermissionPreset: 'manual' },
            },
            worktreeState: { containerPath: null, entries: {}, updatedAt: null },
            editorState: { openFiles: [], activeFilePath: null },
          },
          windowId,
          insert: { kind: 'folder_head', folderPath: project },
          activate: false,
        },
      },
    } as never)
    assert.equal(made.ok, true, JSON.stringify(made))
    const capped: McpConnectionContext = {
      metadata: { kind: 'studio-agent', agentId: 'agent-c', workspaceId: 'ws-caller' },
    } as never
    const send = (message: string) =>
      gateway
        .ownTools()
        .find((each) => each.name === 'conversation.send')!
        .handler({ chat: 'env-ssh:ws-deploy', message }, capped) as Promise<McpToolResult>
    const sent = () => machine.asked.filter((entry) => entry.method === 'conversation.send')

    // The machine's chat runs on `bypass`: the message reaches it with the
    // agent's ceiling, and the machine refuses it as the command runs.
    machine.studio.chatRuns = 'bypass'
    const looser = await send('Ship it.')
    assert.equal(body(looser).error.code, 'permission_escalation')
    assert.match(body(looser).error.message, /"manual"/u)
    assert.equal(sent().at(-1)?.params.limit, 'manual')
    // Nothing on this side read the chat's preset first.
    assert.equal(machine.asked.filter((entry) => entry.method === 'conversation.list').length, 0)

    // A chat at the agent's level takes it, held to the same limit.
    machine.studio.chatRuns = 'manual'
    const allowed = await send('Again.')
    assert.equal(allowed.isError, undefined, JSON.stringify(body(allowed)))
    assert.equal(sent().at(-1)?.params.limit, 'manual')

    // A machine too old to hold a call to a limit is never sent it.
    machine.studio.takesLimit = false
    const before = sent().length
    const old = await send('Once more.')
    // Said as an update to make, not as a chat running looser than the agent.
    assert.equal(body(old).error.code, 'unavailable')
    assert.match(body(old).error.message, /older than this app/u)
    assert.doesNotMatch(body(old).error.message, /its level or stricter/u)
    assert.equal(sent().length, before)
  } finally {
    stopLater(async () => {
      await gateway.shutdown()
      await core.shutdown()
    })
  }
})

/** A core and gateway whose environment registry knows the SSH machine and a paired desktop. */
function machineGateway() {
  const dataDir = join(scratch, 'data-tidy')
  const machine = sshMachine()
  const core = createStudioCore(createNodeStudioPlatform({ dataDir, packaged: false, version: '0.0.0-test' }), {
    role: 'server',
    environmentClients: machine.clients,
  })
  const gateway = createStudioGateway(core, {
    environmentRoutes: async (environmentId) =>
      environmentId === 'env-ssh' ? [SSH_ROUTE] : environmentId === 'env-paired' ? ['tailnet:conn-1'] : [],
  })
  const call = (tool: string, args: Record<string, unknown>, context: McpConnectionContext = script) =>
    gateway
      .ownTools()
      .find((each) => each.name === tool)!
      .handler(args, context) as Promise<McpToolResult>
  return { core, gateway, machine, call }
}

// One core for the tests below, up from the start of the file to its end.
let shared: ReturnType<typeof machineGateway> | null = null
beforeAll(() => {
  const built = (shared = machineGateway())
  stopLater(async () => {
    await built.gateway.shutdown()
    await built.core.shutdown()
  })
})
const tidy = () => {
  if (!shared) throw new Error('the core is built before the tests')
  return shared
}

test("each lifecycle tool given an SSH machine's chat by address changes the machine's own record", async () => {
  const { machine, call } = tidy()
  machine.asked.length = 0
  const chat = 'env-ssh:ws-deploy'
  const starred = await call('conversation.highlight', { chat, starred: true, color: 'blue' })
  assert.equal(starred.isError, undefined, JSON.stringify(body(starred)))
  assert.deepEqual(body(starred), { ok: true, workspaceId: 'ws-deploy', starred: true, color: 'blue' })

  const settled = await call('conversation.settle', { chat: 'sprintengine://chat/env-ssh/ws-deploy' })
  assert.equal(settled.isError, undefined, JSON.stringify(body(settled)))
  assert.equal(body(settled).settledAt, 1234)

  const visited = await call('conversation.visit', { chat, visitedAt: 50 })
  assert.equal(body(visited).lastVisitedAt, 50)
  const unread = await call('conversation.mark_unread', { chat })
  assert.equal(body(unread).lastVisitedAt, 7)
  const until = Date.now() + 60_000
  const snoozed = await call('conversation.snooze', { chat, until })
  assert.equal(body(snoozed).snoozedUntil, until)
  const auto = await call('conversation.auto_settle', { chat, enabled: true })
  assert.deepEqual(body(auto), { ok: true, workspaceId: 'ws-deploy', autoSettle: true })

  // The machine's own record is what changed.
  assert.deepEqual(machine.record, {
    settledAt: 1234,
    lastVisitedAt: 7,
    starred: true,
    color: 'blue',
    snoozedUntil: until,
    autoSettle: true,
  })
  const methods = machine.asked.map((entry) => entry.method)
  assert.deepEqual(methods, [
    'conversation.highlight',
    'conversation.settle',
    'conversation.visit',
    'conversation.markUnread',
    'conversation.snooze',
    'conversation.setAutoSettle',
  ])
  for (const entry of machine.asked) assert.equal(entry.params.workspaceId, 'ws-deploy')
  // The row menu's own methods are asked of a machine that offers them.
  assert.ok(machine.capabilities.includes('chat-lifecycle'))

  // A chat the machine does not hold is said so in its words.
  const missing = await call('conversation.settle', { chat: 'env-ssh:ws-nope' })
  assert.equal(body(missing).error.code, 'unknown_workspace')
  assert.match(body(missing).error.message, /build-box/u)

  // A paired desktop's chat, and a paired device asking for a machine's, are refused in words.
  const paired = await call('conversation.highlight', { chat: 'env-paired:ws-p', starred: true })
  assert.equal(body(paired).error.code, 'unavailable')
  assert.match(body(paired).error.message, /paired desktop/u)
  const device: McpConnectionContext = { metadata: { kind: 'remote-tailnet', deviceId: 'dev-1' } } as never
  const relayed = await call('conversation.settle', { chat }, device)
  assert.equal(body(relayed).error.code, 'tailnet_local_only')
  assert.equal(machine.asked.filter((entry) => entry.params.workspaceId === 'ws-deploy').length, 6)

  const both = await call('conversation.settle', { chat, workspaceId: 'ws-deploy' })
  assert.equal(body(both).error.code, 'invalid_arguments')
})

test('conversation.create starts a chat on an SSH machine by its environment', async () => {
  const { machine, call } = tidy()
  const started = await call('conversation.create', {
    environment: 'env-ssh',
    workspaceId: 'ws-deploy',
    newChat: true,
    prompt: 'Go',
    notifyParent: false,
  })
  assert.equal(started.isError, undefined, JSON.stringify(body(started)))
  assert.equal(body(started).conversation.workspaceId, 'ws-new')
  const create = machine.asked.find((entry) => entry.method === 'conversation.create')
  assert.ok(create)
  assert.equal(create.params.workspaceId, 'ws-deploy')
  assert.equal(create.params.newChat, true)
  assert.equal(create.params.prompt, 'Go')

  // A link names the machine as well; with no project, the folder is made there.
  const loose = await call('conversation.create', {
    environment: 'sprintengine://chat/env-ssh/ws-deploy',
    noProject: true,
    notifyParent: false,
  })
  assert.equal(body(loose).conversation.workspaceId, 'ws-loose')
  assert.equal(machine.asked.at(-1)?.params.noProject, true)
  assert.equal(machine.asked.at(-1)?.params.workspaceId, undefined)

  // A plan chat is started in plan mode there: the machine's create carries it.
  const planned = await call('conversation.create', {
    environment: 'env-ssh',
    workspaceId: 'ws-deploy',
    newChat: true,
    mode: 'plan',
    notifyParent: false,
  })
  assert.equal(planned.isError, undefined, JSON.stringify(body(planned)))
  assert.equal(machine.asked.at(-1)?.method, 'conversation.create')
  assert.equal(machine.asked.at(-1)?.params.mode, 'plan')
  // "default" is no mode at all, to any Studio.
  await call('conversation.create', { environment: 'env-ssh', workspaceId: 'ws-deploy', mode: 'default' })
  assert.equal(machine.asked.at(-1)?.params.mode, undefined)

  // A machine whose Studio is too old to take a mode would start it writable:
  // refused in its words, never sent.
  machine.studio.takesMode = false
  try {
    const asked = machine.asked.length
    const older = await call('conversation.create', { environment: 'env-ssh', workspaceId: 'ws-deploy', mode: 'ask' })
    assert.equal(body(older).error.code, 'unsupported_mode')
    assert.match(body(older).error.message, /^build-box: /u)
    assert.equal(machine.asked.length, asked)
  } finally {
    machine.studio.takesMode = true
  }

  const unknown = await call('conversation.create', { environment: 'env-gone', workspaceId: 'ws-deploy' })
  assert.equal(body(unknown).error.code, 'unknown_environment')
  const paired = await call('conversation.create', { environment: 'env-paired', workspaceId: 'ws-p' })
  assert.equal(body(paired).error.code, 'unavailable')
  const bad = await call('conversation.create', { environment: 'not an id', workspaceId: 'ws-deploy' })
  assert.equal(body(bad).error.code, 'invalid_arguments')
})

test("a chat's own container: found and looked at while it rests, started for a call that reaches its chat", async () => {
  const dataDir = join(scratch, 'data-container')
  const machine = sshMachine()
  const core = createStudioCore(createNodeStudioPlatform({ dataDir, packaged: false, version: '0.0.0-test' }), {
    role: 'server',
    environmentClients: machine.clients,
  })
  // The container is reached at `ssh:build-box`, as every chat container is reached by an `ssh:` route.
  const entry = { machine: 'build-box', environmentId: 'env-ssh', workspaceId: 'ws-deploy', stopped: true, place: null }
  const started: string[] = []
  const created: Array<{ folder: string | null; place: unknown }> = []
  const gateway = createStudioGateway(core, {
    environmentRoutes: async (environmentId) => (environmentId === 'env-ssh' ? [SSH_ROUTE] : []),
    chatContainers: {
      create: async ({ folder, place }) => {
        created.push({ folder, place })
        return { ok: false, code: 'conversation_start_failed', message: 'Docker is not running.' }
      },
      places: async () => [],
      entryOf: (id) => (id === entry.machine ? entry : null),
      start: async (id) => {
        started.push(id)
        entry.stopped = false
        return { ok: true }
      },
      chats: () => [
        {
          environmentId: 'env-ssh',
          place: null,
          stopped: entry.stopped,
          workspace: { id: 'ws-deploy', name: 'Deploy fix', folderPath: SSH_ROOT, agentIds: ['agent-1'] } as never,
          conversations: [],
          readAt: 1,
        },
      ],
    },
  })
  try {
    const tool = (name: string) => gateway.ownTools().find((each) => each.name === name)!
    const call = (name: string, args: Record<string, unknown>) =>
      tool(name).handler(args, script) as Promise<McpToolResult>
    const chat = 'env-ssh:ws-deploy'

    // An agent finds it where it looks for chats, by the address the tools take.
    const listed = await call('workspace.list', {})
    assert.deepEqual(body(listed).containerChats, [
      { chat, name: 'Deploy fix', place: null, stopped: true, agentIds: ['agent-1'] },
    ])

    // Looking at it while it rests starts nothing: it is at rest, and nothing is asked of it.
    const asked = machine.asked.length
    const waited = await call('conversation.wait', { chat, timeoutMs: 0 })
    assert.equal(body(waited).reached, 'idle', JSON.stringify(body(waited)))
    assert.equal(body(waited).state.phase, 'at_rest')
    const stopped = await call('conversation.interrupt', { chat })
    assert.equal(body(stopped).interrupted, false)
    assert.deepEqual(started, [])
    assert.equal(machine.asked.length, asked)

    // A message starts it first, as a message from a window does, and then goes.
    const sent = await call('conversation.send', { chat, message: 'Ship it.' })
    assert.equal(sent.isError, undefined, JSON.stringify(body(sent)))
    assert.deepEqual(started, ['build-box'])
    assert.ok(machine.asked.some((each) => each.method === 'conversation.send'))

    // A lifecycle call starts a rested container too.
    entry.stopped = true
    const settled = await call('conversation.settle', { chat })
    assert.equal(settled.isError, undefined, JSON.stringify(body(settled)))
    assert.deepEqual(started, ['build-box', 'build-box'])

    // A container belongs to its chat alone: no second chat is started in it.
    const second = await call('conversation.create', { environment: 'env-ssh', workspaceId: 'ws-deploy' })
    assert.equal(body(second).error.code, 'invalid_arguments')
    assert.ok(!machine.asked.some((each) => each.method === 'conversation.create'))

    // A fresh one is asked for through the same request as New chat's; under no project it clones nothing.
    const fresh = await call('conversation.create', { noProject: true, container: { place: { kind: 'local' } } })
    assert.equal(body(fresh).error.message, 'Docker is not running.')
    assert.deepEqual(created, [{ folder: null, place: { kind: 'local' } }])
  } finally {
    stopLater(async () => {
      await gateway.shutdown()
      await core.shutdown()
    })
  }
})
