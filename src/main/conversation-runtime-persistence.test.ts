import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { workspaceStorePath } from './workspace-store'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { ConversationEvent, ConversationEventType } from '../shared/conversation-runtime'
import { ConversationRuntime } from './conversation-runtime'
import { chatLogKey, createChatLogs, type ChatRow } from '../server/db/chat-logs'
import type { ConversationProviderAdapter, MockAdapterSessionInput } from './providers/mock-conversation-provider'

function runtimeEvent(
  input: MockAdapterSessionInput,
  type: ConversationEventType,
  payload?: Record<string, unknown>,
): ConversationEvent {
  return {
    id: '',
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    providerId: input.providerId,
    modelId: input.modelId,
    type,
    createdAt: 0,
    payload,
  }
}

/**
 * A provider that streams `tokens` one delta at a time and parks before the
 * turn ends until `release` is called, so a test can look at the transcript
 * while a message is still streaming.
 */
function streamingProvider(tokens: string[]) {
  let release!: () => void
  const parked = new Promise<void>((resolve) => {
    release = resolve
  })
  let reachedPark!: () => void
  const atPark = new Promise<void>((resolve) => {
    reachedPark = resolve
  })
  const adapter: ConversationProviderAdapter = {
    id: 'streaming-provider',
    listModels: () => ['model'],
    startSession: (input) => [runtimeEvent(input, 'session_started'), runtimeEvent(input, 'session_ready')],
    sendTurn: (input) =>
      (async function* () {
        yield runtimeEvent(input, 'turn_started', { turnId: input.turnId })
        for (const text of tokens) yield runtimeEvent(input, 'content_delta', { turnId: input.turnId, text })
        reachedPark()
        await parked
        yield runtimeEvent(input, 'turn_completed', { turnId: input.turnId })
      })(),
    resolveApproval: () => [],
    interrupt: (input) => [runtimeEvent(input, 'turn_failed', { reason: 'interrupted' })],
    stopSession: (input) => [runtimeEvent(input, 'session_closed')],
  }
  return { adapter, release, atPark }
}

async function withRuntime(
  tokens: string[],
  body: (context: {
    runtime: ConversationRuntime
    workspaceRoot: string
    provider: ReturnType<typeof streamingProvider>
    delivered: ConversationEvent[]
    start: () => Promise<string>
  }) => Promise<void>,
): Promise<void> {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-conversation-persistence-'))
  const provider = streamingProvider(tokens)
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [provider.adapter],
    getProviderById: () => undefined,
    secretStore: {
      getStatus: async () => ({ ok: false, message: 'unused' }),
    },
    // Long enough that only boundaries and explicit flushes write in these tests.
    eventLog: { flushDelayMs: 60_000 },
  })
  const delivered: ConversationEvent[] = []
  runtime.onEvent((event) => delivered.push(event))
  const start = async (): Promise<string> => {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'streaming-provider',
      modelId: 'model',
    })
    assert.equal(started.ok, true)
    if (!started.ok) throw new Error('start failed')
    return started.session.sessionId
  }
  try {
    await body({ runtime, workspaceRoot, provider, delivered, start })
  } finally {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
}

function transcriptFile(workspaceRoot: string): string {
  return workspaceStorePath(workspaceRoot, 'conversations', 'workspace', 'agent.jsonl')
}

/** The events the database holds for the chat, in order. */
async function readLines(workspaceRoot: string): Promise<Record<string, unknown>[]> {
  const rows = await testChatDatabase().all<{ body: string }>(
    'SELECT body FROM chat_events WHERE log_key = ? ORDER BY seq',
    [chatLogKey(transcriptFile(workspaceRoot))],
  )
  return rows.map((row) => JSON.parse(row.body) as Record<string, unknown>)
}

/** Each stored row's numbers: a merged run's every delta's. */
function seqsOf(rows: readonly ChatRow[]): number[] {
  return rows.flatMap((row) => {
    const parts = (JSON.parse(row.body) as { parts?: unknown[][] }).parts
    return parts?.length ? parts.map((part) => part[3] as number) : [row.seq]
  })
}

test('streamed deltas reach listeners only once written, and a batch of them is one record and one event', async () => {
  await withRuntime(['Hel', 'lo ', 'there'], async ({ runtime, workspaceRoot, provider, delivered, start }) => {
    const sessionId = await start()
    const turn = runtime.sendTurn({ sessionId, message: 'hi' })
    await provider.atPark
    assert.equal(
      delivered.some((event) => event.type === 'content_delta'),
      false,
      'a delta that is not on disk has not been published',
    )
    const onDisk = await readLines(workspaceRoot)
    assert.equal(
      onDisk.some((line) => line.type === 'content_delta'),
      false,
      'the batch in flight has not been written token by token',
    )
    await runtime.flushTranscripts()
    const deltas = delivered.filter((event) => event.type === 'content_delta')
    assert.equal(deltas.length, 1, 'the batch is published as one delta once it lands')
    const written = (await readLines(workspaceRoot)).filter((line) => line.type === 'content_delta')
    assert.equal(written.length, 1, 'the batch is one record')
    assert.equal((written[0].payload as { text: string }).text, 'Hello there')
    const parts = written[0].parts as unknown[][]
    assert.equal(deltas[0].payload?.text, 'Hello there')
    assert.equal(deltas[0].id, parts[0][0], "the published delta keeps the first piece's id")
    assert.equal(deltas[0].seq, parts.at(-1)![3], "and takes the last piece's sequence number")
    provider.release()
    await turn
    const after = await readLines(workspaceRoot)
    assert.deepEqual(after.map((line) => line.type).slice(-2), ['content_delta', 'turn_completed'])
  })
})

test('a crash with a batch still unwritten never leaves a published sequence number off disk', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-conversation-crash-'))
  const base = streamingProvider([])
  // Tokens a few milliseconds apart, so they span several write batches.
  const provider = {
    ...base,
    adapter: {
      ...base.adapter,
      sendTurn: (input: Parameters<ConversationProviderAdapter['sendTurn']>[0]) =>
        (async function* () {
          yield runtimeEvent(input, 'turn_started', { turnId: input.turnId })
          for (let index = 0; index < 20; index++) {
            yield runtimeEvent(input, 'content_delta', { turnId: input.turnId, text: `t${index} ` })
            await new Promise((resolve) => setTimeout(resolve, 3))
          }
          base.release()
          yield runtimeEvent(input, 'turn_completed', { turnId: input.turnId })
        })(),
    } satisfies ConversationProviderAdapter,
  }
  const written: number[] = []
  let deltaWrites = 0
  const logs = createChatLogs({ database: testChatDatabase() })
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [provider.adapter],
    getProviderById: () => undefined,
    eventLog: {
      flushDelayMs: 1,
      write: async (path, root, rows, receipts) => {
        // The second batch of deltas never lands: the process dies with it in flight.
        if (rows.some((row) => row.type === 'content_delta') && ++deltaWrites >= 2)
          return new Promise<void>(() => undefined)
        await logs.append(path, root, rows, receipts)
        written.push(...seqsOf(rows))
      },
    },
  })
  const published: number[] = []
  runtime.onEvent((event) => {
    assert.ok(written.includes(event.seq!), `seq ${event.seq} was published before it was written`)
    published.push(event.seq!)
  })
  try {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'streaming-provider',
      modelId: 'model',
    })
    assert.ok(started.ok)
    void runtime.sendTurn({ sessionId: started.session.sessionId, message: 'hi' })
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.ok(deltaWrites >= 2, 'a delta batch was in flight when the process died')
    assert.ok(published.length > 0)
    assert.ok(Math.max(...published) <= Math.max(...written))
    assert.equal(
      published.some((seq) => !written.includes(seq)),
      false,
    )
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('a reload mid-stream replays exactly the events delivered live', async () => {
  await withRuntime(['a', 'b', 'c'], async ({ runtime, workspaceRoot, provider, delivered, start }) => {
    const sessionId = await start()
    const turn = runtime.sendTurn({ sessionId, message: 'hi' })
    await provider.atPark
    const replay = await runtime.readTranscript({ workspaceRoot, workspaceId: 'workspace', agentId: 'agent' })
    assert.equal(replay.ok, true)
    if (!replay.ok) return
    const liveIds = delivered.map((event) => event.id)
    const replayed = replay.events.filter((event) => !event.id.startsWith('conv_evt_replay_close_'))
    assert.deepEqual(
      replayed.map((event) => event.id),
      liveIds,
      'ids match one for one, so the chat view dedupes a mid-stream mount',
    )
    assert.deepEqual(
      replayed.filter((event) => event.type === 'content_delta').map((event) => event.payload?.text),
      ['abc'],
    )
    provider.release()
    await turn
  })
})

test('after a completed turn the transcript rebuilds the full message', async () => {
  await withRuntime(['The ', 'whole ', 'answer.'], async ({ runtime, workspaceRoot, provider, delivered, start }) => {
    const sessionId = await start()
    provider.release()
    await runtime.sendTurn({ sessionId, message: 'hi' })
    const replay = await runtime.readTranscript({ workspaceRoot, workspaceId: 'workspace', agentId: 'agent' })
    assert.equal(replay.ok, true)
    if (!replay.ok) return
    // Through JSON, as a transcript line is: an absent payload is `undefined` live.
    assert.deepEqual(replay.events, JSON.parse(JSON.stringify(delivered)))
    const text = replay.events
      .filter((event) => event.type === 'content_delta')
      .map((event) => event.payload?.text)
      .join('')
    assert.equal(text, 'The whole answer.')
  })
})

test('held text is handed out before the event published after it, and only a run of one message merges', async () => {
  await withRuntime([], async ({ runtime, delivered }) => {
    const internal = runtime as unknown as { notify: (event: ConversationEvent) => void }
    const envelope = { sessionId: 's', workspaceId: 'workspace', agentId: 'agent', providerId: 'p', modelId: 'm' }
    const delta = (seq: number, text: string, turnId = 'turn-1', type: ConversationEventType = 'content_delta') =>
      ({ ...envelope, id: `e${seq}`, seq, createdAt: seq, type, payload: { turnId, text } }) as ConversationEvent
    const shown = () => delivered.map((event) => [event.type, event.id, event.seq, event.payload?.text])

    internal.notify(delta(1, 'Let me '))
    internal.notify(delta(2, 'look.'))
    assert.deepEqual(shown(), [], 'a run is held while its batch is still being published')
    internal.notify({
      ...envelope,
      id: 'e3',
      seq: 3,
      createdAt: 3,
      type: 'tool_started',
      payload: { turnId: 'turn-1' },
    })
    assert.deepEqual(
      shown(),
      [
        ['content_delta', 'e1', 2, 'Let me look.'],
        ['tool_started', 'e3', 3, undefined],
      ],
      'the held text goes out first, as one delta with the first id and the last sequence',
    )

    delivered.length = 0
    internal.notify(delta(4, 'Thinking', 'turn-1', 'reasoning_delta'))
    internal.notify(delta(5, 'Done'))
    internal.notify(delta(6, ' now.', 'turn-2'))
    internal.notify(delta(8, ' Later.', 'turn-2'))
    internal.notify(delta(9, ' And more.', 'turn-2'))
    await Promise.resolve()
    assert.deepEqual(shown(), [
      ['reasoning_delta', 'e4', 4, 'Thinking'],
      ['content_delta', 'e5', 5, 'Done'],
      ['content_delta', 'e6', 6, ' now.'],
      ['content_delta', 'e8', 9, ' Later. And more.'],
    ])
  })
})

test('text streamed around a step reaches listeners in order, and the log reads back what was published', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-conversation-persistence-'))
  const adapter: ConversationProviderAdapter = {
    ...streamingProvider([]).adapter,
    sendTurn: (input) =>
      (async function* () {
        yield runtimeEvent(input, 'turn_started', { turnId: input.turnId })
        yield runtimeEvent(input, 'content_delta', { turnId: input.turnId, text: 'Let me ' })
        yield runtimeEvent(input, 'content_delta', { turnId: input.turnId, text: 'look.' })
        const toolUseId = `${input.turnId}-read`
        yield runtimeEvent(input, 'tool_started', { turnId: input.turnId, toolUseId, name: 'Read', input: {} })
        yield runtimeEvent(input, 'tool_output', { turnId: input.turnId, toolUseId, output: 'ok', isError: false })
        yield runtimeEvent(input, 'content_delta', { turnId: input.turnId, text: 'Done' })
        yield runtimeEvent(input, 'content_delta', { turnId: input.turnId, text: ' now.' })
        yield runtimeEvent(input, 'turn_completed', { turnId: input.turnId })
      })(),
  }
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
    // Only the step and the end write, so each run of text shares a batch with the event after it.
    eventLog: { flushDelayMs: 60_000 },
  })
  const delivered: ConversationEvent[] = []
  runtime.onEvent((event) => delivered.push(event))
  try {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'streaming-provider',
      modelId: 'model',
    })
    assert.ok(started.ok)
    await runtime.sendTurn({ sessionId: started.session.sessionId, message: 'hi' })
    const turn = delivered.slice(delivered.findIndex((event) => event.type === 'turn_started'))
    assert.deepEqual(
      turn.map((event) => [event.type, event.payload?.text]),
      [
        ['turn_started', undefined],
        ['content_delta', 'Let me look.'],
        ['tool_started', undefined],
        ['tool_output', undefined],
        ['content_delta', 'Done now.'],
        ['turn_completed', undefined],
      ],
    )
    const replay = await runtime.readTranscript({ workspaceRoot, workspaceId: 'workspace', agentId: 'agent' })
    assert.ok(replay.ok)
    const numbered = (events: ConversationEvent[]) => events.map((event) => [event.id, event.seq, event.type])
    assert.deepEqual(numbered(replay.events), numbered(delivered), 'the log hands back the events that were published')
  } finally {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('a delta published live never carries text from two stored records', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-conversation-persistence-'))
  const tokens = Array.from({ length: 40 }, (_, index) => `t${index} `)
  const adapter: ConversationProviderAdapter = {
    ...streamingProvider([]).adapter,
    sendTurn: (input) =>
      (async function* () {
        yield runtimeEvent(input, 'turn_started', { turnId: input.turnId })
        for (const [index, text] of tokens.entries()) {
          yield runtimeEvent(input, 'content_delta', { turnId: input.turnId, text })
          // Pieces in bursts and gaps, so that batches of many sizes land back to back.
          if (index % 3 === 0) await new Promise((resolve) => setTimeout(resolve, 2))
        }
        yield runtimeEvent(input, 'turn_completed', { turnId: input.turnId })
      })(),
  }
  const logs = createChatLogs({ database: testChatDatabase() })
  const records: Array<{ seq: number; id: string; text: string }> = []
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
    eventLog: {
      flushDelayMs: 1,
      write: async (path, root, rows, receipts) => {
        await logs.append(path, root, rows, receipts)
        for (const row of rows) {
          if (row.type !== 'content_delta') continue
          const event = JSON.parse(row.body) as ConversationEvent
          records.push({ seq: row.seq, id: event.id, text: String(event.payload?.text) })
        }
      },
    },
  })
  const published: Array<{ seq: number; id: string; text: string }> = []
  runtime.onEvent((event) => {
    if (event.type === 'content_delta')
      published.push({ seq: event.seq!, id: event.id, text: String(event.payload?.text) })
  })
  try {
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'streaming-provider',
      modelId: 'model',
    })
    assert.ok(started.ok)
    await runtime.sendTurn({ sessionId: started.session.sessionId, message: 'hi' })
    assert.ok(records.length > 1, 'the answer was written in several batches')
    assert.deepEqual(published, records, 'each published delta is one stored record, whole')
    assert.equal(published.map((delta) => delta.text).join(''), tokens.join(''))
  } finally {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('after a write the disk refused, a restart numbers above every event a client was given', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-conversation-persistence-'))
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  const provider = streamingProvider(['lost ', 'to ', 'the ', 'disk'])
  provider.release()
  const logs = createChatLogs({ database: testChatDatabase() })
  const run = async (diskFills: boolean) => {
    let full = false
    const runtime = new ConversationRuntime({
      database: testChatDatabase(),
      adapters: [provider.adapter],
      getProviderById: () => undefined,
      eventLog: {
        flushDelayMs: 1,
        write: async (path, root, rows, receipts) => {
          // The disk fills mid-answer and stays full until the app is gone.
          full ||= diskFills && rows.some((row) => row.type === 'content_delta')
          if (full) throw new Error('ENOSPC: no space left on device')
          await logs.append(path, root, rows, receipts)
        },
      },
    })
    const published: number[] = []
    runtime.onEvent((event) => published.push(event.seq!))
    const started = await runtime.startSession({ ...key, providerId: 'streaming-provider', modelId: 'model' })
    assert.ok(started.ok)
    await runtime.sendTurn({ sessionId: started.session.sessionId, message: 'hi' })
    return { runtime, published }
  }
  try {
    const first = await run(true)
    await first.runtime.shutdown()
    const lost = Math.max(...first.published)

    const second = await run(false)
    try {
      assert.ok(second.published.length > 0)
      assert.ok(
        second.published.every((seq) => seq > lost),
        `the next run numbers above ${lost}, a cursor a client may hold, not from the end of the file`,
      )
      const joined = await second.runtime.readConversationSync(key, { turnLimit: 1 })
      assert.ok(joined.ok)
      const caught = await second.runtime.readConversationSync(key, { afterSeq: lost, generation: joined.generation })
      assert.ok(caught.ok && caught.kind === 'events')
      assert.deepEqual(
        caught.events.map((event) => event.type),
        // The first run's unfinished turn is closed when the log is reopened.
        [
          'turn_failed',
          'session_started',
          'session_ready',
          'user_message',
          'turn_started',
          'content_delta',
          'turn_completed',
        ],
        'a client holding the lost cursor catches up on everything published since',
      )
    } finally {
      await second.runtime.shutdown()
    }
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('a turn whose events the log refuses stops its session, publishes nothing unwritten, and ends once', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-conversation-persistence-'))
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  const provider = streamingProvider(['lost ', 'to ', 'the ', 'disk'])
  provider.release()
  let full = false
  const onDisk = new Set<number>()
  const logs = createChatLogs({ database: testChatDatabase() })
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [provider.adapter],
    getProviderById: () => undefined,
    eventLog: {
      flushDelayMs: 1,
      write: async (path, root, rows, receipts) => {
        // The disk fills as the reply starts streaming.
        full ||= rows.some((row) => row.type === 'content_delta')
        if (full) throw new Error('ENOSPC: no space left on device')
        await logs.append(path, root, rows, receipts)
        for (const seq of seqsOf(rows)) onDisk.add(seq)
      },
    },
  })
  const published: ConversationEvent[] = []
  runtime.onEvent((event) => published.push(event))
  try {
    const started = await runtime.startSession({ ...key, providerId: 'streaming-provider', modelId: 'model' })
    assert.ok(started.ok)
    await runtime.sendTurn({ sessionId: started.session.sessionId, message: 'hi' })
    const stopped = () => {
      const listed = runtime.listSessions()
      return listed.ok && listed.sessions.every((session) => session.status === 'stopped')
    }
    while (!stopped()) await new Promise((resolve) => setImmediate(resolve))
    assert.equal(
      published.some((event) => event.type === 'content_delta'),
      false,
      'nothing the log did not take reaches a client',
    )
    assert.ok(
      published.every((event) => onDisk.has(event.seq!)),
      'every number a client holds is on disk',
    )

    // The disk is back, and the chat is taken up again.
    full = false
    const resumed = await runtime.startSession({ ...key, providerId: 'streaming-provider', modelId: 'model' })
    assert.ok(resumed.ok)
    const replay = await runtime.readTranscript(key, { all: true, closeOpenTurns: false })
    assert.ok(replay.ok)
    const turnId = replay.events.find((event) => event.type === 'user_message')?.payload?.turnId
    const ends = replay.events.filter(
      (event) => (event.type === 'turn_completed' || event.type === 'turn_failed') && event.payload?.turnId === turnId,
    )
    assert.equal(ends.length, 1, 'the turn ends in the log exactly once')
    assert.equal(replay.events.filter((event) => event.type === 'content_delta').length, 0)
  } finally {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('ending a session writes its answer to the log, as its receipt', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'sprintengine-conversation-persistence-'))
  const provider = streamingProvider([])
  provider.release()
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [provider.adapter],
    getProviderById: () => undefined,
  })
  try {
    const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
    const started = await runtime.startSession({ ...key, providerId: 'streaming-provider', modelId: 'model' })
    assert.ok(started.ok)
    const ended = await runtime.stopSession({ sessionId: started.session.sessionId, commandId: 'stop-1' })
    assert.ok(ended.ok)
    const receipts = await testChatDatabase().all<{ command_id: string }>(
      'SELECT command_id FROM chat_receipts WHERE log_key = ?',
      [chatLogKey(transcriptFile(workspaceRoot))],
    )
    assert.deepEqual(
      receipts.map((row) => row.command_id),
      ['stop-1'],
    )
  } finally {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})
