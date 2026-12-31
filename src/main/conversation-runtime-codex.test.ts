import { testChatDatabase } from '../../tests/studio-database'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'

import { ConversationRuntime } from './conversation-runtime'
import { createCodexConversationProvider } from './providers/codex-conversation-provider'
import { CodexRpcError, type CodexRpcOptions } from './providers/codex-json-rpc'
import type { ConversationEvent } from '../shared/conversation-runtime'
import { projectConversation } from '../../packages/conversation-timeline/src/conversationProjection'
import { deriveConversationRows } from '../../packages/conversation-timeline/src/conversationRows'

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
  let lost = false
  const replies: Array<{ id: string | number; result: unknown }> = []
  // The commands that Codex says run on without a turn.
  const terminals: Array<{ itemId: string; processId: string; command: string }> = []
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
          if (method === 'thread/fork' && lost) throw new CodexRpcError('thread not found')
          if (method === 'thread/fork') return { thread: { id: 'forked-thread' } }
          // The first turn's id, then one of its own for each.
          if (method === 'turn/start') {
            const turns = calls.filter((call) => call.method === 'turn/start').length
            return { turn: { id: turns === 1 ? 'native-turn' : `native-turn-${turns}` } }
          }
          if (method === 'skills/list') return { data: [] }
          if (method === 'thread/goal/get') return { goal }
          if (method === 'thread/goal/set') {
            goal = { objective: asked.objective ?? goal?.objective ?? '', status: asked.status ?? 'active' }
            return { goal: { threadId: 'native-thread', ...goal } }
          }
          if (method === 'thread/backgroundTerminals/list') return { data: [...terminals], nextCursor: null }
          if (method === 'thread/backgroundTerminals/terminate') return { terminated: true }
          if (method === 'turn/interrupt') {
            const turnId = (params as { turnId: string }).turnId
            await connection!.onMessage({
              method: 'turn/completed',
              params: {
                threadId: (params as { threadId: string }).threadId,
                turn: { id: turnId, status: 'interrupted' },
              },
            })
          }
          return {}
        },
        notify: () => undefined,
        respond: (id, result) => replies.push({ id, result }),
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
  const codex = async (...messages: Array<{ id?: number; method: string; params: Record<string, unknown> }>) => {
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
  return {
    // Codex no longer has the thread.
    lose: () => {
      lost = true
    },
    runtime,
    workspaceRoot,
    start,
    sessionId,
    calls,
    replies,
    terminals,
    events,
    send,
    status,
    codex,
    turnStarted,
    said,
    turnCompleted,
  }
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
  expect((await drawn(chat)).phoneCards).toEqual([chat.asked.payload!.requestId])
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
  expect((await drawn(chat)).phoneCards).toEqual([chat.asked.payload!.requestId])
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

// Codex 0.179.0's own shapes for a command and for a subagent, with the ids
// and the folder changed.
const command = (
  id: string,
  script: string,
  state: { status?: string; aggregatedOutput?: string | null; exitCode?: number | null } = {},
  threadId = 'native-thread',
) => ({
  method: state.status ? 'item/completed' : 'item/started',
  params: {
    threadId,
    turnId: 'native-turn',
    item: {
      type: 'commandExecution',
      id,
      pluginId: null,
      scriptPath: null,
      command: `/bin/zsh -lc '${script}'`,
      cwd: '/workspace/app',
      processId: '7014',
      source: 'unifiedExecStartup',
      status: 'inProgress',
      commandActions: [{ type: 'unknown', command: script }],
      aggregatedOutput: null,
      exitCode: null,
      ...state,
    },
  },
})
const written = (itemId: string, delta: string) => ({
  method: 'item/commandExecution/outputDelta',
  params: { threadId: 'native-thread', turnId: 'native-turn', itemId, delta },
})
const spawned = (kind = 'started') => ({
  method: 'item/completed',
  params: {
    threadId: 'native-thread',
    turnId: 'native-turn',
    item: {
      type: 'subAgentActivity',
      model: 'gpt-6-luna',
      reasoningEffort: 'low',
      id: 'call_spawn',
      kind,
      agentThreadId: 'child-thread',
      agentPath: '/root/command_sequence',
    },
  },
})
const childTurn = (method: 'turn/started' | 'turn/completed', status = 'inProgress') => ({
  method,
  params: { threadId: 'child-thread', turn: { id: 'child-turn', rootTurnId: 'native-turn', status, error: null } },
})
const childAsks = (id: number, itemId: string, script: string) => ({
  id,
  method: 'item/commandExecution/requestApproval',
  params: {
    kind: 'command',
    threadId: 'child-thread',
    turnId: 'child-turn',
    itemId,
    startedAtMs: 1797966023776,
    environmentId: 'local',
    command: `/bin/zsh -lc '${script}'`,
    cwd: '/workspace/app',
    commandActions: [{ type: 'unknown', command: script }],
    availableDecisions: ['accept', 'cancel'],
  },
})

type Chat = Awaited<ReturnType<typeof codexChat>>

async function working(...messages: Parameters<Chat['codex']>) {
  const chat = await codexChat()
  const sending = chat.send('Do the work.')
  await until(() => chat.calls.some((call) => call.method === 'turn/start'))
  await chat.codex(chat.turnStarted('native-turn'), ...messages)
  return { ...chat, sending }
}
// The chat as a window or a phone draws it, from the log.
async function drawn(chat: Chat) {
  const read = await chat.runtime.readTranscript({
    workspaceRoot: chat.workspaceRoot,
    workspaceId: 'workspace',
    agentId: 'agent',
  })
  if (!read.ok) throw new Error(read.message)
  const projection = projectConversation(read.events, [])
  const phone = deriveConversationRows(projectConversation(read.events, [], { sessionEndSettlesWork: true }))
  const tools = projection.entries.flatMap((entry) => (entry.kind === 'tool' ? [entry, ...(entry.children ?? [])] : []))
  return {
    projection,
    tool: (id: string) => tools.find((tool) => tool.id === id),
    // The requests that the phone draws a card for.
    phoneCards: phone.pending.map((request) => request.id),
  }
}
async function cardUp(chat: Chat) {
  await until(() => chat.events.some((event) => event.type === 'approval_requested'))
  expect(chat.status()).toBe('awaiting_approval')
  return chat.events.find((event) => event.type === 'approval_requested')!
}
const summary = (chat: Chat) => {
  const listed = chat.runtime.listSessions()
  if (!listed.ok) throw new Error(listed.message)
  return listed.sessions[0]!
}

test('a command that outlives its turn keeps its row open, is named between turns, and reports how it ended', async () => {
  const chat = await working(
    command('exec-ticks', 'ticks'),
    written('exec-ticks', 'tick 1\n'),
    command('exec-gone', 'gone'),
  )
  chat.terminals.push({ itemId: 'exec-ticks', processId: '7014', command: 'ticks' })
  await chat.codex(chat.turnCompleted('native-turn'))
  await chat.sending
  await until(() => summary(chat).backgroundTasks !== undefined)
  expect(chat.status()).toBe('ready')
  expect(summary(chat).backgroundTasks).toEqual([
    { taskId: 'exec-ticks', toolUseId: 'exec-ticks', kind: 'command', description: 'ticks' },
  ])
  await until(() => chat.events.some((event) => event.payload?.toolUseId === 'exec-gone' && !event.payload.name))
  let now = await drawn(chat)
  expect(now.tool('exec-ticks')).toMatchObject({ status: 'running' })
  // Codex does not list it, so it ended without a word.
  expect(now.tool('exec-gone')).toMatchObject({ status: 'done', outputStatus: 'stopped' })
  await chat.codex(
    written('exec-ticks', 'tick 2\n'),
    command('exec-ticks', 'ticks', { status: 'failed', aggregatedOutput: 'tick 1\r\ntick 2\r\n', exitCode: 3 }),
  )
  await until(() => summary(chat).backgroundTasks === undefined)
  now = await drawn(chat)
  expect(now.tool('exec-ticks')).toMatchObject({ status: 'done', outputStatus: 'error', exitCode: 3 })
  expect(now.tool('exec-ticks')?.output).toContain('tick 2')
  expect(now.projection.backgroundTasks).toEqual([])
})

test('Stop between turns stops the commands that run on, and each row says it was stopped', async () => {
  const chat = await working(command('exec-ticks', 'ticks'), written('exec-ticks', 'tick 1\n'))
  chat.terminals.push({ itemId: 'exec-ticks', processId: '7014', command: 'ticks' })
  await chat.codex(chat.turnCompleted('native-turn'))
  await chat.sending
  await until(() => summary(chat).backgroundTasks !== undefined)
  expect((await chat.runtime.interrupt({ sessionId: chat.sessionId })).ok).toBe(true)
  expect(chat.calls.at(-1)).toEqual({
    method: 'thread/backgroundTerminals/terminate',
    params: { threadId: 'native-thread', processId: '7014' },
  })
  await chat.codex(command('exec-ticks', 'ticks', { status: 'failed', aggregatedOutput: null, exitCode: -1 }))
  await until(() => summary(chat).backgroundTasks === undefined)
  expect((await drawn(chat)).tool('exec-ticks')).toMatchObject({
    status: 'done',
    outputStatus: 'stopped',
    output: 'tick 1\n',
  })
})

test('a command left running when the app stopped is not still running in the next session', async () => {
  const chat = await working(command('exec-ticks', 'ticks'))
  chat.terminals.push({ itemId: 'exec-ticks', processId: '7014', command: 'ticks' })
  await chat.codex(chat.turnCompleted('native-turn'))
  await chat.sending
  await until(() => summary(chat).backgroundTasks !== undefined)
  await chat.runtime.stopSession({ sessionId: chat.sessionId })
  await chat.start()
  const now = await drawn(chat)
  expect(now.tool('exec-ticks')).toMatchObject({ status: 'done', outputStatus: 'stopped' })
  expect(now.projection.backgroundTasks).toEqual([])
})

test('a subagent that asks after its parent has finished gets a card, and its answer reaches Codex', async () => {
  const chat = await working(spawned(), childTurn('turn/started'))
  await chat.codex(chat.turnCompleted('native-turn'))
  await chat.sending
  expect(chat.status()).toBe('ready')
  await chat.codex(command('exec-child', 'sleep 6', {}, 'child-thread'), childAsks(0, 'exec-child', 'sleep 6'))
  const asked = await cardUp(chat)
  expect(asked.payload).toMatchObject({ action: 'Bash', input: { command: "/bin/zsh -lc 'sleep 6'" } })
  expect((await drawn(chat)).phoneCards).toEqual([asked.payload!.requestId])
  const answered = await chat.runtime.respondToRequest({
    sessionId: chat.sessionId,
    requestId: asked.payload!.requestId as string,
    approved: true,
  })
  expect(answered.ok).toBe(true)
  expect(chat.replies).toEqual([{ id: 0, result: { decision: 'accept' } }])
  // The chat is free again as soon as the card is gone.
  await until(() => chat.status() === 'ready')
  await chat.codex(
    { method: 'serverRequest/resolved', params: { threadId: 'child-thread', requestId: 0 } },
    command('exec-child', 'sleep 6', { status: 'completed', aggregatedOutput: '', exitCode: 0 }, 'child-thread'),
    childTurn('turn/completed', 'completed'),
  )
  await until(() => chat.events.some((event) => event.payload?.status === 'completed'))
  expect(chat.replies).toHaveLength(1)
  const { tool, phoneCards } = await drawn(chat)
  expect(phoneCards).toEqual([])
  expect(tool('exec-child')).toMatchObject({ status: 'done' })
  expect(tool('call_spawn')?.children?.map((step) => step.id)).toEqual(['exec-child'])
  expect(tool('call_spawn')).toMatchObject({ status: 'done', agent: { state: 'completed' } })
})

test('a turn that ends with a subagent’s card up stays open until the card is answered', async () => {
  const chat = await working(spawned(), childTurn('turn/started'), childAsks(0, 'exec-child', 'sleep 6'))
  const asked = await cardUp(chat)
  await chat.codex(chat.turnCompleted('native-turn'))
  expect(chat.status()).toBe('awaiting_approval')
  expect((await drawn(chat)).phoneCards).toEqual([asked.payload!.requestId])
  expect(chat.replies).toEqual([])
  await chat.runtime.respondToRequest({
    sessionId: chat.sessionId,
    requestId: asked.payload!.requestId as string,
    approved: false,
  })
  expect((await chat.sending).ok).toBe(true)
  expect(chat.replies).toEqual([{ id: 0, result: { decision: 'decline' } }])
  expect(chat.status()).toBe('ready')
})

test('words that decline a command are steered into the turn, right after the refusal', async () => {
  const chat = await working({
    ...childAsks(1, 'exec-ask', 'git push'),
    params: { ...childAsks(1, 'exec-ask', 'git push').params, threadId: 'native-thread', turnId: 'native-turn' },
  })
  // The chat waits a moment before its card is out, while the saved rules are read.
  await until(() => chat.events.some((event) => event.type === 'approval_requested'))
  const card = chat.events.find((event) => event.type === 'approval_requested')!
  const reply = chat.runtime.sendTurn({
    sessionId: chat.sessionId,
    message: 'Not before the tests pass.',
    steer: true,
    declines: String(card.payload!.requestId),
  })
  await until(() => chat.calls.some((call) => call.method === 'turn/steer'))
  expect(chat.replies).toEqual([{ id: 1, result: { decision: 'decline' } }])
  expect(chat.calls.find((call) => call.method === 'turn/steer')?.params).toMatchObject({
    input: [{ type: 'text', text: 'Not before the tests pass.' }],
  })
  await chat.codex(chat.turnCompleted('native-turn'))
  expect((await reply).ok).toBe(true)
  expect((await chat.sending).ok).toBe(true)
})

test('stopping one subagent ends its turn and the commands it left, and answers what it was asking', async () => {
  const chat = await working(
    spawned(),
    childTurn('turn/started'),
    command('exec-child', 'ticks', {}, 'child-thread'),
    childAsks(1, 'exec-ask', 'printf hi > sub.txt'),
  )
  await until(() => chat.status() === 'awaiting_approval')
  expect(summary(chat).capabilities?.stopSubagent).toBe(true)
  chat.terminals.push({ itemId: 'exec-child', processId: '8988', command: 'ticks' })
  expect((await chat.runtime.stopSubagent({ sessionId: chat.sessionId, toolUseId: 'call_spawn' })).ok).toBe(true)
  expect(chat.calls.find((call) => call.method === 'turn/interrupt')?.params).toEqual({
    threadId: 'child-thread',
    turnId: 'child-turn',
  })
  await until(() => chat.calls.some((call) => call.method === 'thread/backgroundTerminals/terminate'))
  await chat.codex({ method: 'serverRequest/resolved', params: { threadId: 'child-thread', requestId: 1 } })
  expect(chat.replies).toEqual([{ id: 1, result: { decision: 'decline' } }])
  // The chat's own turn goes on without it.
  await until(() => chat.status() === 'active')
  expect((await chat.runtime.stopSubagent({ sessionId: chat.sessionId, toolUseId: 'call_spawn' })).ok).toBe(false)
  await chat.codex(chat.turnCompleted('native-turn'))
  expect((await chat.sending).ok).toBe(true)
  expect((await drawn(chat)).tool('call_spawn')).toMatchObject({ status: 'done', agent: { state: 'stopped' } })
})

test('Stop ends the turn and spares a subagent, whose lane stays open', async () => {
  const chat = await working(spawned(), childTurn('turn/started'))
  await until(() => chat.events.some((event) => event.type === 'subagent_status'))
  expect((await chat.runtime.interrupt({ sessionId: chat.sessionId })).ok).toBe(true)
  await chat.sending
  expect(chat.calls.filter((call) => call.method === 'turn/interrupt').map((call) => call.params)).toEqual([
    { threadId: 'native-thread', turnId: 'native-turn' },
  ])
  const { tool } = await drawn(chat)
  expect(tool('call_spawn')).toMatchObject({ status: 'running', agent: { state: 'running' } })
  await chat.codex(childTurn('turn/completed', 'completed'))
  await until(() => chat.events.some((event) => event.payload?.status === 'completed'))
  expect((await drawn(chat)).tool('call_spawn')).toMatchObject({ status: 'done' })
})

test('Edit from here takes Codex back to before the message, and the next one branches the thread there', async () => {
  const chat = await codexChat()
  expect(summary(chat).capabilities?.rewind).toBe(true)
  const turn = async (message: string, id: string, threadId = 'native-thread') => {
    const sending = chat.send(message)
    await until(() => chat.events.some((event) => event.type === 'user_message' && event.payload?.text === message))
    const count = chat.calls.length
    await until(() => chat.calls.slice(0, count + 9).some((call) => call.method === 'turn/start'))
    await until(() => chat.calls.at(-1)?.method === 'turn/start')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await chat.codex({
      method: 'turn/completed',
      params: { threadId, turn: { id, status: 'completed' } },
    })
    expect((await sending).ok).toBe(true)
  }
  const back = (message: string) =>
    chat.runtime.rewindToTurn({
      key: { workspaceRoot: chat.workspaceRoot, workspaceId: 'workspace', agentId: 'agent' },
      turnSeq: chat.events.findLast((event) => event.type === 'user_message' && event.payload?.text === message)!.seq!,
    })
  await turn('Remember APPLE.', 'native-turn')
  await turn('Remember BANANA.', 'native-turn-2')
  expect(await back('Remember BANANA.')).toEqual({ ok: true })
  await turn('Remember CHERRY.', 'native-turn-3', 'forked-thread')
  expect(chat.calls.filter((call) => call.method === 'thread/fork').map((call) => call.params)).toMatchObject([
    { threadId: 'native-thread', lastTurnId: 'native-turn' },
  ])
  // The branch keeps the conversation, so none of it is sent again as text.
  expect(chat.calls.findLast((call) => call.method === 'turn/start')?.params).toMatchObject({
    threadId: 'forked-thread',
    input: [{ type: 'text', text: 'Remember CHERRY.' }],
  })
  const { projection } = await drawn(chat)
  expect(projection.entries.flatMap((entry) => (entry.kind === 'user' ? [entry.text] : []))).toEqual([
    'Remember APPLE.',
    'Remember CHERRY.',
  ])
  // Before the first message there is nothing to branch: a new thread starts.
  expect(await back('Remember APPLE.')).toEqual({ ok: true })
  await turn('Start over.', 'native-turn-4')
  expect(chat.calls.filter((call) => call.method === 'thread/start')).toHaveLength(2)
  expect(chat.calls.filter((call) => call.method === 'thread/fork')).toHaveLength(1)
})

test('messages taken back do not return as text when a restarted chat has lost its Codex thread', async () => {
  const chat = await codexChat()
  for (const [message, id] of [
    ['Remember APPLE.', 'native-turn'],
    ['Remember BANANA.', 'native-turn-2'],
  ] as const) {
    const sending = chat.send(message)
    const asked = id === 'native-turn' ? 1 : 2
    await until(() => chat.calls.filter((call) => call.method === 'turn/start').length === asked)
    await chat.codex(chat.turnCompleted(id))
    await sending
  }
  const banana = chat.events.findLast((event) => event.type === 'user_message')!
  const key = { workspaceRoot: chat.workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  expect(await chat.runtime.rewindToTurn({ key, turnSeq: banana.seq! })).toEqual({ ok: true })
  await chat.runtime.stopSession({ sessionId: chat.sessionId })
  chat.lose()
  const again = await chat.start()
  const sending = chat.runtime.sendTurn({ sessionId: again.sessionId, message: 'Remember CHERRY.' })
  await until(() => chat.calls.filter((call) => call.method === 'turn/start').length === 3)
  const sent = chat.calls.findLast((call) => call.method === 'turn/start')?.params as { input: { text: string }[] }
  expect(sent.input[0]?.text).toContain('Remember APPLE.')
  expect(sent.input[0]?.text).not.toContain('BANANA')
  await chat.codex(chat.turnCompleted('native-turn-3'))
  await sending
})
