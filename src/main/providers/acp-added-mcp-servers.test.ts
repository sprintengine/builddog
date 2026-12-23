// The MCP servers that a person adds for every project reach every ACP agent.
// One that the agent cannot take is left out of the chat, which starts all the
// same, and the chat's MCP card is told why. A stand-in agent records what it
// was handed; no server is started.

import { spawn } from 'node:child_process'
import { beforeEach, expect, test, vi } from 'vitest'

import type { ConversationEvent, ConversationMcpServer } from '../../shared/conversation-runtime'
import { clearMcpServerStatus, mcpServerStatusFor } from '../mcp-server-status/registry'
import { withReportedStatus } from '../workspace-skills-service'
import { ACP_PROFILES, createAcpConversationProvider, type AcpProfile } from './acp-conversation-provider'
import type { MockAdapterSessionInput } from './conversation-provider-adapter'

// REFUSES: a server name that it will not open a session with, as an error;
// HANGS: one that it never answers for; SIGNED_OUT: it opens no session at all.
const agent = `
const { createInterface } = require('node:readline');
const told = [];
const send = (value) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...value }) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line), p = m.params || {};
  if (m.method === 'initialize') return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: process.env.HTTP === '1' } }, authMethods: [] } });
  if (m.method === 'session/new' || m.method === 'session/load') {
    const names = p.mcpServers.map((server) => server.name);
    if (process.env.SIGNED_OUT) return send({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
    if (process.env.REFUSES === 'all' || names.includes(process.env.REFUSES)) return send({ id: m.id, error: { code: -32603, message: 'Internal error' } });
    if (names.includes(process.env.HANGS)) return;
    told.push({ method: m.method, mcpServers: p.mcpServers });
    return send({ id: m.id, result: m.method === 'session/load' ? {} : { sessionId: 'native' } });
  }
  if (m.method === 'session/prompt') {
    send({ method: 'session/update', params: { sessionId: p.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: JSON.stringify(told) } } } });
    return send({ id: m.id, result: { stopReason: 'end_turn' } });
  }
  if (m.id !== undefined) send({ id: m.id, result: {} });
});
`

const stdio = (id: string, extra: Partial<ConversationMcpServer> = {}): ConversationMcpServer => ({
  id,
  name: id,
  transport: 'stdio',
  command: 'npx',
  args: [id],
  addedByPerson: true,
  ...extra,
})
const http = (id: string, extra: Partial<ConversationMcpServer> = {}): ConversationMcpServer => ({
  id,
  name: id,
  transport: 'http',
  url: `https://${id}.example.com/mcp`,
  addedByPerson: true,
  ...extra,
})

type Told = Array<{ method: string; mcpServers: Array<Record<string, unknown> & { name: string }> }>

function chat(
  options: {
    profile?: AcpProfile
    added?: ConversationMcpServer[]
    picked?: ConversationMcpServer[]
    env?: Record<string, string>
    startupTimeoutMs?: number
    cancelGraceMs?: number
    sideChannel?: AcpProfile['sideChannel']
  } = {},
) {
  const profile = options.profile ?? { ...ACP_PROFILES[1]!, sideChannel: undefined }
  const spawned: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = []
  const servers = { added: options.added ?? [] }
  const provider = createAcpConversationProvider(
    { ...profile, authenticate: undefined, sideChannel: options.sideChannel },
    {
      detect: async () => `/usr/local/bin/${profile.cli}`,
      buildEnv: async () => ({ PATH: process.env.PATH, ...options.env }),
      resolveStudioMcpServer: async () => ({ ...stdio('builddog'), addedByPerson: undefined }),
      addedMcpServers: () => servers.added,
      spawnChild: ((_file: string, args: string[], launch: { env: NodeJS.ProcessEnv }) => {
        spawned.push({ args, env: launch.env })
        return spawn(process.execPath, ['-e', agent], { stdio: ['pipe', 'pipe', 'pipe'], env: launch.env })
      }) as unknown as typeof spawn,
      startupTimeoutMs: options.startupTimeoutMs ?? 5_000,
      ...(options.cancelGraceMs ? { cancelGraceMs: options.cancelGraceMs } : {}),
    },
  )
  const input: MockAdapterSessionInput = {
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: profile.id,
    modelId: 'default',
    workspaceRoot: process.cwd(),
    mcpServers: options.picked ?? [],
  }
  return {
    provider,
    spawned,
    servers,
    start: async () => provider.startSession(input),
    /** What this child was told, oldest first. */
    told: async (): Promise<Told> => {
      let text = ''
      const turn = { ...input, turnId: 'turn', requestId: 'request', message: 'report' }
      for await (const event of (await provider.sendTurn(turn)) as AsyncIterable<ConversationEvent>)
        if (event.type === 'content_delta') text += String(event.payload?.text ?? '')
      return JSON.parse(text) as Told
    },
    /** The added servers as the chat's MCP card lists them. */
    card: () =>
      withReportedStatus([], mcpServerStatusFor(profile.cli, process.cwd())).map(({ id, status, error }) => ({
        id,
        ...(status ? { status } : {}),
        ...(error ? { error } : {}),
      })),
  }
}

const names = (told: Told) => told.at(-1)!.mcpServers.map((server) => server.name)

beforeEach(() => clearMcpServerStatus())

for (const profile of ACP_PROFILES)
  test(`a ${profile.displayName} chat is handed the person's servers after the gateway and the chat's own`, async () => {
    const c = chat({
      profile,
      picked: [stdio('picked')],
      added: [stdio('picked', { command: 'other' }), stdio('mine'), stdio('builddog', { command: 'other' })],
    })
    try {
      await c.start()
      const told = await c.told()
      expect(names(told)).toEqual(['builddog', 'picked', 'mine'])
      expect(told[0]!.mcpServers.map((server) => server.command)).toEqual(['npx', 'npx', 'npx'])
      // ACP does not say whether a server connected, and the card claims nothing.
      expect(c.card()).toEqual([{ id: 'picked' }, { id: 'mine' }])
    } finally {
      c.provider.disposeAll?.()
    }
  })

test("a server's keys reach the agent in the protocol only, with the person's own references filled in", async () => {
  const c = chat({
    env: { HTTP: '1', PEAR_TOKEN: 'from-the-shell' },
    added: [
      http('linear', { headers: { Authorization: 'Bearer ${PEAR_TOKEN}' } }),
      stdio('mine', { env: { KEY: 'written-down', OTHER: '${UNSET_PEAR:-spare}', LOST: '${UNSET_PEAR}' } }),
      stdio('extension', { addedByPerson: undefined, env: { KEY: '${PEAR_TOKEN}' } }),
    ],
  })
  try {
    await c.start()
    const [, linear, mine, extension] = (await c.told())[0]!.mcpServers
    expect(linear!.headers).toEqual([{ name: 'Authorization', value: 'Bearer from-the-shell' }])
    expect(mine!.env).toEqual([
      { name: 'KEY', value: 'written-down' },
      { name: 'OTHER', value: 'spare' },
      { name: 'LOST', value: '${UNSET_PEAR}' },
    ])
    expect(extension!.env).toEqual([{ name: 'KEY', value: '${PEAR_TOKEN}' }])
    expect(JSON.stringify(c.spawned)).not.toContain('written-down')
    expect(JSON.stringify(c.card())).not.toMatch(/written-down|from-the-shell/)
  } finally {
    c.provider.disposeAll?.()
  }
})

test('a server that the agent has no way to connect to is left out, and the card says why', async () => {
  const c = chat({ picked: [http('picked')], added: [http('linear'), stdio('mine')] })
  try {
    await c.start()
    expect(names(await c.told())).toEqual(['builddog', 'mine'])
    const error = "OpenCode can't connect to HTTP servers, so this chat runs without this one."
    expect(c.card()).toEqual([
      { id: 'picked', status: 'failed', error },
      { id: 'linear', status: 'failed', error },
      { id: 'mine' },
    ])
    expect(c.spawned).toHaveLength(1)
  } finally {
    c.provider.disposeAll?.()
  }
})

for (const how of ['REFUSES', 'HANGS'])
  test(`a chat whose agent ${how === 'HANGS' ? 'never opens' : 'refuses'} a session with a server starts without the servers`, async () => {
    const c = chat({ env: { [how]: 'broken' }, added: [stdio('broken'), stdio('mine')], startupTimeoutMs: 1_500 })
    try {
      await c.start()
      expect(names(await c.told())).toEqual(['builddog'])
      expect(c.spawned).toHaveLength(2)
      expect(c.card().map(({ id, status }) => [id, status])).toEqual([
        ['broken', 'failed'],
        ['mine', 'failed'],
      ])
      expect(c.card()[0]!.error).toContain('it runs without them')
      // The next turn does not try them again; once they change, it does.
      await c.told()
      expect(c.spawned).toHaveLength(2)
      c.servers.added = [stdio('mine')]
      expect(names(await c.told())).toEqual(['builddog', 'mine'])
      expect(c.card()).toEqual([{ id: 'mine' }])
    } finally {
      c.provider.disposeAll?.()
    }
  })

test('a start that fails for another reason says that reason, and blames no server', async () => {
  const signedOut = chat({ env: { SIGNED_OUT: '1' }, added: [stdio('mine')] })
  await expect(signedOut.start()).rejects.toThrow('Authentication required')
  expect(signedOut.spawned).toHaveLength(1)
  const broken = chat({ env: { REFUSES: 'all' }, added: [stdio('mine')] })
  await expect(broken.start()).rejects.toThrow('Internal error')
  expect(broken.spawned).toHaveLength(2)
  expect(broken.card()).toEqual([])
})

test('a server switched off or on while the chat runs is gone or there at its next turn, in the same session', async () => {
  const c = chat({ added: [stdio('mine'), stdio('other')] })
  try {
    await c.start()
    expect(names(await c.told())).toEqual(['builddog', 'mine', 'other'])
    expect(c.spawned).toHaveLength(1)
    c.servers.added = [stdio('other')]
    const told = await c.told()
    expect(told.map((entry) => entry.method)).toEqual(['session/load'])
    expect(names(told)).toEqual(['builddog', 'other'])
    expect(c.card()).toEqual([{ id: 'other' }])
  } finally {
    c.provider.disposeAll?.()
  }
})

for (const how of ['stopped', 'put to rest'])
  test(`a chat that is ${how} while its session opens with a server starts no other agent, and keeps the server`, async () => {
    const c = chat({ env: { HANGS: 'slow' }, startupTimeoutMs: 1_500, cancelGraceMs: 50 })
    try {
      await c.start()
      c.servers.added = [stdio('slow')]
      const turn = c.told().catch(() => undefined)
      await vi.waitFor(() => expect(c.spawned).toHaveLength(2))
      // Long enough for the agent to be asked for the session, and well inside its time to answer.
      await new Promise((resolve) => setTimeout(resolve, 500))
      if (how === 'stopped') await c.provider.interrupt!({ sessionId: 'session' } as never)
      else expect(c.provider.disposeChildProcess!('session', { force: true })).toBe(true)
      await turn
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(c.spawned).toHaveLength(2)
      expect([...c.provider.listLiveSessions!()].map((live) => live.hasChildProcess)).toEqual([false])
      // Nothing refused the server, so the next turn tries it first: one agent with it, then one without.
      expect(names(await c.told())).toEqual(['builddog'])
      expect(c.spawned).toHaveLength(4)
    } finally {
      c.provider.disposeAll?.()
    }
  })

test('a refused server that is switched off and on again is tried again', async () => {
  const c = chat({ env: { REFUSES: 'broken' }, added: [stdio('broken'), stdio('mine')] })
  try {
    await c.start()
    expect(c.spawned).toHaveLength(2)
    c.servers.added = [stdio('mine')]
    expect(names(await c.told())).toEqual(['builddog', 'mine'])
    expect(c.spawned).toHaveLength(3)
    c.servers.added = [stdio('broken'), stdio('mine')]
    expect(names(await c.told())).toEqual(['builddog'])
    // One agent with the servers and, as it still refuses them, one without.
    expect(c.spawned).toHaveLength(5)
  } finally {
    c.provider.disposeAll?.()
  }
})

test('a chat that is stopped while an agent with a side channel opens its session starts no other agent', async () => {
  const sideChannel = {
    open: async () => ({ args: [], env: {}, connect: async () => ({ deleteSession: async () => {}, close() {} }) }),
    speaks: () => true,
  }
  const c = chat({ env: { HANGS: 'slow' }, startupTimeoutMs: 1_500, cancelGraceMs: 50, sideChannel })
  try {
    await c.start()
    expect(c.spawned).toHaveLength(1)
    c.servers.added = [stdio('slow')]
    const turn = c.told().catch(() => undefined)
    await vi.waitFor(() => expect(c.spawned).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 500))
    await c.provider.interrupt!({ sessionId: 'session' } as never)
    await turn
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(c.spawned).toHaveLength(2)
  } finally {
    c.provider.disposeAll?.()
  }
})
