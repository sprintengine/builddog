import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'

import type { AgentSyncState } from '../../../packages/studio-protocol/src/public'
import { createAgentSyncService } from '../agent-sync/agent-sync-service'
import { connectLineClient, hello, OWNER_TOKEN, pairFakeClient, startTestServer } from './studio-rpc.test-helper'

// `agentSync.*` over the owner socket, as a desktop window and a paired
// machine's BuildDog reach it: the two capabilities, the two reads a paired
// machine may make on its workspace read, and the three only an owner makes. The
// service behind it is the real one, over a home folder and a data folder in
// a temporary folder.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function syncOverTemporaryHome() {
  const root = mkdtempSync(join(tmpdir(), 'agent-sync-rpc-'))
  const home = join(root, 'home')
  mkdirSync(join(home, '.builddog', 'agents', 'claude'), { recursive: true })
  writeFileSync(join(home, '.builddog', 'agents', 'claude', 'CLAUDE.md'), '# instructions\n')
  return createAgentSyncService({
    dataDir: () => join(root, 'data'),
    pathContext: () => ({ home, env: {}, platform: process.platform }),
  })
}

async function serverWith(agentSync?: ReturnType<typeof createAgentSyncService>) {
  const started = await startTestServer(agentSync ? { agentSync } : {})
  cleanups.push(() => started.dispose())
  return started
}

async function client(path: string, token: string) {
  const line = await connectLineClient(path)
  cleanups.push(() => line.close())
  line.send(hello({ token }))
  const welcome = await line.next((frame) => frame.t === 'welcome')
  let seq = 0
  const request = async (method: string, params: unknown) => {
    const id = `r${++seq}`
    line.send({ t: 'req', id, method, params })
    return line.next((frame) => frame.t === 'res' && frame.id === id)
  }
  return { line, welcome, request }
}

const codeOf = (frame: { t: string; ok?: boolean; error?: { code: string } }) =>
  frame.t === 'res' && !frame.ok ? frame.error?.code : null
const resultOf = <T>(frame: { t: string; ok?: boolean; result?: unknown }) =>
  frame.t === 'res' && frame.ok ? (frame.result as T) : null

test('a BuildDog given sync advertises agent-sync and agent-sync-setups; one without it does not, and answers unavailable', async () => {
  const withSync = await serverWith(syncOverTemporaryHome())
  const owner = await client(withSync.path, OWNER_TOKEN)
  assert.equal(owner.welcome.t === 'welcome' && owner.welcome.capabilities.includes('agent-sync'), true)
  assert.equal(owner.welcome.t === 'welcome' && owner.welcome.capabilities.includes('agent-sync-setups'), true)

  // An older BuildDog, as a newer machine meets it: no capability, so it is not asked.
  const older = await serverWith()
  const asking = await client(older.path, OWNER_TOKEN)
  assert.equal(asking.welcome.t === 'welcome' && asking.welcome.capabilities.includes('agent-sync'), false)
  assert.equal(asking.welcome.t === 'welcome' && asking.welcome.capabilities.includes('agent-sync-setups'), false)
  assert.equal(codeOf(await asking.request('agentSync.versions', {})), 'unavailable')
})

test('an owner turns sync on, and hears the state change', async () => {
  const started = await serverWith(syncOverTemporaryHome())
  const owner = await client(started.path, OWNER_TOKEN)
  const off = resultOf<AgentSyncState>(await owner.request('agentSync.state', {}))
  assert.equal(off?.enabled, false)

  owner.line.send({ t: 'sub', id: 's1', topic: 'agentSync.changed', params: {} })
  const on = resultOf<AgentSyncState>(await owner.request('agentSync.setSettings', { commandId: 'c1', enabled: true }))
  assert.equal(on?.enabled, true)
  assert.equal(on?.items[0]?.item, 'setup:claude-code')
  assert.ok(on?.items[0]?.version)
  const pushed = await owner.line.next((frame) => frame.t === 'push')
  assert.equal(pushed.t === 'push' && (pushed.payload as AgentSyncState).enabled, true)

  // The owner's own connection reads the whole setup, a file at a time in base64.
  const setup = resultOf<{ files: Array<{ path: string; data: string }> }>(
    await owner.request('agentSync.readSetup', { item: 'setup:claude-code' }),
  )
  assert.deepEqual(setup?.files, [{ path: 'CLAUDE.md', data: Buffer.from('# instructions\n').toString('base64') }])
})

test('a paired machine with a workspace read reads versions and files, and nothing else', async () => {
  const started = await serverWith(syncOverTemporaryHome())
  const owner = await client(started.path, OWNER_TOKEN)
  const peer = await client(started.path, pairFakeClient(started.auth, 'build-box', ['workspaces:read']))

  // Off here: the machine says so, and gives no file.
  assert.deepEqual(resultOf(await peer.request('agentSync.versions', {})), { enabled: false, items: [] })
  assert.equal(codeOf(await peer.request('agentSync.read', { item: 'instructions:claude-code' })), 'not_found')

  await owner.request('agentSync.setSettings', { commandId: 'c1', enabled: true })
  const versions = resultOf<{ enabled: boolean; items: Array<{ item: string }> }>(
    await peer.request('agentSync.versions', {}),
  )
  assert.equal(versions?.enabled, true)
  assert.deepEqual(
    versions?.items.map((entry) => entry.item),
    ['setup:claude-code', 'instructions:claude-code'],
  )
  const read = resultOf<{ text: string }>(await peer.request('agentSync.read', { item: 'instructions:claude-code' }))
  assert.equal(read?.text, '# instructions\n')

  // Turning sync on or off, and reading a whole setup, are an owner's own.
  for (const [method, params] of [
    ['agentSync.state', {}],
    ['agentSync.setSettings', { commandId: 'p1', enabled: false }],
    ['agentSync.readSetup', { item: 'setup:claude-code' }],
  ] as const)
    assert.equal(codeOf(await peer.request(method, params)), 'owner_required', method)
})

test('a paired machine without a workspace read is refused the reads', async () => {
  const started = await serverWith(syncOverTemporaryHome())
  const owner = await client(started.path, OWNER_TOKEN)
  await owner.request('agentSync.setSettings', { commandId: 'c1', enabled: true })
  const peer = await client(
    started.path,
    pairFakeClient(started.auth, 'phone', ['conversation:read', 'conversation:operate']),
  )
  assert.equal(codeOf(await peer.request('agentSync.versions', {})), 'scope_required')
  assert.equal(codeOf(await peer.request('agentSync.read', { item: 'instructions:claude-code' })), 'scope_required')
})
