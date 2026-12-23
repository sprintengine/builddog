import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { ConversationRuntime } from './conversation-runtime'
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
  tools: false,
  approvals: false,
  questions: false,
  planMode: false,
  images: false,
  skills: 'none',
  reasoningEfforts: null,
  interrupt: true,
  resume: true,
  subagents: false,
  cost: false,
  contextMeter: false,
  liveModelSwitch: false,
  rewind: true,
}

type Calls = {
  starts: Array<{ resumeSessionId?: string; resumeSessionAt?: string }>
  rewinds: Array<ConversationProviderCursor | null>
  // What a provider that starts afresh on the conversation's text was handed.
  handed: Array<{ seed?: boolean; words?: string[] }>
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

// A stateful provider whose every turn ends where a real one would say its
// session stood: the next entry of one provider session.
type ProviderOptions = { rewind?: boolean; cursors?: boolean; fromHistory?: boolean; pageBytes?: number }
function rewindingProvider(record: Calls, options: ProviderOptions = {}) {
  let entries = 0
  const adapter: ConversationProviderAdapter = {
    id: 'rewinding',
    sessions: 'stateful',
    capabilities: { ...CAPABILITIES, rewind: options.rewind !== false, fork: options.fromHistory === true },
    listModels: () => ['model'],
    startSession: (input) => {
      record.starts.push({ resumeSessionId: input.resumeSessionId, resumeSessionAt: input.resumeSessionAt })
      if (options.fromHistory)
        record.handed.push({
          seed: input.seedFromHistory,
          words: input.fallbackHistory?.map((message) => message.content),
        })
      return [event(input, 'session_started', { providerSessionId: input.resumeSessionId ?? null })]
    },
    async *sendTurn(input) {
      yield event(input, 'turn_started', { turnId: input.turnId })
      yield event(input, 'content_delta', { turnId: input.turnId, text: `reply to ${input.message}` })
      yield event(input, 'turn_completed', {
        turnId: input.turnId,
        ...(options.cursors === false ? {} : { providerCursor: { sessionId: 'provider-1', at: `entry-${++entries}` } }),
      })
    },
    resolveApproval: () => [],
    interrupt: () => [],
    stopSession: () => [],
  }
  if (options.rewind !== false)
    adapter.rewind = async (input) => {
      record.rewinds.push(input.cursor)
      if (options.fromHistory) record.handed.push({ words: input.keptHistory?.map((message) => message.content) })
      return { ok: true }
    }
  if (options.fromHistory) {
    adapter.rewindsFromHistory = true
    adapter.fork = async () => ({ ok: true, cursor: null })
  }
  return adapter
}

async function setup(options: ProviderOptions = {}) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'builddog-conversation-rewind-'))
  roots.add(workspaceRoot)
  const record: Calls = { starts: [], rewinds: [], handed: [] }
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  const open = async (target = key, running?: ConversationRuntime) => {
    const runtime =
      running ??
      new ConversationRuntime({
        database: testChatDatabase(),
        adapters: [rewindingProvider(record, options)],
        ...(options.pageBytes ? { transcriptLimits: { pageBytes: options.pageBytes } } : {}),
        getProviderById: () => undefined,
        secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
      })
    runtimes.add(runtime)
    const started = await runtime.startSession({ ...target, providerId: 'rewinding', modelId: 'model' })
    assert.ok(started.ok)
    return { runtime, sessionId: started.session.sessionId }
  }
  const { runtime, sessionId } = await open()
  const send = async (message: string) => assert.ok((await runtime.sendTurn({ sessionId, message })).ok)
  const events = async () => {
    const transcript = await runtime.readTranscript(key)
    assert.ok(transcript.ok)
    return transcript.events
  }
  const seqOf = async (text: string) =>
    (await events()).filter((entry) => entry.type === 'user_message' && entry.payload?.text === text).at(-1)?.seq ?? 0
  return { runtime, key, record, send, events, seqOf, open }
}

test('a rewind forks at the end of the turn before the message and resumes there after a restart', async () => {
  const chat = await setup()
  await chat.send('one')
  await chat.send('two')
  await chat.send('three')
  const two = await chat.seqOf('two')
  const heard: ConversationEvent[] = []
  chat.runtime.onEvent((entry) => heard.push(entry))
  assert.deepEqual(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: two }), { ok: true })
  // Whoever follows the chat hears that messages were taken back.
  assert.deepEqual(
    heard.map((entry) => entry.payload?.rewoundFromSeq),
    [two],
  )
  // The live session goes back to where the first turn left it.
  assert.deepEqual(chat.record.rewinds, [{ sessionId: 'provider-1', at: 'entry-1' }])
  const marker = (await chat.events()).at(-1)
  assert.equal(marker?.type, 'session_updated')
  assert.deepEqual(marker?.payload, {
    rewoundFromSeq: two,
    providerSessionId: 'provider-1',
    providerResumeAt: 'entry-1',
  })
  // A session opened before any new turn still forks at that point.
  await chat.runtime.shutdown()
  await chat.open()
  assert.deepEqual(chat.record.starts.at(-1), { resumeSessionId: 'provider-1', resumeSessionAt: 'entry-1' })
})

test('going back past the first message starts the provider afresh', async () => {
  const chat = await setup()
  await chat.send('one')
  await chat.send('two')
  assert.deepEqual(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('one') }), { ok: true })
  assert.deepEqual(chat.record.rewinds, [null])
  await chat.runtime.shutdown()
  await chat.open()
  assert.deepEqual(chat.record.starts.at(-1), { resumeSessionId: undefined, resumeSessionAt: undefined })
})

test('turns an earlier rewind hid are skipped on the way back', async () => {
  const chat = await setup()
  await chat.send('one')
  await chat.send('two')
  await chat.send('three')
  assert.ok((await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('two') })).ok)
  await chat.send('two again')
  const again = await chat.seqOf('two again')
  assert.ok((await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: again })).ok)
  // Not the hidden turns' ends (entry-2, entry-3): the first turn's.
  assert.deepEqual(chat.record.rewinds.at(-1), { sessionId: 'provider-1', at: 'entry-1' })
  // A message a rewind already took out of view cannot be gone back to again.
  const hidden = await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('three') })
  assert.deepEqual(hidden, { ok: false, message: 'That message is no longer in this chat.' })
})

test('a rewind is refused without a record of where the provider stood, or without the capability', async () => {
  const uncharted = await setup({ cursors: false })
  await uncharted.send('one')
  await uncharted.send('two')
  const refused = await uncharted.runtime.rewindToTurn({ key: uncharted.key, turnSeq: await uncharted.seqOf('two') })
  assert.equal(refused.ok, false)
  assert.deepEqual(uncharted.record.rewinds, [])
  // The first message needs no record: before it there was nothing.
  assert.ok((await uncharted.runtime.rewindToTurn({ key: uncharted.key, turnSeq: await uncharted.seqOf('one') })).ok)

  const incapable = await setup({ rewind: false })
  await incapable.send('one')
  assert.deepEqual(
    await incapable.runtime.rewindToTurn({ key: incapable.key, turnSeq: await incapable.seqOf('one') }),
    {
      ok: false,
      message: 'This agent can’t go back to an earlier message.',
    },
  )
  assert.equal(
    (await incapable.events()).some((entry) => entry.payload?.rewoundFromSeq !== undefined),
    false,
    'a refused rewind writes nothing',
  )
})

test('a rewind names a user message', async () => {
  const chat = await setup()
  await chat.send('one')
  const reply = (await chat.events()).find((entry) => entry.type === 'turn_completed')?.seq ?? 0
  assert.equal((await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: reply })).ok, false)
  assert.equal((await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: 0 })).ok, false)
})

test('a provider that keeps no point to go back to starts afresh on the conversation that stays', async () => {
  const chat = await setup({ cursors: false, fromHistory: true })
  for (const message of ['one', 'two', 'three']) await chat.send(message)
  const kept = ['one', 'reply to one']
  assert.deepEqual(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('two') }), { ok: true })
  assert.deepEqual(chat.record.handed.at(-1), { words: kept })
  // Not sent anything since, a chat reopened later is owed the same.
  await chat.runtime.shutdown()
  const later = await chat.open()
  assert.deepEqual(chat.record.handed.at(-1), { seed: true, words: kept })
  assert.equal(chat.record.starts.at(-1)?.resumeSessionId, undefined)
  // Once a message has gone, its session has the conversation.
  assert.ok((await later.runtime.sendTurn({ sessionId: later.sessionId, message: 'two again' })).ok)
  await later.runtime.shutdown()
  await chat.open()
  assert.deepEqual(chat.record.handed.at(-1), {
    seed: undefined,
    words: [...kept, 'two again', 'reply to two again'],
  })
})

test('what a rewind owes a fork is not taken back by the older mark the fork began with', async () => {
  const chat = await setup({ cursors: false, fromHistory: true })
  for (const message of ['one', 'two']) await chat.send(message)
  const fork = { ...chat.key, agentId: 'fork' }
  const reply = (await chat.events()).findLast((entry) => entry.type === 'turn_completed')
  const turnId = String(reply?.payload?.turnId)
  assert.ok((await chat.runtime.forkAtTurn({ key: chat.key, newAgentId: 'fork', side: 'assistant', turnId })).ok)
  let runtime = chat.runtime
  let { sessionId } = await chat.open(fork, runtime)
  const send = async (message: string) => assert.ok((await runtime.sendTurn({ sessionId, message })).ok)
  const back = async (text: string) => {
    const transcript = await runtime.readTranscript(fork)
    assert.ok(transcript.ok)
    const at = transcript.events.findLast(({ type, payload }) => type === 'user_message' && payload?.text === text)
    assert.deepEqual(await runtime.rewindToTurn({ key: fork, turnSeq: at!.seq! }), { ok: true })
  }
  const restart = async () => {
    await runtime.shutdown()
    ;({ runtime, sessionId } = await chat.open(fork))
    return chat.record.handed.at(-1)
  }
  const kept = ['one', 'reply to one', 'two', 'reply to two']

  await send('three')
  await back('three')
  assert.deepEqual(await restart(), { seed: true, words: kept })
  // A command carries none of it, so the message after is owed it still.
  await send('/status')
  assert.equal((await restart())?.seed, true)
  // Taken back twice, the second time to a message from before the fork.
  await send('four')
  await back('four')
  await back('two')
  assert.deepEqual(await restart(), { seed: true, words: ['one', 'reply to one'] })
  // Back at the start there is nothing to owe, whatever was owed before.
  await back('one')
  assert.deepEqual(await restart(), { seed: undefined, words: [] })
})

test('a long chat taken back far keeps the end of what stays, not of what goes', async () => {
  // A page holds a turn or two of the long ones here.
  const chat = await setup({ cursors: false, fromHistory: true, pageBytes: 16 * 1024 })
  const long = (name: string) => `${name} ${'x'.repeat(3 * 1024)}`
  const [taken, ...later] = ['taken', 'a', 'b', 'c', 'd', 'e'].map(long)
  for (const message of ['one', 'two', taken!]) await chat.send(message)
  const back = async (text: string) => chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf(text) })
  // Taken back once before, and not in what is handed on.
  assert.deepEqual(await back(taken!), { ok: true })
  for (const message of ['three', ...later]) await chat.send(message)
  assert.deepEqual(await back('three'), { ok: true })
  const words = ['one', 'reply to one', 'two', 'reply to two']
  assert.deepEqual(chat.record.handed.at(-1), { words })
  await chat.runtime.shutdown()
  await chat.open()
  assert.deepEqual(chat.record.handed.at(-1), { seed: true, words })
})

test('a rewind is refused when none of what stays could be handed on', async () => {
  const chat = await setup({ cursors: false, fromHistory: true, pageBytes: 2 * 1024 })
  await chat.send(`one ${'x'.repeat(4 * 1024)}`)
  await chat.send('two')
  const before = await chat.events()
  const refused = await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('two') })
  assert.match(refused.ok ? '' : refused.message, /too long/u)
  assert.deepEqual(chat.record.rewinds, [])
  assert.deepEqual(await chat.events(), before)
})
