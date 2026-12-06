import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import type {
  StudioLocalServer,
  StudioLocalServersMethodMap,
  TailnetShareResult,
  TailnetShareStatus,
} from '../../../packages/studio-protocol/src/public'
import type { StudioLocalServers } from '../local-servers/local-server-domain'
import type { StudioTailnetDomain } from './studio-tailnet'
import { connectLineClient, hello, OWNER_TOKEN, pairFakeClient, startTestServer } from './studio-rpc.test-helper'

// `localServers.share` over the socket: a server that a chat linked, on this
// machine's loopback only, published on the tailnet for a person who views
// the chat from a paired machine. It is reached by `conversation:operate`,
// so a paired connection that drives the chat may ask for it. It names the
// server by its chat and id, so a port that no chat linked cannot be
// published through it. `tailnet.share`, which takes any port, stays with
// BuildDog's own desktop windows (studio-tailnet.test.ts holds the window's
// own path); here it is still refused to everyone else, a linked port
// included.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const CONVERSATION = { workspaceId: 'ws-1', agentId: 'agent-1' }

function linked(overrides: Partial<StudioLocalServer>): StudioLocalServer {
  return {
    id: 'srv-1',
    agentId: 'agent-1',
    url: 'http://localhost:5173/',
    title: 'Web',
    port: 5173,
    state: 'running',
    linkedAt: 1,
    stateAt: 2,
    ...overrides,
  }
}

const SERVERS = [
  linked({}),
  linked({ id: 'srv-shared', url: 'http://127.0.0.1:6006/', port: 6006, title: 'Storybook' }),
  linked({ id: 'srv-reachable', url: 'http://mac-mini.example.ts.net:8080/', port: 8080 }),
  // Loopback, but not what Serve's http://localhost:<port> would reach.
  linked({ id: 'srv-other-loopback', url: 'http://127.0.0.2:3000/', port: 3000 }),
  linked({ id: 'srv-https', url: 'https://localhost:5174/', port: 5174 }),
  linked({ id: 'srv-named', url: 'http://app.localhost:3001/', port: 3001 }),
]

function localServers(): StudioLocalServers {
  return {
    list: async (target): Promise<StudioLocalServersMethodMap['localServers.list']['result']> => ({
      workspaces: {},
      conversations: (target.conversations ?? [])
        .filter((key) => key.workspaceId === 'ws-1' && key.agentId === 'agent-1')
        .map((key) => ({ ...key, servers: SERVERS })),
    }),
    run: async () => ({ ok: true }),
    stop: async () => ({ ok: true, stopped: true }),
    remove: async () => ({ removed: false }),
    onChanged: () => () => undefined,
  }
}

const UP: TailnetShareStatus = {
  available: true,
  dnsName: 'mac-mini.example.ts.net',
  shares: [{ localPort: 6006, servePort: 8443, url: 'https://mac-mini.example.ts.net:8443/' }],
  ladderFull: false,
}

/** The tailnet domain's share and shares; the rest is never asked here. */
function tailnet(answer: (localPort: number) => TailnetShareResult = () => ({ ok: true, share: null, status: UP })) {
  const shared: number[] = []
  const domain = {
    shares: async () => UP,
    share: async (localPort: number) => {
      shared.push(localPort)
      return answer(localPort)
    },
    onChanged: () => () => undefined,
    mesh: { onChanged: () => () => undefined },
  } as unknown as StudioTailnetDomain
  return { domain, shared }
}

async function serve(input: { localServers?: StudioLocalServers; tailnet?: StudioTailnetDomain }) {
  const started = await startTestServer(input)
  cleanups.push(() => started.dispose())
  return started
}

async function client(path: string, token: string) {
  const line = await connectLineClient(path)
  cleanups.push(() => line.close())
  line.send(hello({ token }))
  const welcome = await line.next((frame) => frame.t === 'welcome')
  let sequence = 0
  return {
    capabilities: welcome.t === 'welcome' ? welcome.capabilities : [],
    async request(method: string, params: Record<string, unknown>) {
      const id = `c${++sequence}`
      line.send({ t: 'req', id, method, params })
      const frame = await line.next((answer) => answer.t === 'res' && answer.id === id)
      return frame as unknown as { ok: boolean; result?: unknown; error?: { code: string; message: string } }
    },
  }
}

const SHARED = (localPort: number): TailnetShareResult => ({
  ok: true,
  share: { localPort, servePort: 8444, url: 'https://mac-mini.example.ts.net:8444/' },
  status: UP,
})

test('the capability is offered only by a BuildDog that has both its local servers and its tailnet', async () => {
  for (const [input, offered] of [
    [{ localServers: localServers(), tailnet: tailnet().domain }, true],
    [{ localServers: localServers() }, false],
    [{ tailnet: tailnet().domain }, false],
  ] as const) {
    const started = await serve(input)
    const owner = await client(started.path, OWNER_TOKEN)
    assert.equal(owner.capabilities.includes('local-server-share'), offered)
    if (!offered) {
      const refused = await owner.request('localServers.share', { conversation: CONVERSATION, id: 'srv-1' })
      assert.equal(refused.error?.code, 'unavailable')
    }
  }
})

test('a paired connection that drives the chat publishes a linked server and gets its link', async () => {
  const share = tailnet(SHARED)
  const started = await serve({ localServers: localServers(), tailnet: share.domain })
  const paired = await client(started.path, pairFakeClient(started.auth, 'mac', ['conversation:operate']))
  const answer = await paired.request('localServers.share', { conversation: CONVERSATION, id: 'srv-1' })
  assert.deepEqual(answer.result, { url: 'https://mac-mini.example.ts.net:8444/', shared: true, localPort: 5173 })
  assert.deepEqual(share.shared, [5173])
  // Audited as a change: who asked, for which chat, which server, and the port it published.
  const audited = started.audit.filter((entry) => entry.tool === 'localServers.share')
  assert.deepEqual(
    audited.map(({ workspaceId, agentId, serverId, localPort, ok }) => ({
      workspaceId,
      agentId,
      serverId,
      localPort,
      ok,
    })),
    [{ ...CONVERSATION, serverId: 'srv-1', localPort: 5173, ok: true }],
  )
})

test('a port that is already shared is answered with its link and not shared again', async () => {
  const share = tailnet(SHARED)
  const started = await serve({ localServers: localServers(), tailnet: share.domain })
  const owner = await client(started.path, OWNER_TOKEN)
  const answer = await owner.request('localServers.share', { conversation: CONVERSATION, id: 'srv-shared' })
  assert.deepEqual(answer.result, { url: 'https://mac-mini.example.ts.net:8443/', shared: false, localPort: 6006 })
  assert.deepEqual(share.shared, [])
})

test('a server the chat did not link, or one that is reached without a share, is refused and nothing is published', async () => {
  const share = tailnet(SHARED)
  const started = await serve({ localServers: localServers(), tailnet: share.domain })
  const paired = await client(started.path, pairFakeClient(started.auth, 'mac', ['conversation:operate']))
  const unlinked = await paired.request('localServers.share', { conversation: CONVERSATION, id: 'srv-9' })
  assert.equal(unlinked.error?.code, 'not_found')
  const otherChat = await paired.request('localServers.share', {
    conversation: { workspaceId: 'ws-1', agentId: 'agent-2' },
    id: 'srv-1',
  })
  assert.equal(otherChat.error?.code, 'not_found')
  const reachable = await paired.request('localServers.share', { conversation: CONVERSATION, id: 'srv-reachable' })
  assert.equal(reachable.error?.code, 'invalid_params')
  // Serve would reach whatever answers http://localhost on the port, which is
  // not this server: another 127.x address, an https server, a *.localhost name.
  for (const id of ['srv-other-loopback', 'srv-https', 'srv-named']) {
    const refused = await paired.request('localServers.share', { conversation: CONVERSATION, id })
    assert.deepEqual([id, refused.error?.code], [id, 'invalid_params'])
  }
  // A port is not something it takes: only a linked server's id.
  const byPort = await paired.request('localServers.share', { conversation: CONVERSATION, localPort: 22 })
  assert.equal(byPort.error?.code, 'invalid_params')
  assert.deepEqual(share.shared, [])
})

test('a paired connection that only reads the chat is refused', async () => {
  const share = tailnet(SHARED)
  const started = await serve({ localServers: localServers(), tailnet: share.domain })
  const reader = await client(started.path, pairFakeClient(started.auth, 'phone', ['conversation:read']))
  const refused = await reader.request('localServers.share', { conversation: CONVERSATION, id: 'srv-1' })
  assert.equal(refused.error?.code, 'scope_required')
  assert.deepEqual(share.shared, [])
  // A refusal is audited too, with the chat and the server it named, and no port.
  const audited = started.audit.find((entry) => entry.tool === 'localServers.share')
  assert.deepEqual(
    audited && {
      workspaceId: audited.workspaceId,
      serverId: audited.serverId,
      localPort: audited.localPort,
      code: audited.code,
    },
    { workspaceId: 'ws-1', serverId: 'srv-1', localPort: undefined, code: 'scope_required' },
  )
})

test('when Tailscale cannot publish, its own words come back', async () => {
  const share = tailnet(() => ({ ok: false, message: 'Tailscale is not running on this machine.', status: UP }))
  const started = await serve({ localServers: localServers(), tailnet: share.domain })
  const owner = await client(started.path, OWNER_TOKEN)
  const refused = await owner.request('localServers.share', { conversation: CONVERSATION, id: 'srv-1' })
  assert.deepEqual(refused.error && { code: refused.error.code, message: refused.error.message }, {
    code: 'unavailable',
    message: 'Tailscale is not running on this machine.',
  })
})

test('tailnet.share is unchanged: still refused to the owner socket and to a paired app, even for a linked port', async () => {
  const share = tailnet(SHARED)
  const started = await serve({ localServers: localServers(), tailnet: share.domain })
  const owner = await client(started.path, OWNER_TOKEN)
  const paired = await client(
    started.path,
    pairFakeClient(started.auth, 'mac', ['conversation:operate', 'settings:write', 'workspaces:operate']),
  )
  for (const caller of [owner, paired]) {
    const refused = await caller.request('tailnet.share', { commandId: 't1', localPort: 5173 })
    assert.equal(refused.error?.code, 'owner_required')
  }
  assert.deepEqual(share.shared, [])
})
