import assert from 'node:assert/strict'

import { test } from 'vitest'

import { StudioError, type StudioClient } from '../../../packages/client-runtime/src/public'
import type { EnvironmentClients } from '../../shared/environment-clients'
import { agentRouteOf, chatEnvironments, environmentCommand, environmentPage } from './environment-chat-calls'

// The desktop's own callers (the gateway's conversation tools) acting on a
// chat an SSH machine holds: the same protocol method a window sends, on this
// desktop's client of that machine, never this core's runtime; a machine it
// cannot reach answered in words; this core's own chats untouched.

const ROUTE = 'ssh:build-box'
const KEY = { workspaceId: 'w1', agentId: 'a1', workspaceRoot: 'ssh://build-box/home/dev/repo' }

function machine(answer: (method: string, params: Record<string, unknown>) => unknown) {
  const asked: Array<{ method: string; params: Record<string, unknown> }> = []
  const client = {
    async request(method: string, params: Record<string, unknown>) {
      asked.push({ method, params })
      return answer(method, params)
    },
    conversations: {
      async loadEarlier(ref: unknown, before: number, turns: number) {
        asked.push({ method: 'conversation.loadEarlier', params: { ref, before, turns } })
        return { ok: true, page: { events: [{ seq: 1 }], hasMore: false, beforeCursor: null } }
      },
    },
  } as unknown as StudioClient
  const clients: EnvironmentClients = {
    clientFor: async (route) =>
      route === ROUTE
        ? { ok: true, client, name: 'build-box' }
        : { ok: false, code: 'unavailable', message: 'other-box is not connected.' },
    onConnected: () => () => undefined,
  }
  return { clients, asked }
}

test("send, interrupt and an approval's answer go to the machine as the method a window sends, under the same command id", async () => {
  const { clients, asked } = machine(() => ({ notice: 'queued' }))
  const sent = await environmentCommand(clients, ROUTE, KEY, 'cmd-1', { kind: 'send', message: 'hello' } as never)
  assert.deepEqual(sent, { ok: true, notice: 'queued' })
  await environmentCommand(clients, ROUTE, KEY, 'cmd-2', { kind: 'interrupt' } as never)
  await environmentCommand(clients, ROUTE, KEY, 'cmd-3', {
    kind: 'resolveApproval',
    requestId: 'r1',
    decision: 'once',
  } as never)
  assert.deepEqual(
    asked.map((entry) => [entry.method, entry.params.commandId]),
    [
      ['conversation.send', 'cmd-1'],
      ['conversation.interrupt', 'cmd-2'],
      ['conversation.resolveApproval', 'cmd-3'],
    ],
  )
  assert.equal(asked[0]?.params.message, 'hello')
  assert.deepEqual(asked[0]?.params.key, KEY)
})

test('a read pages the transcript there', async () => {
  const { clients, asked } = machine(() => ({}))
  const page = await environmentPage(clients, ROUTE, KEY, { turns: 5 })
  assert.ok(page.ok)
  assert.deepEqual(page.events, [{ seq: 1 }])
  assert.equal(asked[0]?.method, 'conversation.loadEarlier')
})

test('a machine that cannot be reached, or refuses, is answered in words', async () => {
  const { clients } = machine(() => {
    throw new StudioError('not_found', 'No such chat.')
  })
  const away = await environmentCommand(clients, 'ssh:other-box', KEY, 'c', { kind: 'interrupt' } as never)
  assert.deepEqual(away, { ok: false, code: 'unavailable', message: 'other-box is not connected.' })
  const refused = await environmentCommand(clients, ROUTE, KEY, 'c', { kind: 'interrupt' } as never)
  assert.ok(!refused.ok && refused.message?.startsWith('build-box: '))
  const unread = await environmentPage(null, ROUTE, KEY, { turns: 5 })
  assert.ok(!unread.ok)
})

test("a chat is placed on the machine its address names; this core's own is here", async () => {
  const { clients } = machine(() => ({}))
  const environments = chatEnvironments({
    clients,
    ownEnvironmentId: () => 'env-here',
    routesOf: async (id) => (id === 'env-ssh' ? [ROUTE] : []),
  })
  assert.deepEqual(await environments.place({ environmentId: 'env-ssh', chatId: 'w9' }), {
    ok: true,
    route: ROUTE,
    workspaceId: 'w9',
  })
  assert.deepEqual(await environments.place({ environmentId: null, chatId: 'w1' }), {
    ok: true,
    route: null,
    workspaceId: 'w1',
  })
  assert.deepEqual(await environments.place({ environmentId: 'env-here', chatId: 'w-local' }), {
    ok: true,
    route: null,
    workspaceId: 'w-local',
  })
  const unknown = await environments.place({ environmentId: 'env-gone', chatId: 'w1' })
  assert.ok(!unknown.ok && unknown.code === 'unknown_environment')
})

test("a chat started on a machine is that machine's conversation.create, answered as this core's launch answers", async () => {
  const { clients, asked } = machine(() => ({
    conversation: {
      workspaceId: 'w1',
      agentId: 'new',
      sessionId: 's1',
      name: 'Chat',
      cli: 'claude-code',
      providerId: 'claude',
      modelId: 'm',
    },
  }))
  const environments = chatEnvironments({
    clients,
    ownEnvironmentId: () => 'env-here',
    routesOf: null,
  })
  const there = await environments.launch(ROUTE, {
    workspaceId: 'w1',
    newChat: true,
    prompt: 'Go',
    cli: 'claude-code',
    launchCommandId: 'L1',
  })
  assert.ok(there.ok && there.agentId === 'new' && there.sessionId === 's1')
  assert.equal(asked[0]?.method, 'conversation.create')
  assert.deepEqual(asked[0]?.params, {
    commandId: 'L1',
    workspaceId: 'w1',
    newChat: true,
    cli: 'claude-code',
    prompt: 'Go',
  })
  const away = await environments.launch('ssh:other-box', { noProject: true })
  assert.ok(!away.ok && away.code === 'unavailable')
})

// A paired desktop's chat: the same calls, on this computer's pairing with
// that desktop. Its Studio here is a stand-in; no real second desktop answers.

const PAIRED = 'tailnet:conn-1'

function pairedDesktop(answer: (method: string, params: Record<string, unknown>) => unknown) {
  const asked: Array<{ method: string; params: Record<string, unknown> }> = []
  const client = {
    async request(method: string, params: Record<string, unknown>) {
      asked.push({ method, params })
      return answer(method, params)
    },
    conversations: {
      async loadEarlier(ref: Record<string, unknown>) {
        asked.push({ method: 'conversation.loadEarlier', params: { ref } })
        return { ok: false, code: 'scope_required', message: 'This app\'s grant does not include "conversation:read".' }
      },
    },
  } as unknown as StudioClient
  const clients: EnvironmentClients = {
    clientFor: async () => ({ ok: true, client, name: 'mac-mini' }),
    onConnected: () => () => undefined,
  }
  return { clients, asked }
}

test("a paired desktop's chat is named by its chat and agent alone, never by a folder", async () => {
  const { clients, asked } = pairedDesktop(() => ({}))
  const key = { workspaceId: 'w1', agentId: 'a1', workspaceRoot: '' }
  const sent = await environmentCommand(
    clients,
    PAIRED,
    key,
    'cmd-1',
    { kind: 'send', message: 'hello' } as never,
    'auto',
  )
  assert.deepEqual(sent, { ok: true })
  assert.deepEqual(asked[0]?.params.key, { workspaceId: 'w1', agentId: 'a1' })
  // The calling agent's limit goes with it, as it does to an SSH machine.
  assert.equal(asked[0]?.params.limit, 'auto')
  await environmentPage(clients, PAIRED, key, { turns: 5 })
  assert.deepEqual(asked[1]?.params.ref, { workspaceId: 'w1', agentId: 'a1' })
})

test('a strict limit goes only to a machine that says it holds one', async () => {
  const { clients, asked } = pairedDesktop(() => ({ conversation: { workspaceId: 'w2', agentId: 'a1' } }))
  const wanted: Array<string | null | undefined> = []
  const watched: EnvironmentClients = {
    ...clients,
    clientFor: (route, capability) => (wanted.push(capability), clients.clientFor(route, capability)),
  }
  const key = { workspaceId: 'w1', agentId: 'a1', workspaceRoot: '' }
  await environmentCommand(watched, PAIRED, key, 'c', { kind: 'send', message: 'x' } as never, 'auto', true)
  assert.deepEqual(wanted, ['strict-caller-limit'])
  assert.deepEqual([asked[0]?.params.limit, asked[0]?.params.strictLimit], ['auto', true])

  const environments = chatEnvironments({ clients: watched, ownEnvironmentId: () => 'own', routesOf: null })
  await environments.launch(PAIRED, { workspaceId: 'w1', prompt: 'Go.', limit: 'auto', strictLimit: true })
  assert.equal(wanted[1], 'strict-caller-limit')
  assert.equal(asked[1]?.params.limit, 'auto')
  // The create itself has no such member.
  assert.equal(asked[1]?.params.strictLimit, undefined)
})

test('what a pairing was not granted is refused in words that say whose grant it is', async () => {
  const { clients } = pairedDesktop(() => {
    throw new StudioError('scope_required', 'This app\'s grant does not include "conversation:operate".')
  })
  const key = { workspaceId: 'w1', agentId: 'a1', workspaceRoot: '' }
  const refused = await environmentCommand(clients, PAIRED, key, 'c', { kind: 'send', message: 'x' } as never)
  assert.ok(!refused.ok)
  assert.equal(refused.code, 'scope_required')
  assert.match(
    refused.message ?? '',
    /^mac-mini doesn't let this computer do that\..*conversation:operate.*Settings › Remote access on mac-mini/u,
  )
  const unread = await environmentPage(clients, PAIRED, key, { turns: 5 })
  assert.ok(!unread.ok && /mac-mini doesn't let this computer do that/u.test(unread.message))
  // The same refusal from an SSH machine, which holds no grant, is left in that machine's words.
  const { clients: ssh } = machine(() => {
    throw new StudioError('scope_required', 'Refused.')
  })
  const plain = await environmentCommand(ssh, ROUTE, KEY, 'c', { kind: 'interrupt' } as never)
  assert.equal(!plain.ok && plain.message, 'build-box: Refused.')
})

test('a chat is placed on a paired desktop by its pairing; an owner connection is taken first, and a guest device is not relayed', async () => {
  const { clients } = pairedDesktop(() => ({}))
  const environments = chatEnvironments({
    clients,
    ownEnvironmentId: () => 'env-here',
    startedByAnother: (caller) => caller?.metadata.agentId === 'guests-agent',
    routesOf: async (id) =>
      id === 'env-paired'
        ? [PAIRED]
        : id === 'env-both'
          ? [PAIRED, ROUTE]
          : id === 'env-carried'
            ? ['relay:conn-1.env-carried']
            : [],
  })
  assert.deepEqual(await environments.place({ environmentId: 'env-paired', chatId: 'w1' }), {
    ok: true,
    route: PAIRED,
    workspaceId: 'w1',
  })
  assert.deepEqual(await environments.place({ environmentId: 'env-both', chatId: 'w1' }), {
    ok: true,
    route: ROUTE,
    workspaceId: 'w1',
  })
  const carried = await environments.place({ environmentId: 'env-carried', chatId: 'w1' })
  assert.ok(
    !carried.ok && carried.code === 'unavailable' && /container that a paired desktop made/u.test(carried.message),
  )
  const guest = await environments.place(
    { environmentId: 'env-paired', chatId: 'w1' },
    { metadata: { kind: 'remote-tailnet', deviceId: 'dev-1' } },
  )
  assert.ok(!guest.ok && guest.code === 'tailnet_local_only')
  // The owner's own device is held to what the owner is.
  const owners = await environments.place(
    { environmentId: 'env-paired', chatId: 'w1' },
    { metadata: { kind: 'remote-tailnet', deviceId: 'dev-2', ownersDevice: true } },
  )
  assert.ok(owners.ok)
  // An agent in a chat that a paired device or app started here is not carried
  // to a paired desktop, which never granted whoever asked it. An SSH machine,
  // which the owner connection reaches, is as it was.
  const guestsAgent = { metadata: { kind: 'studio-agent' as const, agentId: 'guests-agent' } }
  const carriedAgent = await environments.place({ environmentId: 'env-paired', chatId: 'w1' }, guestsAgent)
  assert.ok(!carriedAgent.ok && carriedAgent.code === 'tailnet_local_only')
  assert.ok((await environments.place({ environmentId: 'env-both', chatId: 'w1' }, guestsAgent)).ok)
  assert.equal(agentRouteOf([]), null)
})

test('a thread is made in a folder there under the id that it is listed by, and a lost answer says so', async () => {
  let lost = false
  const { clients, asked } = machine(() => {
    if (lost) throw new Error('The connection was lost.')
    return { conversation: { workspaceId: 'w1', agentId: 'agent-a', name: 'Fix tax' } }
  })
  const environments = chatEnvironments({ clients, ownEnvironmentId: () => 'env-here', routesOf: null })
  const request = { folder: '/home/dev/shop', agentId: 'agent-a', name: 'Fix tax', launchCommandId: 'L1' } as const
  assert.ok((await environments.launch(ROUTE, request)).ok)
  assert.deepEqual(asked[0]?.params, {
    commandId: 'L1',
    folder: '/home/dev/shop',
    agentId: 'agent-a',
    name: 'Fix tax',
  })
  lost = true
  const unanswered = await environments.launch(ROUTE, request)
  assert.ok(!unanswered.ok && 'lost' in unanswered)
  const sent = await environmentCommand(clients, ROUTE, KEY, 'c', { kind: 'send', message: 'x' } as never)
  assert.ok(!sent.ok && sent.lost)
  // A refusal is an answer.
  const refusing = machine(() => {
    throw new StudioError('conflict', 'That chat is settled.')
  })
  const refused = await environmentCommand(refusing.clients, ROUTE, KEY, 'c', { kind: 'send', message: 'x' } as never)
  assert.ok(!refused.ok && refused.lost === undefined)
})
