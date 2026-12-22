import { testChatDatabase } from '../../tests/studio-database'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'

import { ConversationRuntime } from './conversation-runtime'
import { createCodexConversationProvider } from './providers/codex-conversation-provider'
import type { CodexRpcOptions } from './providers/codex-json-rpc'
import type { ConversationEvent } from '../shared/conversation-runtime'

const runtimes = new Set<ConversationRuntime>()
const roots = new Set<string>()

afterEach(async () => {
  await Promise.all(Array.from(runtimes, (runtime) => runtime.shutdown().catch(() => undefined)))
  runtimes.clear()
  await Promise.all(Array.from(roots, (root) => rm(root, { recursive: true, force: true })))
  roots.clear()
})

/**
 * A chat on the Codex adapter, over a stand-in for Codex's app-server that
 * keeps a goal and lets the test say what Codex sends.
 */
async function codexChat() {
  let connection: CodexRpcOptions | undefined
  const calls: Array<{ method: string; params: unknown }> = []
  let goal: { objective: string; status: string } | null = null
  const adapter = createCodexConversationProvider({
    resolveExecutable: async () => '/usr/bin/codex',
    buildEnv: async () => ({}),
    createTransport(options) {
      connection = options
      return {
        pid: 123,
        async request(method, params) {
          calls.push({ method, params })
          const asked = (params ?? {}) as { objective?: string; status?: string }
          if (method === 'account/read') return { requiresOpenaiAuth: true, account: { type: 'chatgpt' } }
          if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'native-thread' } }
          if (method === 'turn/start') return { turn: { id: 'native-turn' } }
          if (method === 'skills/list') return { data: [] }
          if (method === 'thread/goal/get') return { goal }
          if (method === 'thread/goal/set') {
            goal = { objective: asked.objective ?? goal?.objective ?? '', status: asked.status ?? 'active' }
            return { goal: { threadId: 'native-thread', ...goal } }
          }
          if (method === 'turn/interrupt') {
            const turnId = (params as { turnId: string }).turnId
            await connection!.onMessage({
              method: 'turn/completed',
              params: { threadId: 'native-thread', turn: { id: turnId, status: 'interrupted' } },
            })
          }
          return {}
        },
        notify: () => undefined,
        respond: () => undefined,
        reject: () => undefined,
        close: () => undefined,
      }
    },
  })
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
    secretStore: {
      getStatus: async () => ({ ok: false, message: 'unused' }),
    },
  })
  runtimes.add(runtime)
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'builddog-codex-chat-'))
  roots.add(workspaceRoot)
  const events: ConversationEvent[] = []
  runtime.onEvent((event) => events.push(event))
  const start = async () => {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'codex-agent',
      modelId: 'gpt-6-sol',
    })
    if (!started.ok) throw new Error(started.message)
    return started.session
  }
  const { sessionId } = await start()
  const send = (message: string, options: { steer?: boolean; mode?: 'ask' } = {}) =>
    runtime.sendTurn({ sessionId, message, ...options })
  const status = () => {
    const listed = runtime.listSessions()
    return listed.ok ? listed.sessions.find((session) => session.sessionId === sessionId)?.status : undefined
  }
  // What Codex sends: several lines are read off one chunk, one after another.
  const codex = async (...messages: Array<{ method: string; params: Record<string, unknown> }>) => {
    for (const message of messages) await connection!.onMessage(message)
  }
  const turnStarted = (id: string) => ({ method: 'turn/started', params: { threadId: 'native-thread', turn: { id } } })
  const said = (id: string, delta: string) => ({
    method: 'item/agentMessage/delta',
    params: { threadId: 'native-thread', itemId: `${id}-msg`, delta },
  })
  const turnCompleted = (id: string) => ({
    method: 'turn/completed',
    params: { threadId: 'native-thread', turn: { id, status: 'completed' } },
  })
  return { runtime, start, sessionId, calls, events, send, status, codex, turnStarted, said, turnCompleted }
}

async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) await new Promise((r) => setTimeout(r, 5))
  expect(condition()).toBe(true)
}

test('a turn Codex starts toward its goal as the last one ends keeps the chat working, as a turn of its own', async () => {
  const chat = await codexChat()
  const setting = chat.send('/goal make the parser tests pass')
  await until(() => chat.calls.some((call) => call.method === 'thread/goal/set'))
  await chat.codex(chat.turnStarted('goal-1'), chat.said('goal-1', 'Running the tests.'))
  // Codex starts its next turn the moment it ends this one.
  await chat.codex(chat.turnCompleted('goal-1'), chat.turnStarted('goal-2'), chat.said('goal-2', 'Two still fail.'))
  expect((await setting).ok).toBe(true)
  await until(() =>
    chat.events.some((event) => event.type === 'content_delta' && event.payload?.text === 'Two still fail.'),
  )
  expect(chat.status()).toBe('active')
  const turns = chat.events.filter((event) => event.type === 'turn_started').map((event) => event.payload?.turnId)
  expect(turns).toHaveLength(2)
  expect(chat.events.filter((event) => event.type === 'user_message')).toHaveLength(1)
  await chat.codex(chat.turnCompleted('goal-2'))
  await until(() => chat.status() === 'ready')
  // The sidebar's preview is the newest turn's reply, not the two run together.
  const listed = chat.runtime.listSessions()
  expect(listed.ok ? listed.sessions[0]?.lastAssistantText : undefined).toBe('Two still fail.')
  expect(
    chat.events
      .filter((event) => event.type === 'turn_completed')
      .map((event) => [event.payload?.turnId === turns[1], event.payload?.text]),
  ).toEqual([
    [false, 'Running the tests.'],
    [true, 'Two still fail.'],
  ])
})

test('a message sent while Codex works toward its goal by itself waits, and goes once that turn ends', async () => {
  const chat = await codexChat()
  const setting = chat.send('/goal make the parser tests pass')
  await until(() => chat.calls.some((call) => call.method === 'thread/goal/set'))
  await chat.codex(chat.turnStarted('goal-1'), chat.turnCompleted('goal-1'), chat.turnStarted('goal-2'))
  await setting
  await until(() => chat.events.filter((event) => event.type === 'turn_started').length === 2)
  const refused = await chat.send('Also check the lexer.')
  expect(refused).toMatchObject({ ok: false, code: 'busy' })
  expect(chat.calls.filter((call) => call.method === 'turn/start')).toHaveLength(0)
  await chat.codex(chat.turnCompleted('goal-2'))
  await until(() => chat.status() === 'ready')
  const sending = chat.send('Also check the lexer.')
  await until(() => chat.calls.some((call) => call.method === 'turn/start'))
  await chat.codex(chat.turnCompleted('native-turn'))
  expect((await sending).ok).toBe(true)
})

test('Stop on a turn Codex started toward its goal pauses the goal, then ends the turn', async () => {
  const chat = await codexChat()
  const setting = chat.send('/goal make the parser tests pass')
  await until(() => chat.calls.some((call) => call.method === 'thread/goal/set'))
  await chat.codex(chat.turnStarted('goal-1'), chat.turnCompleted('goal-1'), chat.turnStarted('goal-2'))
  await setting
  await until(() => chat.status() === 'active' && chat.events.filter((e) => e.type === 'turn_started').length === 2)
  expect((await chat.runtime.interrupt({ sessionId: chat.sessionId })).ok).toBe(true)
  expect(
    chat.calls
      .filter((call) => call.method === 'turn/interrupt' || call.method === 'thread/goal/set')
      .map((call) => [call.method, (call.params as { status?: string; turnId?: string }).status ?? null]),
  ).toEqual([
    ['thread/goal/set', 'active'],
    ['thread/goal/set', 'paused'],
    ['turn/interrupt', null],
  ])
  expect((chat.calls.at(-1)?.params as { turnId?: string }).turnId).toBe('goal-2')
  expect(chat.status()).toBe('ready')
})

test('a message steered into a Codex turn joins it, and the turn Codex starts after it still reaches the chat', async () => {
  const chat = await codexChat()
  const sending = chat.send('Build the page.')
  await until(() => chat.calls.some((call) => call.method === 'turn/start'))
  await chat.codex(chat.turnStarted('native-turn'), chat.said('native-turn', 'Making it red.'))
  await until(() => chat.events.some((event) => event.type === 'content_delta'))
  const steering = chat.send('Make it blue.', { steer: true })
  await until(() => chat.events.filter((event) => event.type === 'user_message').length === 2)
  expect(chat.calls.find((call) => call.method === 'turn/steer')?.params).toMatchObject({
    expectedTurnId: 'native-turn',
    input: [{ type: 'text', text: 'Make it blue.' }],
  })
  await chat.codex(chat.turnCompleted('native-turn'), chat.turnStarted('own-turn'), chat.said('own-turn', 'Going on.'))
  expect((await sending).ok).toBe(true)
  expect((await steering).ok).toBe(true)
  await until(() => chat.events.some((event) => event.payload?.text === 'Going on.'))
  await chat.codex(chat.turnCompleted('own-turn'))
  await until(() => chat.status() === 'ready')
})

// Codex 0.179.0's own question that it does not wait for, with the ids changed.
const asyncQuestion = () => ({
  method: 'item/completed',
  params: {
    threadId: 'native-thread',
    turnId: 'native-turn',
    item: {
      type: 'agentMessage',
      moderation: null,
      id: 'call_1',
      text: 'Should the page be Red or Blue?\n- Red\n- Blue',
      phase: 'final_answer',
      memoryCitation: null,
      delivery: 'async',
      questions: [{ title: 'Should the page be Red or Blue?', options: ['Red', 'Blue'] }],
    },
    contentTokenCount: null,
    completedAtMs: 1797965391216,
  },
})
const QUESTION = 'Should the page be Red or Blue?'

async function askedWithoutWaiting() {
  const chat = await codexChat()
  const sending = chat.send('Build the page.', { mode: 'ask' })
  await until(() => chat.calls.some((call) => call.method === 'turn/start'))
  await chat.codex(chat.turnStarted('native-turn'), asyncQuestion(), chat.said('native-turn', 'Working on it.'))
  await until(() => chat.events.some((event) => event.type === 'content_delta'))
  const asked = chat.events.find((event) => event.type === 'approval_requested')!
  const answer = (approved: boolean) =>
    chat.runtime.respondToRequest({
      sessionId: chat.sessionId,
      requestId: asked.payload!.requestId as string,
      approved,
      ...(approved ? { answers: { [QUESTION]: 'Blue' } } : {}),
    })
  const phase = () => {
    const listed = chat.runtime.listSessions()
    return listed.ok ? listed.sessions[0]?.phase : undefined
  }
  return { ...chat, sending, asked, answer, phase }
}

test('a question Codex does not wait for shows as a card, and its answer steers the turn that is running', async () => {
  const chat = await askedWithoutWaiting()
  expect(chat.asked.payload).toMatchObject({
    action: 'AskUserQuestion',
    kind: 'question',
    blocking: false,
    questions: [{ question: QUESTION, multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }],
  })
  // The card says it all, so the message is not written out under it as well.
  expect(chat.events.some((event) => String(event.payload?.text ?? '').includes(QUESTION))).toBe(false)
  // The chat waits on the person, and the turn does not.
  expect(chat.phase()).toBe('waiting_for_input')
  expect(chat.status()).toBe('active')
  // Two answers at once: the second is refused rather than sent again.
  const [first, second] = await Promise.all([chat.answer(true), chat.answer(true)])
  expect([first.ok, second.ok]).toEqual([true, false])
  expect(chat.calls.filter((call) => call.method === 'turn/steer').map((call) => call.params)).toMatchObject([
    { expectedTurnId: 'native-turn', input: [{ type: 'text', text: 'Blue' }] },
  ])
  expect(chat.events.find((event) => event.type === 'approval_resolved')?.payload).toMatchObject({
    requestId: chat.asked.payload?.requestId,
    approved: true,
    answers: { [QUESTION]: 'Blue' },
  })
  expect(chat.phase()).toBe('running')
  expect((await chat.answer(true)).ok).toBe(false)
  await chat.codex(chat.turnCompleted('native-turn'))
  expect((await chat.sending).ok).toBe(true)
})

test('answered once the turn is over, the question goes to Codex as the next message, in the mode it was asked in', async () => {
  const chat = await askedWithoutWaiting()
  await chat.codex(chat.turnCompleted('native-turn'))
  await chat.sending
  expect(chat.status()).toBe('ready')
  expect(chat.phase()).toBe('waiting_for_input')
  expect(chat.events.some((event) => event.type === 'approval_resolved')).toBe(false)
  // Settles as the message goes in, not when the turn it opens is over.
  expect((await chat.answer(true)).ok).toBe(true)
  await until(() => chat.calls.filter((call) => call.method === 'turn/start').length === 2)
  expect(chat.calls.filter((call) => call.method === 'turn/start').at(-1)?.params).toMatchObject({
    input: [{ type: 'text', text: 'Blue' }],
    sandboxPolicy: { type: 'readOnly' },
  })
  await chat.codex(chat.turnCompleted('native-turn'))
  await until(() => chat.status() === 'ready')
  expect(chat.phase()).toBe('completed')
})

test('a question that nobody waits for is dismissed without a word to Codex', async () => {
  const chat = await askedWithoutWaiting()
  await chat.codex(chat.turnCompleted('native-turn'))
  await chat.sending
  expect((await chat.answer(false)).ok).toBe(true)
  expect(chat.events.at(-1)).toMatchObject({ type: 'approval_resolved', payload: { approved: false } })
  expect(chat.calls.filter((call) => call.method === 'turn/start')).toHaveLength(1)
  expect(chat.phase()).toBe('completed')
})

test('a question still open when the session ends is answered in the next one', async () => {
  const chat = await askedWithoutWaiting()
  await chat.codex(chat.turnCompleted('native-turn'))
  await chat.sending
  await chat.runtime.stopSession({ sessionId: chat.sessionId })
  const again = await chat.start()
  expect(again.phase).toBe('waiting_for_input')
  const answered = await chat.runtime.respondToRequest({
    sessionId: again.sessionId,
    requestId: chat.asked.payload!.requestId as string,
    approved: true,
    answers: { [QUESTION]: 'Red' },
  })
  expect(answered.ok).toBe(true)
  await until(() => chat.calls.filter((call) => call.method === 'turn/start').length === 2)
  expect(chat.calls.at(-1)?.params).toMatchObject({ sandboxPolicy: { type: 'readOnly' } })
  await chat.codex(chat.turnCompleted('native-turn'))
})
