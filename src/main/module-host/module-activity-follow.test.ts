import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test, vi } from 'vitest'

import { defaultAgent, type AgentState } from '../../shared/agent-state'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import type { ActivityFollowStepsOptions, ActivityStepsFrame } from '../../shared/modules/activity-service'
import { testChatDatabase } from '../../../tests/studio-database'
import { ConversationRuntime } from '../conversation-runtime'
import { ConversationSessionApi } from '../conversation-session-api'
import type { ConversationProviderAdapter } from '../providers/conversation-provider-adapter'
import { createMockConversationProvider } from '../providers/mock-conversation-provider'
import { createModuleActivityRegistry } from './module-activity'
import { createActivityStepsStream } from './module-activity-follow'

type Row = [type: ConversationEvent['type'], payload: Record<string, unknown>]

const event = ([type, payload]: Row, seq: number): ConversationEvent => ({
  id: `e${seq}`,
  seq,
  sessionId: 's',
  workspaceId: 'ws-1',
  agentId: 'a1',
  providerId: 'claude-agent',
  modelId: 'opus',
  type,
  createdAt: seq * 1000,
  payload,
})
const turnRows = (id: string): Row[] => [
  ['user_message', { turnId: id, text: `Ask ${id}` }],
  ['turn_started', { turnId: id }],
  ['tool_started', { turnId: id, toolUseId: `${id}-c`, tool: 'Read', input: { path: 'a.ts' } }],
  ['tool_output', { turnId: id, toolUseId: `${id}-c`, output: 'ok', status: 'ok' }],
  ['turn_completed', { turnId: id }],
]

describe('the frames of a follow', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** A follow joined to a log that holds `rows`, and what it delivered. */
  function follow(rows: Row[], options: ActivityFollowStepsOptions = {}, hasMore = false) {
    const frames: ActivityStepsFrame[] = []
    const events = rows.map((row, index) => event(row, index + 1))
    const stream = createActivityStepsStream(options, (frame) => frames.push(frame))
    stream.receive({ type: 'snapshot', page: { events, hasMore, beforeCursor: hasMore ? 1 : null }, generation: 'g' })
    stream.receive({ type: 'synchronized', seq: events.length, generation: 'g' })
    let seq = events.length
    const live = (...more: Row[]) => {
      for (const row of more) stream.receive({ type: 'event', event: event(row, ++seq) })
    }
    return { frames, stream, live }
  }
  const types = (frames: ActivityStepsFrame[]) => frames.map((frame) => frame.type)

  test('a snapshot and a fence, then the changes of a moment as one frame', () => {
    const { frames, live } = follow(turnRows('t1').slice(0, 3))
    assert.deepEqual(types(frames), ['snapshot', 'synchronized'])
    live(...turnRows('t1').slice(3, 4), ['content_delta', { turnId: 't1', text: 'All ' }])
    live(['content_delta', { turnId: 't1', text: 'done.' }])
    assert.deepEqual(types(frames), ['snapshot', 'synchronized'])
    vi.advanceTimersByTime(250)
    const changed = frames[2]
    assert.ok(changed?.type === 'changed')
    assert.deepEqual(types(frames), ['snapshot', 'synchronized', 'changed'])
    assert.equal(changed.seq, 6)
    assert.deepEqual([changed.steps[0]!.state, changed.steps[0]!.calls[0]!.status], ['done', 'ok'])
    assert.equal(changed.turns[0]!.reply, 'All done.')
    assert.deepEqual([changed.messages, changed.lanes], [[], []], 'what did not change is not sent again')
  })

  test('a cursor that the page vouches for gets only what changed since it', () => {
    const rows = [...turnRows('t1'), ...turnRows('t2')]
    const resumed = follow(rows, { afterSeq: 8, generation: 'g' })
    assert.deepEqual(types(resumed.frames), ['changed', 'synchronized'])
    const changed = resumed.frames[0]
    assert.ok(changed?.type === 'changed')
    assert.deepEqual(
      [changed.turns.map(({ id }) => id), changed.steps.map(({ id }) => id), changed.messages],
      [['t2'], ['t2-c'], []],
    )
    assert.deepEqual(types(follow(rows, { afterSeq: 10, generation: 'g' }).frames), ['synchronized'])
  })

  test('any other cursor gets a snapshot that replaces what the caller holds', () => {
    const rows = turnRows('t1')
    for (const { frames } of [
      follow(rows, { afterSeq: 3, generation: 'another' }),
      follow(rows, { afterSeq: 3 }),
      follow(rows, { afterSeq: 99, generation: 'g' }),
    ])
      assert.ok(frames[0]?.type === 'snapshot' && frames[0].reset)
    // The page starts after the place that the cursor names.
    const late = createFrames((stream) => {
      stream.receive({
        type: 'snapshot',
        page: { events: rows.map((row, index) => event(row, index + 50)), hasMore: true, beforeCursor: 50 },
        generation: 'g',
      })
      stream.receive({ type: 'synchronized', seq: 54, generation: 'g' })
    })
    assert.ok(late[0]?.type === 'snapshot' && late[0].reset)
  })
  function createFrames(run: (stream: ReturnType<typeof createActivityStepsStream>) => void): ActivityStepsFrame[] {
    const frames: ActivityStepsFrame[] = []
    run(createActivityStepsStream({ afterSeq: 10, generation: 'g' }, (frame) => frames.push(frame)))
    return frames
  }

  test('a rewind sends a snapshot, as something that was shown is gone', () => {
    const { frames, live } = follow([...turnRows('t1'), ...turnRows('t2')])
    live(['session_updated', { rewoundFromSeq: 6 }])
    vi.advanceTimersByTime(250)
    const snapshot = frames[2]
    assert.ok(snapshot?.type === 'snapshot' && snapshot.reset)
    assert.deepEqual(
      snapshot.page.turns.map(({ id }) => id),
      ['t1'],
    )
    assert.deepEqual(types(frames.slice(3)), ['synchronized'])
  })

  test('a long follow lets go of old turns without a word, and goes on', () => {
    const { frames, live } = follow(turnRows('t1'), { turnLimit: 1 })
    for (const id of ['t2', 't3', 't4', 't5']) {
      live(...turnRows(id))
      vi.advanceTimersByTime(250)
    }
    assert.deepEqual(types(frames.slice(2)), ['changed', 'changed', 'changed', 'changed'])
    assert.deepEqual(
      frames.slice(2).map((frame) => frame.type === 'changed' && frame.turns.map(({ id }) => id)),
      [['t2'], ['t3'], ['t4'], ['t5']],
    )
  })

  test('an error is told after the last changes, and nothing follows a close', () => {
    const { frames, live, stream } = follow(turnRows('t1'))
    live(...turnRows('t2'))
    stream.receive({ type: 'error', message: 'Gone.' })
    assert.deepEqual(types(frames.slice(2)), ['changed', 'error'])
    live(...turnRows('t3'))
    stream.close()
    vi.advanceTimersByTime(1000)
    assert.equal(frames.length, 4)
  })
})

test('the service pages, follows and reads the detail of a chat that the runtime runs, redacted', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'activity-steps-'))
  let release = (): void => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const adapter: ConversationProviderAdapter = {
    ...createMockConversationProvider(),
    async *sendTurn(input) {
      const make = (type: ConversationEvent['type'], payload: Record<string, unknown>): ConversationEvent => ({
        id: '',
        sessionId: input.sessionId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        providerId: input.providerId,
        modelId: input.modelId,
        createdAt: Date.now(),
        type,
        payload: { turnId: input.turnId, ...payload },
      })
      yield make('turn_started', {})
      yield make('content_delta', { text: 'I will run it.' })
      yield make('tool_started', {
        toolCallId: `${input.message}-call`,
        tool: 'Bash',
        input: { command: 'ls', apiKey: 'private-value' },
      })
      if (input.message === 'second') await held
      yield make('tool_output', { toolCallId: `${input.message}-call`, output: 'x'.repeat(5000), isError: false })
      yield make('content_delta', { text: 'Done.' })
      yield make('turn_completed', {})
    },
  }
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
  })
  const chat = {
    ...defaultAgent('a1'),
    runtimeKind: 'conversation',
    conversation: { providerId: adapter.id, modelId: 'm' },
  } as AgentState
  const agents: Record<string, AgentState> = {}
  let changed = (): void => {}
  const activity = createModuleActivityRegistry({
    getWorkspaces: () => [
      { id: 'ws-1', folderPath: workspaceRoot, agents },
      { id: 'ws-2', folderPath: null, agents: { a1: chat } },
    ],
    runtime,
    sessions: new ConversationSessionApi(runtime),
    onWorkspacesChanged: (listener) => {
      changed = listener
      return () => {}
    },
  })
  const { registry } = activity
  const ref = { workspaceId: 'ws-1', agentId: 'a1' }
  const until = (check: () => boolean) => vi.waitFor(() => assert.ok(check()), { timeout: 5000 })
  try {
    const session = await runtime.startSession({
      workspaceRoot,
      ...ref,
      providerId: adapter.id,
      modelId: adapter.listModels()[0],
    })
    assert.ok(session.ok)
    const { sessionId } = session.session
    await runtime.sendTurn({ sessionId, message: 'first' })

    const unknown = await registry.steps('ext', ref)
    assert.equal(unknown.ok ? null : unknown.code, 'not_found')
    const frames: ActivityStepsFrame[] = []
    const stop = registry.followSteps('ext', ref, undefined, (frame) => frames.push(frame))
    agents.a1 = chat
    changed()
    await until(() => frames.length === 2)
    assert.ok(frames[0]?.type === 'snapshot' && frames[0].page.steps[0]?.said === 'I will run it.')

    const sending = runtime.sendTurn({ sessionId, message: 'second' })
    const secondStep = () => {
      const last = frames.findLast((frame) => frame.type === 'changed' && frame.steps.length > 0)
      return last?.type === 'changed' ? last.steps.at(-1) : undefined
    }
    await until(() => secondStep()?.state === 'running')
    release()
    await sending
    await until(() => secondStep()?.state === 'done')
    stop()

    const newest = await registry.steps('ext', ref, { turnLimit: 1 })
    assert.ok(newest.ok && newest.page.hasMore && newest.page.before !== null)
    assert.deepEqual(
      newest.page.messages.map((message) => message.text),
      ['second'],
    )
    assert.equal(newest.page.turns[0]!.reply, 'Done.')
    assert.equal(newest.page.steps[0]!.calls[0]!.outputCut, true)
    const earlier = await registry.steps('ext', ref, { before: newest.page.before, turnLimit: 5 })
    assert.ok(earlier.ok && !earlier.page.hasMore)
    assert.deepEqual(
      earlier.page.messages.map((message) => message.text),
      ['first'],
    )

    const detail = await registry.stepDetail('ext', ref, 'second-call')
    assert.ok(detail.ok)
    assert.deepEqual(detail.detail.input, { command: 'ls', apiKey: '[redacted]' })
    assert.equal(String(detail.detail.output).length, 5000)
    assert.deepEqual([detail.detail.status, detail.detail.cut], ['ok', false])

    const code = async (answer: Promise<{ ok: boolean; code?: string }>) => (await answer).code
    assert.equal(await code(registry.stepDetail('ext', ref, 'nope')), 'not_found')
    assert.equal(await code(registry.stepDetail('ext', ref, ' ')), 'invalid_input')
    assert.equal(await code(registry.steps('ext', { workspaceId: 'ws-2', agentId: 'a1' })), 'unavailable')
    assert.equal(await code(registry.steps('ext', { workspaceId: 'ws-1' } as never)), 'invalid_input')
    assert.equal(await code(registry.steps('ext', ref, { before: 0 })), 'invalid_input')
    assert.equal(await code(registry.steps('ext', ref, { turnLimit: 101 })), 'invalid_input')
    assert.throws(() => registry.followSteps('ext', ref, { afterSeq: -1 }, () => {}), /afterSeq/)

    // A chat whose record goes ends its stream with a sentence.
    const last: ActivityStepsFrame[] = []
    registry.followSteps('ext', ref, undefined, (frame) => last.push(frame))
    await until(() => last.length === 2)
    delete agents.a1
    await runtime.sendTurn({ sessionId, message: 'third' })
    await until(() => last.at(-1)?.type === 'error')
  } finally {
    activity.dispose()
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})
