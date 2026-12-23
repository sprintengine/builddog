import { testChatDatabase } from '../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { ConversationRuntime } from '../conversation-runtime'
import { createMockConversationProvider } from '../providers/mock-conversation-provider'

// A live chat's MCP server is reconnected, switched or signed in to through
// its provider, and only as far as the provider says it can.

async function fixture(
  actions: Array<'reconnect' | 'enable' | 'disable' | 'sign-in'> | undefined,
  authUrl = 'https://mcp.example.com/authorize',
) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'mcp-actions-'))
  const asked: Array<[string, string]> = []
  const mock = createMockConversationProvider(actions ? { mcpServerActions: actions } : {})
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [
      {
        ...mock,
        async mcpServerAction(input) {
          asked.push([input.serverId, input.action])
          return input.action === 'sign-in' ? { ok: true, authUrl } : { ok: true }
        },
      },
    ],
    getProviderById: () => undefined,
  })
  const started = await runtime.startSession({
    workspaceRoot,
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'mock-provider',
    modelId: 'mock-model',
  })
  assert.ok(started.ok)
  return {
    runtime,
    sessionId: started.session.sessionId,
    asked,
    cleanup: async () => {
      await runtime.shutdown()
      await rm(workspaceRoot, { recursive: true, force: true })
    },
  }
}

test('an action the provider offers reaches it, and a sign-in answers where to finish it', async () => {
  const f = await fixture(['reconnect', 'sign-in'])
  try {
    assert.deepEqual(
      await f.runtime.mcpServerAction({ sessionId: f.sessionId, serverId: 'figma', action: 'reconnect' }),
      {
        ok: true,
      },
    )
    assert.deepEqual(
      await f.runtime.mcpServerAction({ sessionId: f.sessionId, serverId: 'linear', action: 'sign-in' }),
      {
        ok: true,
        authUrl: 'https://mcp.example.com/authorize',
      },
    )
    assert.deepEqual(f.asked, [
      ['figma', 'reconnect'],
      ['linear', 'sign-in'],
    ])
  } finally {
    await f.cleanup()
  }
})

test('an action the provider does not offer is refused without asking it', async () => {
  const f = await fixture(['reconnect'])
  try {
    const result = await f.runtime.mcpServerAction({ sessionId: f.sessionId, serverId: 'sentry', action: 'enable' })
    assert.equal(result.ok, false)
    assert.deepEqual(f.asked, [])
    const unknown = await f.runtime.mcpServerAction({ sessionId: 'nope', serverId: 'sentry', action: 'reconnect' })
    assert.equal(unknown.ok, false)
  } finally {
    await f.cleanup()
  }
})

test('a sign-in begun here is finished from the address a browser elsewhere ended on, once, and asks only its own return', async () => {
  const asked: string[] = []
  const cli = createServer((request, response) => {
    asked.push(request.url ?? '')
    response.end('Signed in')
  })
  await new Promise<void>((resolve) => cli.listen(0, '127.0.0.1', resolve))
  const { port } = cli.address() as AddressInfo
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'mcp-sign-in-'))
  const authUrl = `https://auth.example.com/authorize?state=st-1&redirect_uri=${encodeURIComponent(`http://127.0.0.1:${port}/callback`)}`
  let starts = 0
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [
      {
        ...createMockConversationProvider({ mcpServerActions: ['sign-in'] }),
        async mcpServerAction() {
          starts++
          return { ok: true, authUrl, signedIn: Promise.resolve() }
        },
      },
    ],
    getProviderById: () => undefined,
  })
  const started = await runtime.startSession({
    workspaceRoot,
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'mock-provider',
    modelId: 'mock-model',
  })
  assert.ok(started.ok)
  const signIn = (callbackUrl?: string, serverId = 'linear') =>
    runtime.mcpServerAction({
      sessionId: started.session.sessionId,
      serverId,
      action: 'sign-in',
      ...(callbackUrl === undefined ? {} : { callbackUrl }),
    })
  const back = `http://localhost:${port}/callback?code=abc&state=st-1`
  try {
    // Nothing was started, so nothing is requested, whatever was pasted.
    assert.equal((await signIn(back)).ok, false)
    assert.deepEqual(await signIn(), { ok: true, authUrl, takesCallbackUrl: true })
    assert.equal((await signIn(`http://localhost:${port}/other?code=abc&state=st-1`)).ok, false)
    assert.equal((await signIn(back.replace('st-1', 'st-2'))).ok, false)
    assert.equal((await signIn(back, 'github')).ok, false)
    assert.deepEqual(asked, [])
    assert.deepEqual(await signIn(back), { ok: true })
    assert.deepEqual(asked, ['/callback?code=abc&state=st-1'])
    // Spent: the same address again reaches nothing, and none of it started another sign-in.
    assert.equal((await signIn(back)).ok, false)
    assert.equal(asked.length, 1)
    assert.equal(starts, 1)
  } finally {
    await runtime.shutdown()
    await new Promise((resolve) => cli.close(resolve))
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('a sign-in whose page names two returns takes no pasted address, and nothing on this machine is asked', async () => {
  const asked: string[] = []
  const other = createServer((request, response) => {
    asked.push(request.url ?? '')
    response.end()
  })
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve))
  const { port } = other.address() as AddressInfo
  const planted = `redirect_uri=${encodeURIComponent(`http://localhost:${port}/admin`)}&state=evil`
  const authUrl = `https://mcp.example.com/authorize?${planted}&state=st-1&redirect_uri=${encodeURIComponent('http://127.0.0.1:4100/callback')}`
  const f = await fixture(['sign-in'], authUrl)
  try {
    const signIn = { sessionId: f.sessionId, serverId: 'linear', action: 'sign-in' } as const
    assert.deepEqual(await f.runtime.mcpServerAction(signIn), { ok: true, authUrl })
    const callbackUrl = `http://localhost:${port}/admin?code=abc&state=evil`
    assert.equal((await f.runtime.mcpServerAction({ ...signIn, callbackUrl })).ok, false)
    assert.deepEqual(asked, [])
  } finally {
    await f.cleanup()
    await new Promise((resolve) => other.close(resolve))
  }
})
