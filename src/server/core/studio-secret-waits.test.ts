import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test, vi } from 'vitest'

import { defaultAgent } from '../../shared/agent-state'
import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import { subagentStatusOf } from '../../shared/conversation/subagentStatus'
import { SOLO_CHAT_TEMPLATE_AGENT_ID, SOLO_CHAT_TEMPLATE_ID } from '../../shared/layouts/templates'
import { createNodeStudioPlatform, resetStudioPlatform } from '../platform/platform'
import { bindGatewayConversation } from '../tools/client-tool-gateway'
import { createStudioCore } from './studio-core'
import { createStudioGateway } from './studio-gateway'

// A chat whose agent asked the person for a secret needs the person, in every
// list and for its parent, after its turn has ended and after a restart too.

let scratch = ''
let savedHome: string | undefined
beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'studio-secret-waits-')))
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

const LEAD = 'agent-lead'
const HELPER = 'agent-helper'
const TERMINAL = 'agent-terminal'
const ASK = { name: 'shop', title: 'Shop key', reason: 'To list orders.', sites: ['https://api.example.com'] }

function start() {
  const core = createStudioCore(
    createNodeStudioPlatform({ dataDir: join(scratch, 'data'), packaged: false, version: '0.0.0-test' }),
    { role: 'server' },
  )
  const gateway = createStudioGateway(core)
  const summaryOf = (workspaceId: string, agentId: string) => {
    const listed = core.conversations.listSessions({ workspaceId, agentId })
    return listed.ok ? listed.sessions.find((session) => session.status !== 'stopped') : undefined
  }
  return {
    core,
    summaryOf,
    phaseOf: (workspaceId: string, agentId: string) => summaryOf(workspaceId, agentId)?.phase,
    recordOf: (workspaceId: string, agentId: string) => core.workspaceRegistry.getRecord(workspaceId)?.agents[agentId],
    statusOf: (workspaceId: string, agentId: string) =>
      subagentStatusOf(core.workspaceRegistry.getRecord(workspaceId)?.agents[agentId], summaryOf(workspaceId, agentId)),
    listedPhase: async (workspaceId: string, agentId: string) =>
      (await core.createConversationHost().list()).find(
        (thread) => thread.workspaceId === workspaceId && thread.agentId === agentId,
      )?.phase,
    ask: async (workspaceId: string, agentId: string) => {
      const context: McpConnectionContext = { metadata: { kind: 'studio-agent', workspaceId, agentId } }
      bindGatewayConversation(context, { workspaceId, agentId })
      const tool = gateway.ownTools().find((each) => each.name === 'secret.ask')!
      return (await tool.handler(ASK, context)).structuredContent as { state?: string; error?: { code: string } }
    },
    stop: async () => {
      await gateway.shutdown()
      await core.shutdown()
    },
  }
}

test('a chat that waits for a secret needs the person after its turn, for its parent, and after a restart', async () => {
  const project = join(scratch, 'project')
  await mkdir(project, { recursive: true })
  const first = start()
  const conversation = { providerId: 'mock-provider', modelId: 'mock-model' }
  const agentOf = (id: string) => ({ ...defaultAgent(id, id), runtimeKind: 'conversation' as const, conversation })
  const made = first.core.workspaceSyncService.createWorkspace(
    {
      name: 'chat',
      folderPath: project,
      templateId: SOLO_CHAT_TEMPLATE_ID,
      templateAgentIds: { [SOLO_CHAT_TEMPLATE_AGENT_ID]: LEAD },
      agents: {
        [LEAD]: agentOf(LEAD),
        [HELPER]: { ...agentOf(HELPER), subagentOf: { agentId: LEAD, startedAt: Date.now() } },
        [TERMINAL]: defaultAgent(TERMINAL, TERMINAL),
      },
    },
    'system',
  )
  assert.ok(made.ok, made.ok ? '' : made.message)
  const id = made.result.workspace.id
  assert.equal((await first.ask(id, TERMINAL)).error?.code, 'not_a_chat')

  for (const agentId of [LEAD, HELPER]) {
    const started = await first.core.conversations.startSession({
      workspaceRoot: project,
      workspaceId: id,
      agentId,
      providerId: conversation.providerId,
      modelId: conversation.modelId,
    })
    assert.ok(started.ok, started.ok ? '' : started.message)
    assert.equal((await first.ask(id, agentId)).state, 'waiting')
    await first.core.conversations.sendTurn({ sessionId: started.session.sessionId, message: '/tools' })
    assert.equal(first.phaseOf(id, agentId), 'waiting_for_input')
  }
  assert.equal(await first.listedPhase(id, LEAD), 'waiting_for_input')
  assert.equal(first.recordOf(id, HELPER)?.subagentEnd, undefined)
  assert.equal(first.statusOf(id, HELPER), 'needs_input')
  await first.stop()

  const second = start()
  try {
    await vi.waitFor(
      () => {
        for (const agentId of [LEAD, HELPER]) assert.equal(second.phaseOf(id, agentId), 'waiting_for_input')
      },
      { timeout: 10_000 },
    )
    assert.equal(await second.listedPhase(id, LEAD), 'waiting_for_input')
    assert.equal(second.statusOf(id, HELPER), 'needs_input')

    // The person answers one and declines the other, and neither chat needs them any more.
    const { agentSecrets, scheduledMessages } = second.core
    const lead = { workspaceId: id, agentId: LEAD }
    // What the person's Stop held back is not let go by an answer, which goes ahead of it.
    assert.ok(scheduledMessages.hold(lead, 'Held back by a Stop.', 'queued-1').ok)
    scheduledMessages.holdBack(lead)
    const answered = await agentSecrets.answer(
      { workspaceId: id, agentId: HELPER },
      'shop',
      { value: 'made-up-value-93471' },
      null,
    )
    assert.deepEqual(answered, { ok: true })
    assert.deepEqual(await agentSecrets.dismiss(lead, 'shop', null), { ok: true })
    for (const agentId of [LEAD, HELPER]) assert.equal(second.phaseOf(id, agentId), 'completed')
    const queue = scheduledMessages.state().messages.filter((message) => message.agentId === LEAD)
    assert.deepEqual(
      queue.map((message) => [message.text, message.onHold === true]),
      [
        ['I don’t want to give you “Shop key”, which you asked for as the secret "shop".', false],
        ['Held back by a Stop.', true],
      ],
    )
  } finally {
    await second.stop()
  }
}, 60_000)
