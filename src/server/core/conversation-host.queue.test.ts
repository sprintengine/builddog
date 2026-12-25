import { testChatDatabase } from '../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'

import type { ConversationCommand, ConversationQueuedMessage } from '../../../packages/conversation-protocol/src/public'
import { SUBAGENT_TASK_ORIGIN } from '../../main/conversation-launch-service'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { createMockConversationProvider } from '../../main/providers/mock-conversation-provider'
import type { ConversationProviderAdapter } from '../../main/providers/conversation-provider-adapter'
import type { ScheduledMessages } from '../../main/scheduled-messages/scheduled-messages'
import type {
  ConversationEvent,
  ConversationEventType,
  ConversationMessageOrigin,
  ConversationPermissionPreset,
} from '../../shared/conversation-runtime'
import { residentRoutineMessage } from '../../shared/residents'
import { createStudioScheduledMessages, studioHeldMessages } from './studio-scheduled-messages'
import { createConversationGatewayHost, type ConversationCommandOptions } from './conversation-host'

// The queue of a chat, as the devices that share it act on it: each message a
// turn of its own, a command never in a running turn, one sent now or moved.
// The runtime, the host and the scheduled messages are the real ones; the
// provider holds each turn open until the test ends it.

async function fixture(options: { steer: boolean; saved?: string; preset?: ConversationPermissionPreset }) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'conversation-queue-'))
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  const turns: Array<{ message: string; end: (asking?: boolean) => void }> = []
  const steers: string[] = []
  const stoppedTasks: string[] = []
  let steersRefused = 0
  let refusing = false
  let own: ((type: ConversationEventType, payload: object) => void) | null = null
  const base = createMockConversationProvider({ steer: options.steer })
  const adapter: ConversationProviderAdapter = {
    ...base,
    sessions: 'stateful',
    capabilities: { ...base.capabilities!, steer: options.steer },
    startSession: (input) => {
      own = (type, payload) =>
        input.onSessionEvent!({
          id: '',
          sessionId: input.sessionId,
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          providerId: input.providerId,
          modelId: input.modelId,
          createdAt: 1,
          type,
          payload,
        } as ConversationEvent)
      return base.startSession(input)
    },
    setPermissionPreset: async () => ({ ok: true }),
    stopBackgroundTasks: async (sessionId) => {
      stoppedTasks.push(sessionId)
      own!('session_updated', { backgroundTasks: [] })
      return true
    },
    sendTurn: async function* (input) {
      const event = (type: ConversationEventType, payload: object = {}) => ({
        id: '',
        sessionId: input.sessionId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        providerId: input.providerId,
        modelId: input.modelId,
        createdAt: 1,
        type,
        payload: { turnId: input.turnId, ...payload },
      })
      yield event('turn_started')
      const asking = await new Promise<boolean>((resolve) => {
        turns.push({ message: input.message, end: (ask = false) => resolve(ask) })
        input.signal?.addEventListener('abort', () => resolve(false), { once: true })
      })
      if (asking)
        yield event('approval_requested', {
          requestId: 'open',
          kind: 'question',
          action: 'AskUserQuestion',
          blocking: false,
          questions: [
            { question: 'Which colour?', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] },
          ],
        })
      yield event('turn_completed')
    },
    ...(options.steer
      ? {
          steer: async (input) => {
            if (refusing) {
              steersRefused += 1
              return { ok: false as const, message: 'Not now.' }
            }
            steers.push(input.message)
            return { ok: true as const }
          },
        }
      : {}),
  }
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
  })
  let scheduled: ScheduledMessages | null = null
  let file: string | null = options.saved ?? null
  const hostAs = (registry: { sendOrigin?: ConversationMessageOrigin } = {}) =>
    createConversationGatewayHost(
      runtime,
      (id) => (id === key.workspaceId ? workspaceRoot : null),
      () => [{ workspaceRoot, workspaceId: key.workspaceId }],
      () => 'bypass',
      () => null,
      async () => null,
      {},
      { heldMessages: studioHeldMessages(() => scheduled!, workspaceRoot), ...registry },
    )
  const host = hostAs()
  let now = Date.now()
  scheduled = createStudioScheduledMessages({
    dataDir: workspaceRoot,
    conversations: {
      listSessions: () => runtime.listSessions(),
      onEvent: (listener) => runtime.onEvent(listener),
    },
    workspaceRecord: (workspaceId) => (workspaceId === key.workspaceId ? { agents: { agent: {} } } : null),
    createHost: () => host,
    storage: {
      read: async () => file,
      write: async (body) => void (file = body),
    },
    now: () => now,
  })
  await scheduled.start()
  const started = await runtime.startSession({
    ...key,
    providerId: adapter.id,
    modelId: 'mock-model',
    permissionPreset: options.preset ?? 'bypass',
  })
  assert.ok(started.ok)
  let list: ConversationQueuedMessage[] = []
  host.watchQueued!(key, (messages) => (list = messages))
  let ids = 0
  return {
    turns,
    steers,
    stoppedTasks,
    /** The agent refuses a message for its running turn from here on. */
    refuseSteers: () => void (refusing = true),
    steersRefused: () => steersRefused,
    /** What the agent does by itself, outside a turn that a message opened. */
    own: (type: ConversationEventType, payload: object) => own!(type, payload),
    session: () => {
      const listed = runtime.listSessions()
      assert.ok(listed.ok)
      return listed.sessions[0]!
    },
    command: (command: ConversationCommand, device = 'phone') => host.command(key, device, `command-${++ids}`, command),
    /** The same chat reached by an agent's tools, or by the app itself, rather than by a person. */
    asAgent: (command: ConversationCommand, reason: ConversationMessageOrigin['reason'] = 'agent-message') =>
      hostAs({ sendOrigin: { kind: 'studio', reason } }).command(key, 'agent', `command-${++ids}`, command),
    /** An agent's message that waits for the turn's end, held to a limit. */
    limited: (text: string, options: ConversationCommandOptions) =>
      hostAs({ sendOrigin: { kind: 'studio', reason: 'agent-message' } }).command(
        key,
        'agent',
        `command-${++ids}`,
        queue(text),
        undefined,
        options,
      ),
    texts: () => list.map((message) => message.text),
    held: () => list.filter((message) => message.onHold).map((message) => message.text),
    saved: async () => {
      await scheduled!.flush()
      return file
    },
    schedule: (text: string) => scheduled!.scheduleFrom(key, text, now + 1_000, 'timed'),
    of: (text: string) => list.find((message) => message.text === text)!,
    /** The clock moves on past every wait, as it does while the turn's end settles. */
    later: () => {
      now += 60_000
      scheduled!.wake()
    },
    cleanup: async () => {
      await scheduled!.dispose()
      await runtime.shutdown()
      await rm(workspaceRoot, { recursive: true, force: true })
    },
  }
}
type Chat = Awaited<ReturnType<typeof fixture>>

const queue = (message: string): ConversationCommand => ({ kind: 'send', message, queue: true })

/** The chat's next turn, once it runs. */
async function nextTurn(chat: Chat, count: number) {
  await vi.waitFor(() => {
    chat.later()
    assert.equal(chat.turns.length, count)
  })
  return chat.turns[count - 1]!
}

test('a command sent into a running turn waits in the queue, and each queued message is a turn of its own', async () => {
  const chat = await fixture({ steer: true })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    const first = await nextTurn(chat, 1)
    const command = await chat.command({ kind: 'send', message: '/compact', steer: true })
    assert.equal(command.ok, true)
    assert.match(command.notice ?? '', /queued/)
    await chat.command(queue('Then the docs'), 'laptop')
    assert.deepEqual(chat.texts(), ['/compact', 'Then the docs'])
    assert.equal(chat.of('/compact').command, true, 'the list says it is one')
    assert.equal(chat.of('Then the docs').command, undefined)
    assert.deepEqual(chat.steers, [])
    first.end()
    const second = await nextTurn(chat, 2)
    assert.equal(second.message, '/compact')
    second.end()
    assert.equal((await nextTurn(chat, 3)).message, 'Then the docs')
    assert.deepEqual(chat.texts(), [])
  } finally {
    await chat.cleanup()
  }
})

test('one queued message is sent now into the turn, and a command sent now stops the turn and goes next', async () => {
  const chat = await fixture({ steer: true })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    await nextTurn(chat, 1)
    for (const text of ['One', 'Two', '/compact']) await chat.command(queue(text))
    assert.equal((await chat.command({ kind: 'sendQueuedNow', queuedId: chat.of('Two').id })).ok, true)
    await vi.waitFor(() => assert.deepEqual(chat.steers, ['Two']))
    assert.deepEqual(chat.texts(), ['One', '/compact'], 'the others wait on')
    assert.equal((await chat.command({ kind: 'sendQueuedNow', queuedId: chat.of('/compact').id })).ok, true)
    assert.equal((await nextTurn(chat, 2)).message, '/compact')
    assert.deepEqual(chat.steers, ['Two'], 'a command is never steered')
    assert.deepEqual(chat.texts(), ['One'])
  } finally {
    await chat.cleanup()
  }
})

test('an agent that takes nothing mid-turn is stopped for the message sent now, which goes ahead of the others', async () => {
  const chat = await fixture({ steer: false })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    await nextTurn(chat, 1)
    for (const text of ['One', 'Two']) await chat.command(queue(text))
    assert.equal((await chat.command({ kind: 'sendQueuedNow', queuedId: chat.of('Two').id })).ok, true)
    assert.equal((await nextTurn(chat, 2)).message, 'Two')
    assert.deepEqual(chat.texts(), ['One'])
    const gone = await chat.command({ kind: 'sendQueuedNow', queuedId: 'sm-gone' })
    assert.equal(gone.ok, false)
    assert.equal(chat.turns.length, 2, 'the turn is not stopped for a message that is not there')
  } finally {
    await chat.cleanup()
  }
})

test('one device moves a queued message and another sees the new order', async () => {
  const chat = await fixture({ steer: false })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    await nextTurn(chat, 1)
    for (const text of ['One', 'Two', 'Three']) await chat.command(queue(text))
    const moved = { kind: 'moveQueued' as const, queuedId: chat.of('Three').id, beforeId: chat.of('One').id }
    assert.equal((await chat.command(moved, 'laptop')).ok, true)
    assert.deepEqual(chat.texts(), ['Three', 'One', 'Two'])
    assert.equal((await chat.command({ kind: 'moveQueued', queuedId: chat.of('Three').id })).ok, true)
    assert.deepEqual(chat.texts(), ['One', 'Two', 'Three'])
    const late = await chat.command({ kind: 'moveQueued', queuedId: 'sm-gone' })
    assert.equal(late.ok, false)
  } finally {
    await chat.cleanup()
  }
})

/** Waits past every timer, as long as the queue would need to send one more. */
async function staysAt(chat: Chat, count: number) {
  for (let i = 0; i < 5; i += 1) {
    chat.later()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.equal(chat.turns.length, count)
}

/** A chat stopped by the person with One, Two and Three waiting. */
async function stopped(options: { steer: boolean } = { steer: false }) {
  const chat = await fixture(options)
  void chat.command({ kind: 'send', message: 'Fix the tests' })
  await nextTurn(chat, 1)
  for (const text of ['One', 'Two', 'Three']) await chat.command(queue(text))
  assert.deepEqual(chat.held(), [])
  assert.equal((await chat.command({ kind: 'interrupt' })).ok, true)
  return chat
}

test("a person's Stop holds the queue, and Resume lets it go on in order", async () => {
  const chat = await stopped()
  try {
    await staysAt(chat, 1)
    assert.deepEqual(chat.held(), ['One', 'Two', 'Three'])
    assert.equal((await chat.command({ kind: 'resumeQueued' }, 'laptop')).ok, true)
    const one = await nextTurn(chat, 2)
    assert.equal(one.message, 'One')
    assert.deepEqual(chat.held(), [])
    one.end()
    assert.equal((await nextTurn(chat, 3)).message, 'Two')
  } finally {
    await chat.cleanup()
  }
})

test('a new message after a Stop goes first, sent or queued, and the held ones follow it', async () => {
  // An older client still queues it, as there are messages before it.
  for (const send of [{ kind: 'send' as const, message: 'New' }, queue('New')]) {
    const chat = await stopped()
    try {
      await staysAt(chat, 1)
      void chat.command(send)
      const fresh = await nextTurn(chat, 2)
      assert.equal(fresh.message, 'New')
      assert.deepEqual(chat.held(), [])
      assert.deepEqual(chat.texts(), ['One', 'Two', 'Three'])
      fresh.end()
      assert.equal((await nextTurn(chat, 3)).message, 'One')
    } finally {
      await chat.cleanup()
    }
  }
})

test('Send now on a held message sends that one, and the rest stay held', async () => {
  const chat = await stopped()
  try {
    assert.equal((await chat.command({ kind: 'sendQueuedNow', queuedId: chat.of('Two').id })).ok, true)
    const two = await nextTurn(chat, 2)
    assert.equal(two.message, 'Two')
    two.end()
    await staysAt(chat, 2)
    assert.deepEqual(chat.held(), ['One', 'Three'])
  } finally {
    await chat.cleanup()
  }
})

test("Stop and send, a turn that ends, and an agent's interrupt hold nothing", async () => {
  const chat = await fixture({ steer: false })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    await nextTurn(chat, 1)
    for (const text of ['One', 'Two', 'Three']) await chat.command(queue(text))
    await chat.command({ kind: 'sendQueuedNow', queuedId: chat.of('Two').id })
    assert.equal((await nextTurn(chat, 2)).message, 'Two')
    assert.deepEqual(chat.held(), [])
    chat.turns[1]!.end()
    assert.equal((await nextTurn(chat, 3)).message, 'One', 'the ones behind it go on')
    assert.equal((await chat.asAgent({ kind: 'interrupt' })).ok, true)
    assert.equal((await nextTurn(chat, 4)).message, 'Three')
  } finally {
    await chat.cleanup()
  }
})

test('a message scheduled for a time goes past a held queue, and does not let it go', async () => {
  const chat = await stopped()
  try {
    assert.equal(chat.schedule('On time').ok, true)
    const timed = await nextTurn(chat, 2)
    assert.equal(timed.message, 'On time')
    timed.end()
    await staysAt(chat, 2)
    assert.deepEqual(chat.held(), ['One', 'Two', 'Three'])
  } finally {
    await chat.cleanup()
  }
})

test("a long-lived agent's routine that comes due goes ahead of a held queue, and leaves it held", async () => {
  const chat = await stopped()
  try {
    const routine = residentRoutineMessage('Prices', 'Look at the price.')
    assert.equal((await chat.command(queue(routine))).ok, true)
    const due = await nextTurn(chat, 2)
    assert.equal(due.message, routine)
    due.end()
    await staysAt(chat, 2)
    assert.deepEqual(chat.held(), ['One', 'Two', 'Three'])
  } finally {
    await chat.cleanup()
  }
})

test("another agent's queued message goes ahead of a held queue, and leaves it held", async () => {
  const chat = await stopped()
  try {
    void chat.command({ kind: 'sendQueuedNow', queuedId: chat.of('One').id })
    const one = await nextTurn(chat, 2)
    // Queued, and held in place of a steer that this chat's agent does not take.
    assert.equal((await chat.asAgent(queue('From an agent'))).ok, true)
    assert.equal((await chat.asAgent({ kind: 'send', message: 'And again', steer: true })).ok, true)
    assert.deepEqual(chat.texts(), ['From an agent', 'And again', 'Two', 'Three'])
    assert.deepEqual(chat.held(), ['Two', 'Three'])
    one.end()
    const first = await nextTurn(chat, 3)
    assert.equal(first.message, 'From an agent')
    first.end()
    const second = await nextTurn(chat, 4)
    assert.equal(second.message, 'And again')
    second.end()
    await staysAt(chat, 4)
    assert.deepEqual(chat.held(), ['Two', 'Three'])
  } finally {
    await chat.cleanup()
  }
})

test('words that decline a request go next, ahead of the queue, where the agent takes none in the turn', async () => {
  const chat = await fixture({ steer: false })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    const first = await nextTurn(chat, 1)
    await chat.command(queue('Later'))
    const reply = await chat.command({ kind: 'send', message: 'Not like that', steer: true, declines: 'ask' })
    assert.equal(reply.ok, true)
    assert.match(reply.notice ?? '', /queued/)
    assert.deepEqual(chat.texts(), ['Not like that', 'Later'])
    first.end()
    assert.equal((await nextTurn(chat, 2)).message, 'Not like that')
  } finally {
    await chat.cleanup()
  }
})

test('words queued for a request that is declined already go ahead of the queue', async () => {
  const chat = await fixture({ steer: false })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    const first = await nextTurn(chat, 1)
    await chat.command(queue('Later'))
    assert.equal(
      (await chat.command({ kind: 'send', message: 'Not like that', queue: true, declines: 'ask' })).ok,
      true,
    )
    assert.deepEqual(chat.texts(), ['Not like that', 'Later'])
    first.end()
    assert.equal((await nextTurn(chat, 2)).message, 'Not like that')
  } finally {
    await chat.cleanup()
  }
})

test('a restart keeps a held queue held', async () => {
  const before = await stopped()
  const saved = await before.saved()
  await before.cleanup()
  const chat = await fixture({ steer: false, saved: saved! })
  try {
    await staysAt(chat, 0)
    assert.deepEqual(chat.held(), ['One', 'Two', 'Three'])
    await chat.command({ kind: 'resumeQueued' })
    assert.equal((await nextTurn(chat, 1)).message, 'One')
  } finally {
    await chat.cleanup()
  }
})

test('a message that the running turn refuses waits in the queue once, and is sent once', async () => {
  const chat = await fixture({ steer: true })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    const first = await nextTurn(chat, 1)
    chat.refuseSteers()
    assert.equal((await chat.command({ kind: 'send', message: 'And the docs', steer: true })).ok, true)
    assert.equal(chat.steersRefused(), 1)
    assert.deepEqual(chat.texts(), ['And the docs'])
    // Sent now from the list, it is refused again and keeps its place.
    await chat.command({ kind: 'sendQueuedNow', queuedId: chat.of('And the docs').id })
    await vi.waitFor(() => assert.equal(chat.steersRefused(), 2))
    await staysAt(chat, 1)
    assert.deepEqual(chat.texts(), ['And the docs'])
    first.end()
    const second = await nextTurn(chat, 2)
    assert.equal(second.message, 'And the docs')
    assert.deepEqual(chat.texts(), [])
    second.end()
    await staysAt(chat, 2)
    assert.deepEqual(chat.steers, [])
  } finally {
    await chat.cleanup()
  }
})

/** Two messages held by a Stop, in a chat whose last turn left a question that it did not wait for. */
async function heldBesideQuestion() {
  const chat = await fixture({ steer: false })
  void chat.command({ kind: 'send', message: 'Fix the tests' })
  const first = await nextTurn(chat, 1)
  for (const text of ['One', 'Two']) await chat.command(queue(text))
  await chat.command({ kind: 'interrupt' })
  await vi.waitFor(() => assert.equal(chat.session().status, 'ready'))
  first.end()
  assert.equal(chat.schedule('On time').ok, true)
  ;(await nextTurn(chat, 2)).end(true)
  await vi.waitFor(() => {
    assert.equal(chat.session().status, 'ready')
    assert.equal(chat.session().phase, 'waiting_for_input')
  })
  await staysAt(chat, 2)
  assert.deepEqual(chat.held(), ['One', 'Two'])
  return chat
}

test('a question that the agent did not wait for does not keep the queue from going on', async () => {
  const chat = await fixture({ steer: false })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    const first = await nextTurn(chat, 1)
    await chat.command(queue('One'))
    first.end(true)
    assert.equal((await nextTurn(chat, 2)).message, 'One')
  } finally {
    await chat.cleanup()
  }
})

test('the answer to a question left open goes first and lets a held queue go on', async () => {
  const chat = await heldBesideQuestion()
  try {
    const answer = { kind: 'answerQuestion' as const, requestId: 'open', answers: { 'Which colour?': 'Blue' } }
    assert.equal((await chat.command(answer)).ok, true)
    const answered = await nextTurn(chat, 3)
    assert.equal(answered.message, 'Blue')
    assert.deepEqual(chat.held(), [])
    answered.end()
    assert.equal((await nextTurn(chat, 4)).message, 'One')
  } finally {
    await chat.cleanup()
  }
})

test('a question that is dismissed leaves the queue held, and Resume still lets it go', async () => {
  const chat = await heldBesideQuestion()
  try {
    const dismissed = await chat.command({ kind: 'resolveApproval', requestId: 'open', decision: 'deny' })
    assert.equal(dismissed.ok, true)
    await staysAt(chat, 2)
    assert.deepEqual(chat.held(), ['One', 'Two'])
    await chat.command({ kind: 'resumeQueued' })
    assert.equal((await nextTurn(chat, 3)).message, 'One')
  } finally {
    await chat.cleanup()
  }
})

test('a task given again after a sign-in, and a turn that the agent starts by itself, leave the queue held', async () => {
  const chat = await stopped()
  try {
    await vi.waitFor(() => assert.equal(chat.session().status, 'ready'))
    void chat.asAgent({ kind: 'send', message: 'Review it' }, SUBAGENT_TASK_ORIGIN.reason)
    const again = await nextTurn(chat, 2)
    assert.equal(again.message, 'Review it')
    again.end()
    await vi.waitFor(() => assert.equal(chat.session().status, 'ready'))
    // As a scheduled run or a background agent that finished wakes Claude.
    chat.own('turn_started', { turnId: 'own' })
    await vi.waitFor(() => assert.equal(chat.session().phase, 'running'))
    chat.own('turn_completed', { turnId: 'own' })
    await vi.waitFor(() => assert.equal(chat.session().phase, 'completed'))
    await staysAt(chat, 2)
    assert.deepEqual(chat.held(), ['One', 'Two', 'Three'])
  } finally {
    await chat.cleanup()
  }
})

test('a Stop between turns ends the background work, and holds no message that is queued later', async () => {
  const chat = await fixture({ steer: false })
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    ;(await nextTurn(chat, 1)).end()
    await vi.waitFor(() => assert.equal(chat.session().status, 'ready'))
    chat.own('session_updated', { backgroundTasks: [{ taskId: 'watch', kind: 'monitor' }] })
    await vi.waitFor(() => assert.equal(chat.session().backgroundTasks?.length, 1))
    assert.equal((await chat.command({ kind: 'interrupt' })).ok, true)
    assert.equal(chat.stoppedTasks.length, 1)
    assert.deepEqual(chat.texts(), [])
    void chat.command({ kind: 'send', message: 'Next' })
    const second = await nextTurn(chat, 2)
    await chat.command(queue('Later'))
    assert.deepEqual(chat.held(), [])
    second.end()
    assert.equal((await nextTurn(chat, 3)).message, 'Later')
  } finally {
    await chat.cleanup()
  }
})

test("an agent's held message keeps its limit, and does not run in a chat that was raised beyond it", async () => {
  const chat = await fixture({ steer: false, preset: 'auto' })
  let saved: string | null
  try {
    void chat.command({ kind: 'send', message: 'Fix the tests' })
    const first = await nextTurn(chat, 1)
    assert.equal((await chat.limited('Deploy it', { limit: 'auto', strictLimit: true })).ok, true)
    saved = await chat.saved()
    // The person's own message has no limit.
    await chat.command(queue('Then the docs'))
    assert.equal((await chat.command({ kind: 'setPermissionPreset', preset: 'bypass' })).ok, true)
    first.end()
    const second = await nextTurn(chat, 2)
    assert.equal(second.message, 'Then the docs')
    assert.deepEqual(chat.texts(), ['Deploy it'])
    assert.match(chat.of('Deploy it').failure ?? '', /runs on "bypass", looser than the "auto"/u)
    second.end()
  } finally {
    await chat.cleanup()
  }
  // Over a restart, in a chat that runs at each level since.
  for (const [preset, runs] of [
    ['bypass', false],
    ['none', false],
    ['auto', true],
  ] as const) {
    const again = await fixture({ steer: false, saved: saved!, preset })
    try {
      if (runs) (await nextTurn(again, 1)).end()
      else {
        await vi.waitFor(() => {
          again.later()
          assert.ok(again.of('Deploy it').failure, preset)
        })
        assert.equal(again.turns.length, 0)
      }
    } finally {
      await again.cleanup()
    }
  }
})
