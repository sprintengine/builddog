import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test, vi } from 'vitest'

import { connect } from '../../../packages/client-runtime/src/public'
import { defaultAgent } from '../../shared/agent-state'
import { SOLO_CHAT_TEMPLATE_AGENT_ID, SOLO_CHAT_TEMPLATE_ID } from '../../shared/layouts/templates'
import { createNodeStudioPlatform, resetStudioPlatform } from '../platform/platform'
import { createStudioCore } from './studio-core'
import { createStudioGateway } from './studio-gateway'
import { createStudioRpc } from './studio-rpc'

// A client of a real server, as this desktop's window, a paired desktop and
// the phone each are: it reads the list of chats, and reads it again whenever
// it is told that the list changed (the feed behind `conversations.changed`).

let scratch = ''
let savedHome: string | undefined
beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'studio-listed-counts-')))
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

test('a client is given the list without the counts, is told once when they are known, and then hears no more', async () => {
  const project = join(scratch, 'project')
  await mkdir(project, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { stdio: 'pipe' })
  git('init', '-b', 'main')
  git('-c', 'user.name=dev', '-c', 'user.email=dev@example.com', 'commit', '--allow-empty', '-m', 'Start')
  await writeFile(join(project, 'new.txt'), 'one\n')

  const core = createStudioCore(
    createNodeStudioPlatform({ dataDir: join(scratch, 'data'), packaged: false, version: '0.0.0-test' }),
    { role: 'server' },
  )
  const gateway = createStudioGateway(core)
  const rpc = createStudioRpc(core, gateway)
  const client = await connect({
    transport: rpc.shellTransport(),
    client: { name: 'BuildDog desktop', kind: 'desktop' },
    heartbeat: false,
  })
  try {
    const conversation = { providerId: 'mock-provider', modelId: 'mock-model' }
    const made = core.workspaceSyncService.createWorkspace(
      {
        name: 'chat',
        folderPath: project,
        templateId: SOLO_CHAT_TEMPLATE_ID,
        templateAgentIds: { [SOLO_CHAT_TEMPLATE_AGENT_ID]: 'agent-1' },
        agents: { 'agent-1': { ...defaultAgent('agent-1', 'Chat'), runtimeKind: 'conversation', conversation } },
      },
      'system',
    )
    assert.ok(made.ok)
    const workspaceId = made.result.workspace.id
    const started = await core.conversations.startSession({
      workspaceRoot: project,
      workspaceId,
      agentId: 'agent-1',
      ...conversation,
    })
    assert.ok(started.ok, started.ok ? '' : started.message)
    // The pushes that the chat's own start brings are over before the list is read.
    await new Promise((resolve) => setTimeout(resolve, 1_000))

    const row = async () =>
      (await client.request('conversation.list', {})).conversations.find((each) => each.workspaceId === workspaceId)
    let told = 0
    let listed: Awaited<ReturnType<typeof row>>
    gateway.onListChanged(({ what }) => {
      if (what !== 'conversations') return
      told += 1
      void row().then((found) => (listed = found))
    })
    const first = await row()
    assert.ok(first, 'the chat is listed')
    assert.equal('changes' in first, false, 'with no count at all, as a chat whose count cannot be read')
    await vi.waitFor(() => assert.equal(listed?.changes?.added, 1), { timeout: 10_000 })
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    assert.equal(told, 1, 'the list that the push brought starts nothing')
  } finally {
    client.close()
    rpc.stop()
    await gateway.shutdown()
    await core.shutdown()
  }
})
