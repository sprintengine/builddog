import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { deriveConversationRows } from '../../packages/conversation-timeline/src/conversationRows'
import { projectConversation } from '../../packages/conversation-timeline/src/conversationProjection'
import { ConversationRuntime, type ConversationRuntimeOptions } from './conversation-runtime'
import { createWorktreeLeases, type WorktreeLeases } from './worktree-leases'
import { ConversationApprovalRuleStore } from './conversation-approval-rules'
import type { ConversationAttachmentStore } from './conversation-attachment-store'
import type { ConversationSkillsResolver } from './conversation-skills'
import type {
  ConversationProviderAdapter,
  ConversationProviderCursor,
  MockAdapterSessionInput,
} from './providers/conversation-provider-adapter'
import type { ConversationCapabilities, ConversationEvent, ConversationEventType } from '../shared/conversation-runtime'

const runtimes = new Set<ConversationRuntime>()
const roots = new Set<string>()

afterEach(async () => {
  await Promise.all(Array.from(runtimes, (runtime) => runtime.shutdown().catch(() => undefined)))
  runtimes.clear()
  await Promise.all(Array.from(roots, (root) => rm(root, { recursive: true, force: true })))
  roots.clear()
})

const CAPABILITIES: ConversationCapabilities = {
  tools: true,
  approvals: true,
  questions: false,
  planMode: false,
  images: false,
  skills: 'none',
  reasoningEfforts: null,
  interrupt: true,
  resume: true,
  subagents: false,
  cost: true,
  contextMeter: false,
  liveModelSwitch: false,
  steer: true,
  rewind: true,
}

function event(input: MockAdapterSessionInput, type: ConversationEventType, payload?: object): ConversationEvent {
  return {
    id: '',
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    providerId: input.providerId,
    modelId: input.modelId,
    type,
    createdAt: 0,
    payload: payload as ConversationEvent['payload'],
  }
}

// The delay the runtime asks a busy send to wait before it is sent again.
const TURN_BUSY_RETRY = 1_000

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i += 1) await tick()
  assert.ok(condition(), `timed out waiting for ${what}`)
}

type Stream = { push: (event: ConversationEvent) => void; end: () => void }

/**
 * A stateful provider holding one stream per send, driven from the test. Its
 * events are stamped with the turn they were sent for, as a real provider's
 * are; a steer only records the message (and may raise something as it lands).
 */
function steeringProvider(options: { steer?: boolean; cursor?: ConversationProviderCursor } = {}) {
  const streams = new Map<string, Stream>()
  const steers: Array<{ turnId: string; message: string }> = []
  const resolved: string[] = []
  const rewinds: Array<ConversationProviderCursor | null> = []
  const record = {
    base: null as MockAdapterSessionInput | null,
    onSteer: null as ((turnId: string) => void) | null,
    refuse: null as string | null,
  }
  let entries = 0
  const adapter: ConversationProviderAdapter = {
    id: 'steering',
    sessions: 'stateful',
    capabilities: { ...CAPABILITIES, steer: options.steer !== false },
    listModels: () => ['model'],
    startSession: (input) => {
      record.base = input
      return [event(input, 'session_started'), event(input, 'session_ready')]
    },
    async *sendTurn(input) {
      yield event(input, 'turn_started', { turnId: input.turnId })
      const buffered: ConversationEvent[] = []
      let wake: (() => void) | null = null
      let ended = false
      streams.set(input.turnId, {
        push: (next) => {
          buffered.push(next)
          wake?.()
        },
        end: () => {
          ended = true
          wake?.()
        },
      })
      while (!ended || buffered.length) {
        if (!buffered.length) await new Promise<void>((resolve) => (wake = resolve))
        while (buffered.length) yield buffered.shift()!
      }
    },
    resolveApproval: (input) => {
      resolved.push(input.requestId)
      return []
    },
    interrupt: () => [],
    stopSession: () => [],
    rewind: async (input) => {
      rewinds.push(input.cursor)
      return { ok: true }
    },
  }
  if (options.steer !== false)
    adapter.steer = async (input) => {
      if (!streams.has(input.turnId)) return { ok: false, message: 'The provider has no such turn.' }
      if (record.refuse) return { ok: false, message: record.refuse }
      steers.push({ turnId: input.turnId, message: input.message })
      record.onSteer?.(input.turnId)
      return { ok: true, ...(options.cursor ? { providerCursor: options.cursor } : {}) }
    }
  // Play an event out of the stream sent as `turnId`, stamped as that turn's.
  const emit = (turnId: string, type: ConversationEventType, payload: object = {}) =>
    streams.get(turnId)!.push(event(record.base!, type, { turnId, ...payload }))
  // End the stream as a real turn does: with its result, cost and cursor.
  const finish = (turnId: string, payload: object = {}) => {
    emit(turnId, 'turn_completed', {
      providerCursor: { sessionId: 'provider-1', at: `entry-${++entries}` },
      ...payload,
    })
    streams.get(turnId)!.end()
  }
  return { adapter, streams, steers, resolved, rewinds, record, emit, finish }
}

async function setup(
  options: {
    steer?: boolean
    cursor?: ConversationProviderCursor
    attachmentStore?: ConversationAttachmentStore
    resolveSkills?: ConversationSkillsResolver
    prepareChatFolder?: ConversationRuntimeOptions['prepareChatFolder']
    worktreeLeases?: WorktreeLeases
    approvalRules?: ConversationApprovalRuleStore
  } = {},
) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'builddog-conversation-steer-'))
  roots.add(workspaceRoot)
  const provider = steeringProvider(options)
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [provider.adapter],
    getProviderById: () => undefined,
    secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
    ...(options.attachmentStore ? { attachmentStore: options.attachmentStore } : {}),
    ...(options.resolveSkills ? { resolveSkills: options.resolveSkills } : {}),
    ...(options.prepareChatFolder ? { prepareChatFolder: options.prepareChatFolder } : {}),
    ...(options.worktreeLeases ? { worktreeLeases: options.worktreeLeases } : {}),
    ...(options.approvalRules ? { approvalRules: options.approvalRules } : {}),
  })
  runtimes.add(runtime)
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  const started = await runtime.startSession({ ...key, providerId: 'steering', modelId: 'model' })
  assert.ok(started.ok)
  const sessionId = started.session.sessionId
  const events: ConversationEvent[] = []
  runtime.onEvent((next) => events.push(next))
  const summary = () => {
    const listed = runtime.listSessions({ workspaceId: 'workspace' })
    return listed.ok ? listed.sessions[0] : undefined
  }
  // Send a message and wait until the provider holds its stream; returns the turn it was sent as.
  const sendRunning = async (message: string) => {
    const before = provider.streams.size
    const settled = runtime.sendTurn({ sessionId, message })
    await until(() => provider.streams.size > before, 'the provider to take the turn')
    return { turnId: Array.from(provider.streams.keys()).at(-1)!, settled }
  }
  const landed = (text: string) =>
    events.find((next) => next.type === 'user_message' && next.payload?.text === text)?.payload?.turnId as string
  return { runtime, provider, key, sessionId, events, summary, sendRunning, landed }
}

test('a steer ends the running turn where its message lands, and the same stream carries on as the next turn', async () => {
  const chat = await setup({ cursor: { sessionId: 'provider-1', at: 'entry-mid' } })
  const first = await chat.sendRunning('investigate')
  chat.provider.emit(first.turnId, 'content_delta', { text: 'Reading the config' })
  chat.provider.emit(first.turnId, 'tool_started', { toolUseId: 'tool-1', name: 'Bash', kind: 'shell' })
  await until(() => chat.events.some((next) => next.type === 'tool_started'), 'the tool to start')

  let steerSettled = false
  const steer = chat.runtime
    .sendTurn({ sessionId: chat.sessionId, message: 'use the staging file', localTurnId: 'local-2', steer: true })
    .finally(() => (steerSettled = true))
  await until(() => Boolean(chat.landed('use the staging file')), 'the steered message to land')
  const steeredTurnId = chat.landed('use the staging file')
  assert.deepEqual(chat.provider.steers, [{ turnId: first.turnId, message: 'use the staging file' }])
  assert.equal(chat.provider.streams.size, 1, 'no second provider turn was started')

  // The rest of the stream is the steered turn's, even though the provider
  // still stamps it as the turn it was sent for.
  chat.provider.emit(first.turnId, 'tool_output', { toolUseId: 'tool-1', output: 'ok' })
  chat.provider.emit(first.turnId, 'content_delta', { text: 'Switching to staging' })
  await until(() => chat.events.filter((next) => next.type === 'content_delta').length === 2, 'the reply')
  assert.equal(chat.summary()?.status, 'active')
  await tick()
  assert.equal(steerSettled, false, 'a steer settles with the turn it opened')
  chat.provider.finish(first.turnId, { costUsd: 0.3 })
  assert.equal((await steer).ok, true)
  assert.equal((await first.settled).ok, true)

  const turnEvents = chat.events
    .filter((next) => next.type !== 'session_updated')
    .map((next) => [next.type, next.payload?.turnId === first.turnId ? 'first' : 'steered'])
  assert.deepEqual(turnEvents, [
    ['user_message', 'first'],
    ['turn_started', 'first'],
    ['content_delta', 'first'],
    ['tool_started', 'first'],
    ['turn_completed', 'first'],
    ['user_message', 'steered'],
    ['turn_started', 'steered'],
    ['tool_output', 'steered'],
    ['content_delta', 'steered'],
    ['turn_completed', 'steered'],
  ])
  const ends = chat.events.filter((next) => next.type === 'turn_completed')
  assert.deepEqual(ends[0].payload, {
    turnId: first.turnId,
    steered: true,
    providerCursor: { sessionId: 'provider-1', at: 'entry-mid' },
  })
  assert.equal(ends[1].payload?.turnId, steeredTurnId)
  assert.equal(ends[1].payload?.costUsd, 0.3, 'the cost of the whole stream is the turn that ends it')
  assert.equal(chat.landed('use the staging file'), steeredTurnId)
  assert.equal(
    chat.events.find((next) => next.type === 'user_message' && next.payload?.turnId === steeredTurnId)?.payload
      ?.localTurnId,
    'local-2',
  )
  assert.equal(chat.summary()?.status, 'ready')

  // The session is free for an ordinary send, which is a stream of its own.
  const next = await chat.sendRunning('thanks')
  assert.notEqual(next.turnId, first.turnId)
  chat.provider.finish(next.turnId)
  assert.equal((await next.settled).ok, true)
})

test('a card raised as a steer lands belongs to the steered turn and can still be answered', async () => {
  const chat = await setup()
  const first = await chat.sendRunning('investigate')
  // The child asks for a permission just as the message goes in.
  chat.provider.record.onSteer = (turnId) =>
    chat.provider.emit(turnId, 'approval_requested', { requestId: 'approval_x', action: 'Bash', summary: 'Run tests' })
  const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'also lint', steer: true })
  await until(() => chat.events.some((next) => next.type === 'approval_requested'), 'the card')
  const steeredTurnId = chat.landed('also lint')
  const card = chat.events.find((next) => next.type === 'approval_requested')!
  assert.equal(card.payload?.turnId, steeredTurnId)
  assert.equal(card.payload?.requestId, 'approval_x')
  assert.equal(chat.summary()?.status, 'awaiting_approval')

  assert.equal(
    (await chat.runtime.respondToRequest({ sessionId: chat.sessionId, requestId: 'approval_x', approved: true })).ok,
    true,
  )
  assert.deepEqual(chat.provider.resolved, ['approval_x'])
  chat.provider.emit(first.turnId, 'approval_resolved', { requestId: 'approval_x', approved: true })
  chat.provider.finish(first.turnId)
  assert.equal((await steer).ok, true)
  assert.equal(chat.events.find((next) => next.type === 'approval_resolved')?.payload?.turnId, steeredTurnId)
  assert.equal(chat.summary()?.status, 'ready')
})

test('a steer that a card overtakes on its way in waits behind the card, which stays answerable', async () => {
  // The steer passes the first look at the session, then waits on its skills
  // while the agent raises a card.
  const hold = { gate: null as Promise<void> | null }
  const chat = await setup({
    resolveSkills: async () => {
      await hold.gate
      return { ids: [], context: '' }
    },
  })
  const first = await chat.sendRunning('investigate')
  let release: () => void = () => undefined
  hold.gate = new Promise<void>((resolve) => (release = resolve))
  const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'and lint', steer: true })
  await tick()
  chat.provider.emit(first.turnId, 'approval_requested', { requestId: 'approval_y', action: 'Bash', summary: 'Deploy' })
  await until(() => chat.summary()?.status === 'awaiting_approval', 'the card')
  release()
  assert.deepEqual(await steer, {
    ok: false,
    code: 'busy',
    retryAfterMs: TURN_BUSY_RETRY,
    message: 'The agent is waiting for your answer.',
  })
  assert.deepEqual(chat.provider.steers, [])
  assert.equal(chat.events.filter((next) => next.type === 'user_message').length, 1, 'nothing was written')
  assert.equal(chat.events.find((next) => next.type === 'approval_requested')?.payload?.turnId, first.turnId)
  assert.equal(
    (await chat.runtime.respondToRequest({ sessionId: chat.sessionId, requestId: 'approval_y', approved: true })).ok,
    true,
  )
  chat.provider.emit(first.turnId, 'approval_resolved', { requestId: 'approval_y', approved: true })
  chat.provider.finish(first.turnId)
  assert.equal((await first.settled).ok, true)
  assert.equal(chat.summary()?.status, 'ready')
})

test('a steer is refused until the running turn has reached the provider, and after the provider ended it', async () => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  // Saving the first message's images holds the turn before the provider has it.
  const attachmentStore = {
    save: async () => {
      await gate
      return []
    },
    read: async () => ({ ok: false as const, message: 'unused' }),
    deleteConversation: async () => undefined,
    directoryFor: () => null,
    pathFor: () => null,
  } as unknown as ConversationAttachmentStore
  const chat = await setup({ attachmentStore })
  const first = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'investigate' })
  await until(() => chat.summary()?.status === 'active', 'the turn to open')
  // Each refusal ran nothing, so it is busy: sent again, it runs again.
  const steerBusy = (message: string) => ({ ok: false, code: 'busy', retryAfterMs: TURN_BUSY_RETRY, message })
  assert.deepEqual(
    await chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'early', steer: true }),
    steerBusy('The agent has not started on the last message yet.'),
  )
  release()
  await until(() => chat.provider.streams.size === 1, 'the provider to take the turn')
  const turnId = Array.from(chat.provider.streams.keys())[0]

  // The provider's own refusal is the answer, and nothing is written.
  chat.provider.record.refuse = 'The child is being replaced.'
  const refused = await chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'refused', steer: true })
  assert.deepEqual(refused, steerBusy('The child is being replaced.'))
  assert.equal(chat.landed('refused'), undefined)
  chat.provider.record.refuse = null

  // Once the stream has written its own end, a message goes as the next turn
  // rather than into one that is over.
  chat.provider.emit(turnId, 'turn_completed', { costUsd: 0.1 })
  await until(() => chat.summary()?.status === 'ready', 'the turn to end')
  assert.deepEqual(
    await chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'late', steer: true }),
    steerBusy('The agent has just finished. Your message goes next.'),
  )
  chat.provider.streams.get(turnId)!.end()
  assert.equal((await first).ok, true)
  assert.deepEqual(chat.provider.steers, [])
  assert.equal(chat.events.filter((next) => next.type === 'turn_completed').length, 1)
})

// A turn the agent opened by itself (a background task reported back after
// its last reply) comes over the session channel rather than a send's stream.
async function carryingOn(chat: Awaited<ReturnType<typeof setup>>, turnId: string) {
  const first = await chat.sendRunning('investigate')
  chat.provider.finish(first.turnId)
  assert.equal((await first.settled).ok, true)
  const sink = chat.provider.record.base!.onSessionEvent!
  chat.provider.streams.set(turnId, { push: sink, end: () => undefined })
  chat.provider.emit(turnId, 'turn_started')
  chat.provider.emit(turnId, 'content_delta', { text: 'The subagent reported' })
  await until(() => chat.summary()?.status === 'active', 'the agent to carry on')
}

test('a turn the agent carried on with by itself takes a steer, and ends where its stream does', async () => {
  const chat = await setup()
  await carryingOn(chat, 'cont_1')
  let steerSettled = false
  const steer = chat.runtime
    .sendTurn({ sessionId: chat.sessionId, message: 'use my phone', steer: true })
    .finally(() => (steerSettled = true))
  await until(() => Boolean(chat.landed('use my phone')), 'the steered message to land')
  const steeredTurnId = chat.landed('use my phone')
  assert.deepEqual(chat.provider.steers, [{ turnId: 'cont_1', message: 'use my phone' }])

  chat.provider.emit('cont_1', 'content_delta', { text: 'Switching to the phone' })
  await until(() => chat.events.filter((next) => next.type === 'content_delta').length === 2, 'the reply')
  await tick()
  assert.equal(steerSettled, false, 'a steer settles with the turn it opened')
  chat.provider.emit('cont_1', 'turn_completed', { costUsd: 0.2 })
  assert.equal((await steer).ok, true)
  await until(() => chat.summary()?.status === 'ready', 'the session to be free')

  assert.equal(
    chat.events.some((next) => next.payload?.ownReport),
    false,
    'what it says after the message is the answer to it',
  )
  const carried = chat.events
    .filter((next) => next.payload?.turnId === 'cont_1' || next.payload?.turnId === steeredTurnId)
    .map((next) => [next.type, next.payload?.turnId === 'cont_1' ? 'carried' : 'steered'])
  assert.deepEqual(carried, [
    ['turn_started', 'carried'],
    ['content_delta', 'carried'],
    ['turn_completed', 'carried'],
    ['user_message', 'steered'],
    ['turn_started', 'steered'],
    ['content_delta', 'steered'],
    ['turn_completed', 'steered'],
  ])
  const next = await chat.sendRunning('thanks')
  chat.provider.finish(next.turnId)
  assert.equal((await next.settled).ok, true)
})

test('stopping a carried-on turn a steer joined settles the steer', async () => {
  const chat = await setup()
  await carryingOn(chat, 'cont_1')
  const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'use my phone', steer: true })
  await until(() => Boolean(chat.landed('use my phone')), 'the steered message to land')
  assert.equal((await chat.runtime.interrupt({ sessionId: chat.sessionId })).ok, true)
  assert.equal((await steer).ok, true)
  assert.equal(chat.summary()?.status, 'ready')
  chat.provider.emit('cont_1', 'content_delta', { text: 'still going' })
  await tick()
  assert.equal(chat.events.filter((next) => next.type === 'content_delta').length, 1, 'the rest stays out')
})

test('stopping after a steer stops the turn the steer opened, and the rest of the stream stays out', async () => {
  const chat = await setup()
  const first = await chat.sendRunning('investigate')
  const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'use staging', steer: true })
  await until(() => Boolean(chat.landed('use staging')), 'the steered message to land')
  const steeredTurnId = chat.landed('use staging')
  assert.equal((await chat.runtime.interrupt({ sessionId: chat.sessionId })).ok, true)
  const failed = chat.events.filter((next) => next.type === 'turn_failed')
  assert.deepEqual(
    failed.map((next) => [next.payload?.turnId, next.payload?.reason]),
    [[steeredTurnId, 'interrupted']],
  )
  chat.provider.emit(first.turnId, 'content_delta', { text: 'still going' })
  chat.provider.finish(first.turnId)
  assert.equal((await steer).ok, true)
  assert.equal((await first.settled).ok, true)
  assert.equal(
    chat.events.some((next) => next.type === 'content_delta'),
    false,
  )
  assert.equal(chat.summary()?.status, 'ready')
})

// "Edit from here" on a steered message goes back to where the provider stood
// as the message went in; with no such point, before the turn it went into.
for (const known of [true, false])
  test(`editing from a steered message ${known ? 'forks where it went in' : 'goes back before the turn it joined'}`, async () => {
    const chat = await setup(known ? { cursor: { sessionId: 'provider-1', at: 'entry-mid' } } : {})
    const one = await chat.sendRunning('one')
    chat.provider.finish(one.turnId)
    await one.settled
    const two = await chat.sendRunning('two')
    const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'three', steer: true })
    await until(() => Boolean(chat.landed('three')), 'the steered message to land')
    chat.provider.finish(two.turnId)
    await steer
    const seqOf = (text: string) =>
      chat.events.find((next) => next.type === 'user_message' && next.payload?.text === text)?.seq ?? 0
    assert.deepEqual(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: seqOf('three') }), { ok: true })
    assert.deepEqual(chat.provider.rewinds, [
      known ? { sessionId: 'provider-1', at: 'entry-mid' } : { sessionId: 'provider-1', at: 'entry-1' },
    ])
    const marker = chat.events.at(-1)
    assert.equal(marker?.type, 'session_updated')
    // What stays in view is what the provider still has.
    assert.equal(marker?.payload?.rewoundFromSeq, known ? seqOf('three') : seqOf('two'))
  })

test('a steer the agent took is answered as sent even when its record could not be written, so it is never sent twice', async () => {
  const chat = await setup()
  const first = await chat.sendRunning('investigate')
  // The record of the handover fails once the agent has the message: the
  // event log is out of space, say.
  const runtime = chat.runtime as unknown as { emitNow: (...args: unknown[]) => Promise<unknown> }
  const emitNow = runtime.emitNow
  chat.provider.record.onSteer = () => {
    runtime.emitNow = async () => {
      throw new Error('ENOSPC: no space left on device')
    }
  }
  const warn = console.warn
  console.warn = () => undefined
  try {
    const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'use staging', steer: true })
    await until(() => chat.provider.steers.length === 1, 'the agent to take the message')
    await tick()
    runtime.emitNow = emitNow
    chat.provider.finish(first.turnId)
    const answered = await steer
    assert.equal(answered.ok, true, 'not "not delivered": the window would queue it and send it again')
    assert.deepEqual(chat.provider.steers, [{ turnId: first.turnId, message: 'use staging' }], 'told once')
    assert.equal((await first.settled).ok, true)
  } finally {
    console.warn = warn
    runtime.emitNow = emitNow
  }
})

test('a steer whose turn ends while it is read goes as an ordinary send: after the folder check, under its hold', async () => {
  const leases = createWorktreeLeases()
  let open: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (open = resolve))
  let gating = false
  const asked: string[][] = []
  const chat = await setup({
    worktreeLeases: leases,
    prepareChatFolder: async ({ workspaceRoot }) => {
      asked.push((await leases.holders(workspaceRoot)).map((hold) => hold.reason))
      return { ok: true }
    },
    // Reading the steer's skills takes long enough for the turn to end.
    resolveSkills: async () => {
      if (gating) await gate
      return { ids: [] }
    },
  })
  const first = await chat.sendRunning('investigate')
  const askedBefore = asked.length
  gating = true
  const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'and the logs', steer: true })
  await tick()
  assert.equal(asked.length, askedBefore, 'a steer over a running turn asks nothing')
  chat.provider.finish(first.turnId)
  assert.equal((await first.settled).ok, true)
  gating = false
  open()
  await until(() => chat.provider.streams.size === 2, 'the steer to go as a turn of its own')
  assert.deepEqual(asked.slice(askedBefore), [['an agent is starting work in it']], 'asked once, under the hold')
  assert.deepEqual(await leases.holders(chat.key.workspaceRoot), [], 'let go once the turn is live')
  chat.provider.finish(Array.from(chat.provider.streams.keys()).at(-1)!)
  assert.equal((await steer).ok, true)
  assert.deepEqual(chat.provider.steers, [], 'nothing was steered')
})

test('a preset raised while a steer waits its turn is refused where the steer is handed to the agent', async () => {
  // The steer passes the first look at the chat, then waits on its skills;
  // the chat is raised past the caller's limit meanwhile.
  const hold = { gate: null as Promise<void> | null }
  const chat = await setup({
    resolveSkills: async () => {
      await hold.gate
      return { ids: [], context: '' }
    },
  })
  chat.provider.adapter.setPermissionPreset = async () => ({ ok: true })
  assert.equal((await chat.runtime.setPermission({ sessionId: chat.sessionId, permissionPreset: 'auto' })).ok, true)
  const first = await chat.sendRunning('investigate')
  let release: () => void = () => undefined
  hold.gate = new Promise<void>((resolve) => (release = resolve))
  const steer = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'and lint', steer: true, limit: 'auto' })
  await tick()
  assert.equal((await chat.runtime.setPermission({ sessionId: chat.sessionId, permissionPreset: 'bypass' })).ok, true)
  release()
  const refused = await steer
  assert.equal(refused.ok, false)
  assert.equal(!refused.ok && refused.code, 'ceiling_exceeded')
  assert.deepEqual(chat.provider.steers, [], 'the agent was never handed it')
  assert.equal(chat.events.filter((next) => next.type === 'user_message').length, 1, 'nothing was written')
  chat.provider.finish(first.turnId)
  assert.equal((await first.settled).ok, true)
})

test('an approval refused where the agent is handed it keeps no rule it saved on the way', async () => {
  // Saving the rule waits; the chat is raised past the caller's limit
  // meanwhile, and the answer is refused once the rule is saved.
  const rules: string[] = []
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => (release = resolve))
  let saving: () => void = () => undefined
  const saved = new Promise<void>((resolve) => (saving = resolve))
  class PausedRules extends ConversationApprovalRuleStore {
    override async remember(...args: Parameters<ConversationApprovalRuleStore['remember']>) {
      saving()
      await gate
      const rule = { id: 'rule-1', createdAt: 0, workspaceRoot: args[0], toolKind: 'command', toolName: 'Bash' }
      rules.push(rule.id)
      return rule as unknown as Awaited<ReturnType<ConversationApprovalRuleStore['remember']>>
    }
    override async forget(_sessionId: string, rule: { id: string }) {
      rules.splice(rules.indexOf(rule.id), 1)
    }
  }
  const chat = await setup({ approvalRules: new PausedRules() })
  chat.provider.adapter.setPermissionPreset = async () => ({ ok: true })
  assert.equal((await chat.runtime.setPermission({ sessionId: chat.sessionId, permissionPreset: 'auto' })).ok, true)
  const first = await chat.sendRunning('investigate')
  chat.provider.emit(first.turnId, 'approval_requested', { requestId: 'approval_r', action: 'Bash', summary: 'Tests' })
  await until(() => chat.summary()?.status === 'awaiting_approval', 'the card')
  const answering = chat.runtime.respondToRequest({
    sessionId: chat.sessionId,
    requestId: 'approval_r',
    approved: true,
    decision: 'conversation',
    limit: 'auto',
  })
  await saved
  assert.equal((await chat.runtime.setPermission({ sessionId: chat.sessionId, permissionPreset: 'bypass' })).ok, true)
  release()
  const refused = await answering
  assert.equal(!refused.ok && refused.code, 'ceiling_exceeded')
  assert.deepEqual(rules, [], 'the rule saved on the way is taken back')
  assert.deepEqual(chat.provider.resolved, [], 'the agent was never handed the answer')
  assert.equal(chat.summary()?.status, 'awaiting_approval', 'the request still waits')
})

test('a message that opens with a command is never steered: it is busy until the turn is over, then a turn of its own', async () => {
  const chat = await setup()
  const first = await chat.sendRunning('investigate')
  const command = { sessionId: chat.sessionId, message: '/compact keep the plan', commandId: 'phone-1', steer: true }
  const refused = await chat.runtime.sendTurn(command)
  assert.equal(refused.ok, false)
  assert.equal(!refused.ok && refused.code, 'busy')
  assert.equal(!refused.ok && refused.untilTurnEnds, true, 'so that its sender queues it rather than asking again')
  assert.deepEqual(chat.provider.steers, [])
  assert.equal(chat.landed('/compact keep the plan'), undefined)
  // A path is prose, and goes in as any message does.
  const prose = chat.runtime.sendTurn({ sessionId: chat.sessionId, message: '/tmp is full', steer: true })
  await until(() => chat.provider.steers.length === 1, 'the prose to be steered')
  chat.provider.finish(first.turnId)
  assert.equal((await prose).ok, true)
  const sent = chat.runtime.sendTurn(command)
  await until(() => chat.provider.streams.size === 2, 'the command to start its turn')
  chat.provider.finish(Array.from(chat.provider.streams.keys()).at(-1)!)
  assert.equal((await sent).ok, true)
  assert.ok(chat.landed('/compact keep the plan'))
})

test('words that decline a request are refused until the turn ends, where the agent takes none in its turn', async () => {
  const chat = await setup({ steer: false })
  const first = await chat.sendRunning('investigate')
  chat.provider.emit(first.turnId, 'approval_requested', { requestId: 'ask', action: 'Bash', summary: 'Tests' })
  await until(() => chat.summary()?.status === 'awaiting_approval', 'the card')
  const refused = await chat.runtime.sendTurn({
    sessionId: chat.sessionId,
    message: 'only the unit tests',
    steer: true,
    declines: 'ask',
  })
  assert.deepEqual(chat.provider.resolved, ['ask'], 'the request is declined')
  assert.equal(!refused.ok && refused.code, 'busy')
  assert.equal(!refused.ok && refused.untilTurnEnds, true, 'so that its sender queues the words now')
  chat.provider.finish(first.turnId)
  await first.settled
})

test('a message that declines a request reaches the agent in the refusal, and reads as the next message of the chat', async () => {
  const chat = await setup()
  const declined: Array<{ requestId: string; reason: string }> = []
  chat.provider.adapter.declineWith = ({ requestId, reason }) => {
    declined.push({ requestId, reason })
    return true
  }
  const first = await chat.sendRunning('deploy it')
  chat.provider.emit(first.turnId, 'approval_requested', { requestId: 'ask', action: 'Bash', summary: 'Deploy' })
  await until(() => chat.summary()?.status === 'awaiting_approval', 'the card')
  // A command is never a reason: it waits, and so does the card.
  const command = await chat.runtime.sendTurn({
    sessionId: chat.sessionId,
    message: '/compact',
    steer: true,
    declines: 'ask',
  })
  assert.equal(command.ok, false)
  assert.deepEqual(declined, [])
  const reply = chat.runtime.sendTurn({
    sessionId: chat.sessionId,
    message: 'dry run first',
    steer: true,
    declines: 'ask',
  })
  await until(() => Boolean(chat.landed('dry run first')), 'the reply')
  assert.deepEqual(declined, [{ requestId: 'ask', reason: 'dry run first' }])
  assert.deepEqual(chat.provider.steers, [], 'said once')
  assert.deepEqual(chat.provider.resolved, [])
  assert.equal(
    (await chat.runtime.respondToRequest({ sessionId: chat.sessionId, requestId: 'ask', approved: true })).ok,
    false,
    'it is answered already',
  )
  chat.provider.emit(first.turnId, 'approval_resolved', { requestId: 'ask', approved: false })
  await until(() => chat.summary()?.status === 'active', 'the turn to go on')
  chat.provider.finish(first.turnId)
  assert.equal((await reply).ok, true)
  assert.equal((await first.settled).ok, true)
})

test('an agent that takes no reason is refused first, and then gets the words', async () => {
  const chat = await setup()
  const first = await chat.sendRunning('deploy it')
  chat.provider.emit(first.turnId, 'approval_requested', { requestId: 'ask', action: 'Bash', summary: 'Deploy' })
  await until(() => chat.summary()?.status === 'awaiting_approval', 'the card')
  void chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'dry run first', steer: true, declines: 'ask' })
  await until(() => Boolean(chat.landed('dry run first')), 'the reply')
  assert.deepEqual(chat.provider.resolved, ['ask'])
  assert.deepEqual(
    chat.provider.steers.map((steer) => steer.message),
    ['dry run first'],
  )
  chat.provider.finish(first.turnId)
  assert.equal((await first.settled).ok, true)
})

for (const heard of [true, false])
  test(`words skip a question that the agent waits on, ${heard ? 'and go with the refusal' : 'and follow it where the refusal carries none'}`, async () => {
    const chat = await setup()
    const reasons: string[] = []
    chat.provider.adapter.declineWith = ({ reason }) => {
      reasons.push(reason)
      return true
    }
    chat.provider.adapter.hearsRefusal = () => heard
    const first = await chat.sendRunning('paint it')
    chat.provider.emit(first.turnId, 'approval_requested', {
      requestId: 'ask',
      kind: 'question',
      questions: [{ question: 'Which colour?', options: [{ label: 'Red' }] }],
    })
    await until(() => chat.summary()?.status === 'awaiting_approval', 'the question')
    void chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'leave it bare', steer: true, declines: 'ask' })
    await until(() => Boolean(chat.landed('leave it bare')), 'the words')
    assert.deepEqual(reasons, heard ? ['leave it bare'] : [])
    assert.deepEqual(chat.provider.resolved, heard ? [] : ['ask'])
    assert.deepEqual(
      chat.provider.steers.map((steer) => steer.message),
      heard ? [] : ['leave it bare'],
    )
    chat.provider.finish(first.turnId)
    assert.equal((await first.settled).ok, true)
  })

for (const end of ['a Stop', 'a failure', 'its own end', 'an answer'] as const)
  test(`a second card, left in the turn that a refusal with words ended, is settled by ${end}`, async () => {
    const chat = await setup()
    chat.provider.adapter.declineWith = () => true
    const first = await chat.sendRunning('deploy it')
    for (const requestId of ['A', 'B'])
      chat.provider.emit(first.turnId, 'approval_requested', { requestId, action: 'Bash', summary: requestId })
    await until(() => chat.events.filter((next) => next.type === 'approval_requested').length === 2, 'the cards')
    void chat.runtime.sendTurn({ sessionId: chat.sessionId, message: 'dry run', steer: true, declines: 'A' })
    await until(() => Boolean(chat.landed('dry run')), 'the reply')
    chat.provider.emit(first.turnId, 'approval_resolved', { requestId: 'A', approved: false })
    const resolved = (requestId: string) =>
      chat.events.find((next) => next.type === 'approval_resolved' && next.payload?.requestId === requestId)?.payload
    await until(() => Boolean(resolved('A')), 'the refusal')
    const cards = () => deriveConversationRows(projectConversation(chat.events)).pending.map((card) => card.id)
    assert.deepEqual(cards(), ['B'], 'the other card still waits, and is shown')

    if (end === 'a Stop') {
      await chat.runtime.interrupt({ sessionId: chat.sessionId })
      // What the agent says as it lets go of the request comes too late.
      chat.provider.emit(first.turnId, 'approval_resolved', { requestId: 'B', approved: false })
      chat.provider.streams.get(first.turnId)!.end()
    } else if (end === 'a failure') {
      chat.provider.emit(first.turnId, 'turn_failed', { reason: 'provider', message: 'The agent has gone.' })
      chat.provider.streams.get(first.turnId)!.end()
    } else {
      if (end === 'an answer') {
        const answer = await chat.runtime.respondToRequest({
          sessionId: chat.sessionId,
          requestId: 'B',
          approved: true,
        })
        assert.equal(answer.ok, true)
        chat.provider.emit(first.turnId, 'approval_resolved', { requestId: 'B', approved: true })
      }
      chat.provider.finish(first.turnId)
    }
    await first.settled
    assert.equal(resolved('B')?.approved, end === 'an answer')
    assert.equal(resolved('B')?.cancelled, end === 'an answer' ? undefined : true)
    const shown = projectConversation(chat.events)
    assert.equal(shown.awaitingApproval, false)
    const card = shown.entries.find((entry) => entry.kind === 'approval' && entry.requestId === 'B')
    assert.equal(card?.kind === 'approval' && card.status, end === 'an answer' ? 'approved' : 'cancelled')
    assert.equal(chat.events.filter((next) => next.type === 'approval_resolved').length, 2, 'each is settled once')
  })
