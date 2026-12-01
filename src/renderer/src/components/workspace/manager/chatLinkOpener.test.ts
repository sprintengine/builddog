import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ChatLink } from '../../../../../shared/deep-link'
import {
  chatHereOfRows,
  openChatLink,
  redirectedChatLink,
  type ChatLinkOpenerDeps,
  type RemoteChatChoice,
} from './chatLinkOpener'

type Chat = { agents: Record<string, { name: string }> }

const HERE = 'env-here'
const MINI = 'env-mini'
const BOX = 'env-box'

function harness(
  chats: Record<string, Chat>,
  options: {
    holders?: Record<string, string>
    /** Chats whose view the registry refuses to put in this window. */
    refused?: string[]
    /** Other machines' chats a window here holds a view of, by address. */
    held?: string[]
    remote?: (RemoteChatChoice & { chatId: string })[]
    localEnvironmentId?: string | null
  } = {},
) {
  const calls: string[] = []
  const deps: ChatLinkOpenerDeps = {
    localEnvironmentId: options.localEnvironmentId === undefined ? HERE : options.localEnvironmentId,
    getChat: (chatId) => chats[chatId] ?? null,
    openHeld: (address, agentId) =>
      options.held?.includes(`${address.environmentId}:${address.chatId}`)
        ? (calls.push(`open held ${address.environmentId}:${address.chatId}${agentId ? ` on ${agentId}` : ''}`),
          Promise.resolve(true))
        : null,
    holderOf: (chatId) => options.holders?.[chatId] ?? null,
    remoteChats: (link) =>
      (options.remote ?? []).filter(
        (choice) =>
          choice.chatId === link.chatId && (link.environmentId === null || choice.environmentId === link.environmentId),
      ),
    windowId: 'primary',
    moveHere: (chatId, from) => void calls.push(`move ${chatId} from ${from ?? 'nowhere'}`),
    select: (chatId) => void calls.push(`select ${chatId}`),
    heldHere: (chatId) => Promise.resolve(!options.refused?.includes(chatId)),
    revealAgent: (chatId, agentId, name) => void calls.push(`reveal ${chatId}/${agentId} ${name}`),
    several: (places) => void calls.push(`several: ${places.join(', ')}`),
    notOnThisMachine: () => void calls.push('not on this machine'),
  }
  return { deps, calls }
}

const link = (environmentId: string | null, chatId: string, agentId: string | null = null): ChatLink => ({
  kind: 'chat',
  environmentId,
  chatId,
  agentId,
})

const remoteChoice = (
  environmentId: string | null,
  chatId: string,
  machineName: string,
  calls: string[],
  lands = true,
) => ({
  environmentId,
  chatId,
  machineName,
  open: () => {
    calls.push(`open ${chatId} on ${machineName}`)
    return Promise.resolve(lands)
  },
})

const chat: Chat = { agents: { 'agent-claude-1': { name: 'Otter' }, 'agent-codex-2': { name: 'Heron' } } }

test('a chat this window holds is selected, and nothing else happens', async () => {
  const { deps, calls } = harness({ ws1: chat }, { holders: { ws1: 'primary' } })
  assert.equal(await openChatLink(link(HERE, 'ws1'), deps), true)
  assert.deepEqual(calls, ['select ws1'])
})

test('the named agent of the chat comes forward after the chat is selected', async () => {
  const { deps, calls } = harness({ ws1: chat }, { holders: { ws1: 'primary' } })
  await openChatLink(link(HERE, 'ws1', 'agent-codex-2'), deps)
  assert.deepEqual(calls, ['select ws1', 'reveal ws1/agent-codex-2 Heron'])
})

test('an agent the chat no longer has still opens the chat', async () => {
  const { deps, calls } = harness({ ws1: chat }, { holders: { ws1: 'primary' } })
  assert.equal(await openChatLink(link(HERE, 'ws1', 'agent-gone'), deps), true)
  assert.deepEqual(calls, ['select ws1'])
})

test('a chat of this machine that is not here says so and selects nothing', async () => {
  const { deps, calls } = harness({ ws1: chat })
  assert.equal(await openChatLink(link(HERE, 'ws-elsewhere', 'agent-claude-1'), deps), false)
  assert.deepEqual(calls, ['not on this machine'])
})

test('a chat filed under a window that is not this one is moved here first', async () => {
  const { deps, calls } = harness({ ws1: chat, ws2: chat }, { holders: { ws1: 'detached-a' } })
  await openChatLink(link(HERE, 'ws1'), deps)
  await openChatLink(link(HERE, 'ws2'), deps)
  assert.deepEqual(calls, ['move ws1 from detached-a', 'select ws1', 'move ws2 from nowhere', 'select ws2'])
})

test("another environment's chat is never this machine's chat of the same id", async () => {
  const { deps, calls } = harness({ ws1: chat })
  assert.equal(await openChatLink(link(MINI, 'ws1'), deps), false)
  assert.deepEqual(calls, ['not on this machine'])
})

test("a paired machine's chat opens as its row does, by its address there", async () => {
  const calls: string[] = []
  const { deps } = harness(
    {},
    { remote: [remoteChoice(MINI, 'rw1', 'mac-mini', calls), remoteChoice(BOX, 'rw1', 'build-box', calls)] },
  )
  assert.equal(await openChatLink(link(BOX, 'rw1'), deps), true)
  assert.equal(
    await openChatLink(link(MINI, 'rw-gone'), { ...deps, notOnThisMachine: () => void calls.push('not here') }),
    false,
  )
  assert.deepEqual(calls, ['open rw1 on build-box', 'not here'])
})

test("another machine's chat has opened only once its view is in this window", async () => {
  const calls: string[] = []
  const { deps } = harness({}, { remote: [remoteChoice(MINI, 'rw1', 'mac-mini', calls, false)] })
  const said: string[] = []
  assert.equal(
    await openChatLink(link(MINI, 'rw1'), { ...deps, notOnThisMachine: () => void said.push('not here') }),
    false,
  )
  assert.deepEqual(calls, ['open rw1 on mac-mini'])
  assert.deepEqual(said, ['not here'], 'a refused open says so, as a chat not found does')
})

test("this computer's chat the registry did not open here is not opened", async () => {
  const { deps, calls } = harness({ ws1: chat }, { refused: ['ws1'] })
  assert.equal(await openChatLink(link(HERE, 'ws1', 'agent-claude-1'), deps), false)
  assert.deepEqual(calls, ['move ws1 from nowhere', 'select ws1', 'not on this machine'])
})

test('an old link that names no environment opens the one chat of that id any machine lists', async () => {
  const calls: string[] = []
  const here = harness(
    { ws1: chat },
    { holders: { ws1: 'primary' }, remote: [remoteChoice(MINI, 'rw1', 'mac-mini', calls)] },
  )
  assert.equal(await openChatLink(link(null, 'ws1'), here.deps), true)
  assert.equal(await openChatLink(link(null, 'rw1'), here.deps), true)
  assert.deepEqual(here.calls, ['select ws1'])
  assert.deepEqual(calls, ['open rw1 on mac-mini'])
})

test('an old link several machines list a chat for opens none and names them', async () => {
  const calls: string[] = []
  const { deps, calls: said } = harness(
    { ws1: chat },
    { remote: [remoteChoice(MINI, 'ws1', 'mac-mini', calls), remoteChoice(BOX, 'ws1', 'build-box', calls)] },
  )
  assert.equal(await openChatLink(link(null, 'ws1'), deps), false)
  assert.deepEqual(said, ['several: this computer, mac-mini, build-box'])
  assert.deepEqual(calls, [])
})

test('an old link no machine lists a chat for says so', async () => {
  const { deps, calls } = harness({ ws1: chat })
  assert.equal(await openChatLink(link(null, 'ws-gone'), deps), false)
  assert.deepEqual(calls, ['not on this machine'])
})

test("while this machine's id is not known, a link is read as one that names no environment", async () => {
  const { deps, calls } = harness({ ws1: chat }, { localEnvironmentId: null, holders: { ws1: 'primary' } })
  assert.equal(await openChatLink(link(HERE, 'ws1'), deps), true)
  assert.deepEqual(calls, ['select ws1'])
})

// This computer's chat is found as its own Studio lists it, as any other
// environment's is in its list: a record the list does not name is no chat to
// open, and a kind the rail does not draw is none either.
test("this computer's chat is the one its own Studio lists, with its listed agents and the window's terminal agents", async () => {
  const rows = [
    {
      route: 'local',
      workspaceId: 'w1',
      mode: 'standard',
      agents: [{ remoteAgentId: 'chat-agent', title: 'Art Shea' }],
    },
    { route: 'local', workspaceId: 'w-hidden', mode: 'automations', agents: [] },
    { route: 'ssh:build-box', workspaceId: 'w2', mode: 'standard', agents: [] },
  ] as unknown as Parameters<typeof chatHereOfRows>[0]
  const hidden = (mode: string) => mode === 'automations'
  assert.deepEqual(
    chatHereOfRows(rows, 'w1', {
      hidden,
      windowAgents: {
        term: { name: 'Shell agent', runtimeKind: 'terminal' },
        'chat-agent': { name: 'Stale name', runtimeKind: 'conversation' },
      },
    }),
    { agents: { term: { name: 'Shell agent' }, 'chat-agent': { name: 'Art Shea' } } },
  )
  assert.equal(chatHereOfRows(rows, 'w-hidden', { hidden }), null)
  // Another environment's chat of that id is not this computer's.
  assert.equal(chatHereOfRows(rows, 'w2', { hidden }), null)
  assert.equal(chatHereOfRows(rows, 'w-gone', { hidden }), null)
})

test("another machine's chat a window here holds opens from the link while its machine is away", async () => {
  // Its machine lists nothing now (offline after a restart): its rows are empty.
  const { deps, calls } = harness({}, { held: [`${MINI}:rw1`] })
  assert.equal(await openChatLink(link(MINI, 'rw1', 'agent-2'), deps), true)
  assert.deepEqual(calls, [`open held ${MINI}:rw1 on agent-2`])
})

test('a link naming a record format 10 let go of goes to where its chat went', () => {
  const converted = [
    { oldId: 'ssh-copy', route: 'ssh:box1', chatId: 'ssh-copy', address: null, here: false, release: null },
    { oldId: 'attached', route: 'tailnet:pair-1', chatId: 'remote-1', address: null, here: false, release: null },
    { oldId: 'wsl-term', route: 'wsl:Ubuntu', chatId: 'wsl-term', address: null, here: true, release: null },
  ]
  const ids = {
    local: HERE,
    ofRoute: (route: string) =>
      ({ 'ssh:box1': BOX, 'tailnet:pair-1': MINI, 'wsl:Ubuntu': 'env-ubuntu' })[route] ?? null,
  }
  const link = (environmentId: string | null, chatId: string): ChatLink => ({
    kind: 'chat',
    environmentId,
    chatId,
    agentId: 'a1',
  })
  // Copied before 3a (no environment), or by this machine's id: the SSH chat on its machine.
  assert.deepEqual(redirectedChatLink(link(null, 'ssh-copy'), converted, ids), link(BOX, 'ssh-copy'))
  assert.deepEqual(redirectedChatLink(link(HERE, 'ssh-copy'), converted, ids), link(BOX, 'ssh-copy'))
  // A paired chat an attached record stood for, under its id there.
  assert.deepEqual(redirectedChatLink(link(null, 'attached'), converted, ids), link(MINI, 'remote-1'))
  // A WSL terminal chat that is this computer's now opens here.
  assert.deepEqual(redirectedChatLink(link('env-ubuntu', 'wsl-term'), converted, ids), link(HERE, 'wsl-term'))
  // Every other link is as it was.
  const other = link(BOX, 'ssh-copy')
  assert.equal(redirectedChatLink(other, converted, ids), other)
  const local = link(HERE, 'mine')
  assert.equal(redirectedChatLink(local, converted, ids), local)
  // A machine that has not said its id: matched by the chat's id there alone.
  assert.deepEqual(
    redirectedChatLink(link(null, 'ssh-copy'), converted, { local: HERE, ofRoute: () => null }),
    link(null, 'ssh-copy'),
  )
})
