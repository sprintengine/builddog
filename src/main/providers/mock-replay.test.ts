import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { testChatDatabase } from '../../../tests/studio-database'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { ConversationRuntime } from '../conversation-runtime'
import { createMockConversationProvider, type MockAdapterTurnInput } from './mock-conversation-provider'
import { MOCK_REPLAY_NAMES, mockReplayRecording, parseMockReplay } from './mock-replay'

// The mock provider plays a recorded turn at its own pace (`/replay <name>
// <speed>`), so that streaming and the wire can be measured with the same
// workload on every run. These tests play the recordings at speed zero.

function turnInput(message: string, signal?: AbortSignal): MockAdapterTurnInput {
  return {
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'mock-provider',
    modelId: 'mock-model',
    turnId: 'turn_1',
    requestId: 'request_1',
    message,
    ...(signal ? { signal } : {}),
  }
}

async function play(message: string, signal?: AbortSignal): Promise<ConversationEvent[]> {
  const stream = await createMockConversationProvider().sendTurn(turnInput(message, signal))
  const events: ConversationEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

function counts(events: ConversationEvent[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const event of events) out[event.type] = (out[event.type] ?? 0) + 1
  return out
}

const textOf = (events: ConversationEvent[], type: ConversationEvent['type'] = 'content_delta'): string =>
  events
    .filter((event) => event.type === type)
    .map((event) => String(event.payload?.text))
    .join('')

test('a replay message names a recording and a speed, which defaults to the recorded pace', () => {
  assert.deepEqual(parseMockReplay('/replay long-stream'), { name: 'long-stream', speed: 1 })
  assert.deepEqual(parseMockReplay('/replay heavy-turn 0'), { name: 'heavy-turn', speed: 0 })
  assert.deepEqual(parseMockReplay(' /replay heavy-turn 0.25 '), { name: 'heavy-turn', speed: 0.25 })
  assert.deepEqual(parseMockReplay('/replay heavy-turn fast'), { name: 'heavy-turn', speed: 1 })
  assert.equal(parseMockReplay('/tools'), null)
  assert.equal(parseMockReplay('please /replay long-stream'), null)
  assert.deepEqual(MOCK_REPLAY_NAMES, ['long-stream', 'heavy-turn'])
})

test('long-stream plays one long answer as a few hundred deltas over about twenty seconds', async () => {
  const first = await play('/replay long-stream 0')
  const second = await play('/replay long-stream 0')
  const tally = counts(first)
  assert.deepEqual(Object.keys(tally), ['turn_started', 'content_delta', 'usage_updated', 'turn_completed'])
  assert.equal(first[0]!.type, 'turn_started')
  assert.equal(first.at(-1)!.type, 'turn_completed')
  assert.ok(tally.content_delta! >= 250 && tally.content_delta! <= 400, `${tally.content_delta} deltas`)
  const text = textOf(first)
  assert.ok(text.length >= 48_000 && text.length <= 54_000, `${text.length} characters`)
  assert.ok(text.startsWith('# '), 'the answer opens with a heading')
  for (const shape of ['\n## ', '\n### ', '```ts', '```python', '```rust', '```sql', '| --- |', '\n- ', '\n40. '])
    assert.ok(text.includes(shape), `the answer has ${shape}`)
  assert.equal(first.at(-1)!.payload?.text, text, 'the turn ends with its whole answer')
  assert.ok(first.every((event) => event.payload?.turnId === 'turn_1'))
  // The same events on every run.
  assert.deepEqual(second, first)
  const total = mockReplayRecording('long-stream')!.reduce((sum, step) => sum + step.delayMs, 0)
  assert.ok(Math.abs(total - 20_000) < 200, `${total}ms`)
})

test('heavy-turn plays reasoning, twenty tool steps and an answer over about thirty seconds', async () => {
  const first = await play('/replay heavy-turn 0')
  const second = await play('/replay heavy-turn 0')
  const tally = counts(first)
  assert.equal(first[0]!.type, 'turn_started')
  assert.equal(first[1]!.type, 'reasoning_delta', 'the agent thinks first')
  assert.equal(first.at(-1)!.type, 'turn_completed')
  assert.equal(tally.tool_started, 20)
  assert.equal(tally.tool_output, 20)
  assert.ok(tally.reasoning_delta! >= 40, `${tally.reasoning_delta} reasoning deltas`)
  assert.ok(tally.content_delta! >= 40, `${tally.content_delta} text deltas`)
  // Each step's output follows its start, and the ids are the turn's own.
  const started = first.filter((event) => event.type === 'tool_started')
  for (const start of started) {
    const id = start.payload?.toolUseId
    assert.match(String(id), /^turn_1_tool_\d+$/)
    assert.equal(start.payload?.toolCallId, id)
    const output = first.findIndex((event) => event.type === 'tool_output' && event.payload?.toolUseId === id)
    assert.ok(output > first.indexOf(start), `${String(id)} ends after it starts`)
  }
  const kinds = new Set(started.map((event) => event.payload?.kind))
  for (const kind of ['list', 'file_read', 'search', 'command', 'file_edit', 'file_write', 'web', 'mcp'])
    assert.ok(kinds.has(kind), `a ${kind} step`)
  const edits = started.filter((event) => event.payload?.kind === 'file_edit' || event.payload?.kind === 'file_write')
  assert.equal(edits.length, 6)
  assert.ok(edits.every((event) => Number(event.payload?.addedLines) > 0))
  const sizes = first
    .filter((event) => event.type === 'tool_output')
    .map((event) => String(event.payload?.output).length)
  assert.ok(Math.min(...sizes) >= 300 && Math.min(...sizes) < 1_000, `smallest output ${Math.min(...sizes)}`)
  assert.ok(Math.max(...sizes) >= 100_000 && Math.max(...sizes) < 110_000, `largest output ${Math.max(...sizes)}`)
  assert.equal(textOf(second), textOf(first))
  assert.equal(textOf(second, 'reasoning_delta'), textOf(first, 'reasoning_delta'))
  assert.deepEqual(second, first)
  const total = mockReplayRecording('heavy-turn')!.reduce((sum, step) => sum + step.delayMs, 0)
  assert.ok(Math.abs(total - 30_000) < 300, `${total}ms`)
})

test('a recording that does not exist fails the turn and names the ones that do', async () => {
  const events = await play('/replay nothing-here 0')
  assert.deepEqual(
    events.map((event) => event.type),
    ['turn_started', 'turn_failed'],
  )
  assert.match(String(events[1]!.payload?.message), /long-stream, heavy-turn/)
})

test('a speed above zero keeps the recorded pace, scaled', async () => {
  const total = mockReplayRecording('heavy-turn')!.reduce((sum, step) => sum + step.delayMs, 0)
  const began = performance.now()
  await play('/replay heavy-turn 0.01')
  const took = performance.now() - began
  // A lower bound only: a loaded machine can be slower, never faster.
  assert.ok(took >= total * 0.01 - 5, `took ${Math.round(took)}ms`)
})

test('an abort ends a replay at once, even in the middle of a long wait', async () => {
  const abort = new AbortController()
  const stream = await createMockConversationProvider().sendTurn(turnInput('/replay long-stream 1', abort.signal))
  const events: ConversationEvent[] = []
  const began = performance.now()
  for await (const event of stream as AsyncIterable<ConversationEvent>) {
    events.push(event)
    // The first text is nearly a second away: abort while waiting for it.
    if (event.type === 'turn_started') setTimeout(() => abort.abort(), 20)
  }
  assert.deepEqual(
    events.map((event) => event.type),
    ['turn_started'],
  )
  assert.ok(performance.now() - began < 500, 'the wait did not run out')
})

test('a Stop in the middle of a replayed turn ends it as a real interrupt does', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'mock-replay-'))
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    getProviderById: () => undefined,
    adapters: [createMockConversationProvider()],
  })
  try {
    const events: ConversationEvent[] = []
    let deltasSeen: () => void = () => {}
    const fiveDeltas = new Promise<void>((resolve) => (deltasSeen = resolve))
    runtime.onEvent((event) => {
      events.push(event)
      if (events.filter((seen) => seen.type === 'content_delta').length === 5) deltasSeen()
    })
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'mock-provider',
      modelId: 'mock-model',
    })
    assert.ok(started.ok)
    const sessionId = started.session.sessionId
    // A tenth of the recorded pace: the first text in about 90ms, the whole
    // answer in about two seconds.
    const sending = runtime.sendTurn({ sessionId, message: '/replay long-stream 0.1' })
    await fiveDeltas
    const stopped = await runtime.interrupt({ sessionId })
    assert.ok(stopped.ok)
    assert.equal(stopped.session.status, 'ready')
    await sending
    const atStop = events.length
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(events.length, atStop, 'nothing more arrives once the turn is stopped')
    const turn = events.filter((event) => event.type !== 'user_message' && event.payload?.turnId)
    const last = events.at(-1)!
    assert.equal(last.type, 'turn_failed')
    assert.equal(last.payload?.reason, 'interrupted')
    assert.ok(!turn.some((event) => event.type === 'turn_completed'))
    const deltas = events.filter((event) => event.type === 'content_delta').length
    assert.ok(deltas >= 5 && deltas < 100, `${deltas} deltas before the stop`)

    // The chat takes the next turn as usual, and plays it whole.
    const next = await runtime.sendTurn({ sessionId, message: '/replay long-stream 0' })
    assert.ok(next.ok)
    assert.equal(next.session.status, 'ready')
    assert.equal(events.at(-1)!.type, 'turn_completed')
  } finally {
    await runtime.shutdown()
  }
})
