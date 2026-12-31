import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'

import { recapMessages } from './conversation-handoff-recap'
import { ConversationRuntime } from './conversation-runtime'
import type { ConversationProviderAdapter, MockAdapterSessionInput } from './providers/conversation-provider-adapter'
import type { ConversationCapabilities, ConversationEvent, ConversationEventType } from '../shared/conversation-runtime'

// A chat that moves to another agent (ConversationRuntime.switchAgent): one
// transcript, a session of its own for each agent, and the first message to
// the new one carrying what was said.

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
  approvals: true,
  questions: false,
  planMode: false,
  images: false,
  skills: 'none',
  reasoningEfforts: null,
  interrupt: true,
  resume: true,
  subagents: true,
  cost: false,
  contextMeter: false,
  liveModelSwitch: false,
  rewind: true,
  fork: true,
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

/** What an agent was sent: the session it went to, and the words ahead of the message. */
type Sent = { agent: string; session: string; message: string; before?: string }

type Script = {
  /** The session that an agent was last started with. */
  started?: Parameters<ConversationProviderAdapter['startSession']>[0]
  /** Whether a sub-agent of the chat has not ended. */
  openSubagents?: boolean
  hold?: Promise<void>
  extra?: (input: MockAdapterSessionInput & { turnId: string }) => ConversationEvent[]
}

// Two kinds of agent: `pointed` is told of a handoff by its adapter, as Claude
// Code is, and any other is handed the conversation as text, as Codex and the
// ACP agents are.
function agentNamed(id: string, sent: Sent[], script: Script): ConversationProviderAdapter {
  type State = { session: string | null; entries: number; before?: string }
  const states = new Map<string, State>()
  let opened = 0
  return {
    id,
    displayName: id,
    sessions: 'stateful',
    capabilities: { ...CAPABILITIES, ...(id === 'planner' ? { planMode: true } : {}) },
    listModels: () => ['model'],
    startSession: (input) => {
      script.started = input
      const text = input.seedFromHistory
        ? input.fallbackHistory?.map((entry) => `${entry.role}: ${entry.content}`).join('\n')
        : undefined
      states.set(input.sessionId, {
        session: input.resumeSessionId ?? null,
        entries: 0,
        before: id === 'pointed' ? (input.handoffSeed ?? input.handoffPath) : text,
      })
      return [event(input, 'session_started', { providerSessionId: input.resumeSessionId ?? null })]
    },
    async *sendTurn(input) {
      const state = states.get(input.sessionId)!
      yield event(input, 'turn_started', { turnId: input.turnId })
      if (!state.session) {
        state.session = `${id}-${++opened}`
        yield event(input, 'session_updated', { providerSessionId: state.session })
      }
      sent.push({
        agent: id,
        session: state.session,
        message: input.message,
        ...(state.before ? { before: state.before } : {}),
      })
      if (state.before) {
        state.before = undefined
        yield event(input, 'session_updated', { historySeeded: true })
      }
      for (const extra of script.extra?.(input) ?? []) yield extra
      if (script.hold) await script.hold
      yield event(input, 'content_delta', { turnId: input.turnId, text: `${id} on ${input.message}` })
      if (input.message.startsWith('fail')) {
        yield event(input, 'turn_failed', { turnId: input.turnId, message: 'usage limit reached' })
        return
      }
      yield event(input, 'turn_completed', {
        turnId: input.turnId,
        providerCursor: { sessionId: state.session, at: `${state.session}-${++state.entries}` },
      })
    },
    resolveApproval: () => [],
    interrupt: () => [],
    stopSession: (input) => [event(input, 'session_closed')],
    rewind: async (input) => {
      const state = states.get(input.sessionId)
      if (state) state.session = input.cursor?.sessionId ?? null
      return { ok: true }
    },
    fork: async (input) => ({ ok: true, cursor: input.exact ? input.cursor : null }),
    ...(id === 'pointed' ? { handoff: async () => ({ ok: true as const }) } : {}),
  }
}

async function setup(first: string, script: Script = {}) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'builddog-conversation-switch-'))
  roots.add(workspaceRoot)
  const sent: Sent[] = []
  const key = { workspaceRoot, workspaceId: 'workspace', agentId: 'agent' }
  const open = () => {
    const runtime = new ConversationRuntime({
      database: testChatDatabase(),
      adapters: ['pointed', 'told', 'planner'].map((id) => agentNamed(id, sent, script)),
      getProviderById: () => undefined,
      hasOpenSubagents: () => script.openSubagents === true,
      secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
    })
    runtimes.add(runtime)
    return runtime
  }
  let runtime = open()
  let agent = first
  const chat = {
    key,
    sent,
    get runtime() {
      return runtime
    },
    // Sends as a client does: it starts the chat on the agent it is with.
    start: async (agentId = 'agent') => {
      const live = runtime.listSessions({ workspaceId: 'workspace', agentId })
      const open = live.ok ? live.sessions.find((entry) => entry.status !== 'stopped') : undefined
      if (open) return open.sessionId
      const started = await runtime.startSession({ ...key, agentId, providerId: agent, modelId: 'model' })
      assert.ok(started.ok)
      return started.session.sessionId
    },
    send: async (message: string, agentId?: string) => {
      const sessionId = await chat.start(agentId)
      assert.ok((await runtime.sendTurn({ sessionId, message })).ok)
      return sent.at(-1)!
    },
    move: async (to: string, mode?: 'plan') => {
      const moved = await runtime.switchAgent({ key, providerId: to, modelId: 'model', ...(mode ? { mode } : {}) })
      if (moved.ok) agent = to
      return moved
    },
    restart: async () => {
      await runtime.shutdown()
      runtime = open()
    },
    events: async (agentId = 'agent') => {
      const transcript = await runtime.readTranscript({ ...key, agentId })
      assert.ok(transcript.ok)
      return transcript.events
    },
    seqOf: async (text: string) =>
      (await chat.events()).findLast((entry) => entry.type === 'user_message' && entry.payload?.text === text)?.seq ??
      0,
    // The moves still in view, as `from > to`.
    moves: async (agentId?: string) => {
      const events = await chat.events(agentId)
      const hidden = events.flatMap(({ seq = 0, payload }) =>
        typeof payload?.rewoundFromSeq === 'number' ? [{ from: payload.rewoundFromSeq, before: seq }] : [],
      )
      return events
        .filter(({ seq = 0 }) => !hidden.some((range) => seq >= range.from && seq < range.before))
        .flatMap((entry) =>
          entry.type === 'context_handed_off'
            ? [`${(entry.payload?.from as { providerId: string }).providerId} > ${entry.providerId}`]
            : [],
        )
    },
  }
  return chat
}

test.each([
  ['pointed', 'told'],
  ['told', 'pointed'],
])('a chat moves from %s to %s, which is told what was said with its first message, once', async (from, to) => {
  const chat = await setup(from)
  await chat.send('check the tag')
  await chat.send('fail here')
  expect(await chat.move(to)).toEqual({ ok: true })
  // Nothing has gone to the new agent, and the old one's session is over.
  expect(chat.sent.every((entry) => entry.agent === from)).toBe(true)
  const listed = chat.runtime.listSessions({ workspaceId: 'workspace', agentId: 'agent' })
  expect(listed.ok && listed.sessions).toEqual([])

  const mark = (await chat.events()).at(-1)
  expect(mark).toMatchObject({
    type: 'context_handed_off',
    providerId: to,
    payload: { from: { providerId: from, modelId: 'model' }, providerSessionId: null },
  })
  const file = await readFile(String(mark?.payload?.path), 'utf8')
  expect(file).toContain('another agent had until now')
  expect(file).toContain('check the tag')

  const first = await chat.send('go on')
  expect(first).toMatchObject({ agent: to, message: 'go on' })
  expect(first.before).toContain(String(mark?.payload?.path))
  expect(first.before).toContain('user: check the tag')
  expect(first.before).toContain(`assistant: ${from} on check the tag`)
  // A turn that failed is why many a chat moves, so it is told of too.
  expect(first.before).toContain('user: fail here')
  expect((await chat.send('and then?')).before).toBeUndefined()
  expect(await chat.moves()).toEqual([`${from} > ${to}`])
})

test('a move is still owed after a restart, and the listing names the new agent', async () => {
  const chat = await setup('pointed')
  await chat.send('check the tag')
  await chat.move('told')
  await chat.restart()
  const threads = await chat.runtime.listThreads(chat.key)
  expect(threads.ok && threads.threads[0]).toMatchObject({ providerId: 'told', model: 'model' })
  expect((await chat.send('go on')).before).toContain('user: check the tag')
  await chat.restart()
  expect(await chat.send('and then?')).toEqual({ agent: 'told', session: 'told-1', message: 'and then?' })
})

test('moved back after a message, the first agent starts afresh and is told what the other did', async () => {
  const chat = await setup('pointed')
  await chat.send('check the tag')
  await chat.move('told')
  await chat.send('go on')
  await chat.move('pointed')
  const back = await chat.send('and now?')
  expect(back.session).toBe('pointed-2')
  expect(back.before).toContain('assistant: told on go on')
  expect(await chat.moves()).toEqual(['pointed > told', 'told > pointed'])
})

test('moved back before any message, the chat goes on in the session it had, with no line', async () => {
  const chat = await setup('pointed')
  await chat.send('check the tag')
  await chat.move('told')
  await chat.start()
  expect(await chat.move('pointed')).toEqual({ ok: true })
  expect(await chat.moves()).toEqual([])
  await chat.restart()
  expect(await chat.send('go on')).toEqual({ agent: 'pointed', session: 'pointed-1', message: 'go on' })
})

test('only a move is taken back in the old session: after an edit or a fork, that agent is told what stands', async () => {
  const chat = await setup('pointed')
  await chat.send('one')
  await chat.send('two')
  await chat.move('told')
  await chat.send('three')
  const at = await chat.seqOf('two')
  const fork = { ...chat.key, agentId: 'fork' }
  expect(await chat.runtime.forkAtTurn({ key: chat.key, newAgentId: 'fork', side: 'user', turnSeq: at })).toEqual({
    ok: true,
  })
  expect(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: at })).toEqual({ ok: true })

  expect(await chat.runtime.switchAgent({ key: fork, providerId: 'pointed', modelId: 'model' })).toEqual({ ok: true })
  expect(await chat.move('pointed')).toEqual({ ok: true })
  for (const agentId of ['agent', 'fork']) {
    const next = await chat.send('two, again', agentId)
    expect(next.session).not.toBe('pointed-1')
    expect(next.before).toContain('user: one')
    expect(next.before).not.toContain('user: two')
  }
})

test('a chat whose sub-agent still works is neither moved nor edited back past its move', async () => {
  const script: Script = {}
  const chat = await setup('pointed', script)
  await chat.send('one')
  script.openSubagents = true
  expect(await chat.move('told')).toMatchObject({ ok: false, message: expect.stringContaining('still working') })
  script.openSubagents = false
  const closed: unknown[] = []
  chat.runtime.onEvent((entry) => entry.type === 'session_closed' && closed.push(entry.payload))
  await chat.move('told')
  // What the chat launched is told by this that the chat goes on.
  expect(closed).toEqual([expect.objectContaining({ chatGoesOn: true })])
  await chat.send('two')
  script.openSubagents = true
  expect(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('one') })).toMatchObject({
    ok: false,
    message: expect.stringContaining('still working'),
  })
  expect(closed).toHaveLength(1)
})

test('the recap holds a reply that the agent gave by itself', async () => {
  const script: Script = {}
  const chat = await setup('pointed', script)
  await chat.send('check in the background')
  const input = script.started!
  const turn = { turnId: 'by-itself' }
  input.onSessionEvent!(event(input, 'turn_started', turn))
  input.onSessionEvent!(event(input, 'content_delta', { ...turn, text: 'Three tests fail.' }))
  input.onSessionEvent!(event(input, 'turn_completed', turn))
  await vi.waitFor(async () => expect((await chat.events()).at(-1)?.payload?.turnId).toBe('by-itself'))
  await chat.move('told')
  expect((await chat.send('fix them')).before).toContain('assistant: Three tests fail.')
})

test('moved twice before any message, the chat shows one move, from the agent that answered last', async () => {
  const chat = await setup('pointed')
  await chat.send('check the tag')
  await chat.move('told')
  await chat.move('planner')
  expect(await chat.moves()).toEqual(['pointed > planner'])
  expect((await chat.send('go on')).before).toContain('assistant: pointed on check the tag')
})

test.each(['live', 'at rest'])(
  'edited back into the first agent’s part (%s), the chat stays with the agent it is with',
  async (state) => {
    const chat = await setup('pointed')
    await chat.send('one')
    await chat.send('two')
    await chat.move('told')
    await chat.send('three')
    if (state === 'at rest') await chat.restart()
    expect(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('two') })).toEqual({ ok: true })
    const again = await chat.send('two, again')
    expect(again).toMatchObject({ agent: 'told', session: state === 'live' ? 'told-2' : 'told-1' })
    expect(again.before).toContain('user: one')
    expect(again.before).not.toContain('user: two')
    expect(again.before).not.toContain('user: three')
    expect(await chat.moves()).toEqual(['pointed > told'])
  },
)

test('the first message after a move can be edited, and carries the conversation again', async () => {
  const chat = await setup('told')
  await chat.send('one')
  await chat.move('pointed')
  await chat.send('two')
  expect(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('two') })).toEqual({ ok: true })
  const again = await chat.send('two, again')
  expect(again.before).toContain('user: one')
  expect(again.before).not.toContain('user: two')
  expect(await chat.moves()).toEqual(['told > pointed'])
})

test('edited back to its very first message, the chat owes the new agent nothing', async () => {
  const chat = await setup('told')
  await chat.send('one')
  await chat.move('pointed')
  await chat.send('two')
  expect(await chat.runtime.rewindToTurn({ key: chat.key, turnSeq: await chat.seqOf('one') })).toEqual({ ok: true })
  expect((await chat.send('one, again')).before).toBeUndefined()
  expect(await chat.moves()).toEqual([])
})

test('a fork made in the first agent’s part runs on the agent that has the chat, which is told what it holds', async () => {
  const chat = await setup('told')
  await chat.send('one')
  await chat.send('two')
  await chat.move('pointed')
  await chat.send('three')
  const forked = await chat.runtime.forkAtTurn({
    key: chat.key,
    newAgentId: 'fork',
    side: 'user',
    turnSeq: await chat.seqOf('two'),
  })
  expect(forked).toEqual({ ok: true })
  expect(await chat.moves('fork')).toEqual(['told > pointed'])
  const first = await chat.send('go on', 'fork')
  expect(first.agent).toBe('pointed')
  expect(first.before).toContain('user: one')
  expect(first.before).not.toContain('user: two')
})

test('a fork made after the move branches the new agent’s session', async () => {
  const chat = await setup('told')
  await chat.send('one')
  await chat.move('pointed')
  await chat.send('two')
  await chat.send('three')
  const forked = await chat.runtime.forkAtTurn({
    key: chat.key,
    newAgentId: 'fork',
    side: 'user',
    turnSeq: await chat.seqOf('three'),
  })
  expect(forked).toEqual({ ok: true })
  expect(await chat.send('go on', 'fork')).toEqual({ agent: 'pointed', session: 'pointed-1', message: 'go on' })
})

test('a chat that is working, or asking something, is not moved', async () => {
  let release = () => undefined as void
  const script: Script = { hold: new Promise<void>((resolve) => (release = resolve)) }
  const chat = await setup('told', script)
  const sessionId = await chat.start()
  const turn = chat.runtime.sendTurn({ sessionId, message: 'one' })
  await expect.poll(() => chat.sent.length).toBe(1)
  expect(await chat.move('pointed')).toMatchObject({ ok: false, message: expect.stringContaining('Stop the agent') })
  release()
  assert.ok((await turn).ok)

  delete script.hold
  script.extra = (input) => [
    event(input, 'approval_requested', {
      requestId: 'asked',
      kind: 'question',
      blocking: false,
      questions: [{ question: 'Which tag?' }],
    }),
  ]
  await chat.send('two')
  expect(await chat.move('pointed')).toMatchObject({ ok: false, message: expect.stringContaining('Answer the agent') })
  await chat.restart()
  expect(await chat.move('pointed')).toMatchObject({ ok: false, message: expect.stringContaining('Answer the agent') })
})

test('a chat still waits for the answer to its question once its session is gone', async () => {
  const ask: NonNullable<Script['extra']> = (input) => [
    event(input, 'approval_requested', {
      requestId: 'asked',
      kind: 'question',
      blocking: false,
      questions: [{ question: 'Which tag?' }],
    }),
  ]
  const script: Script = {}
  const chat = await setup('told', script)
  const awaits = async () => {
    const listed = await chat.runtime.listThreads(chat.key)
    assert.ok(listed.ok)
    return chat.runtime.awaitsAnswer(chat.key, listed.threads[0]!.lastSeq)
  }
  await chat.send('one')
  await chat.restart()
  expect(await awaits()).toBe(false)

  script.extra = ask
  await chat.send('two')
  await chat.restart()
  expect(await awaits()).toBe(true)

  // Answered, in a session that then goes too.
  delete script.extra
  const sessionId = await chat.start()
  assert.ok((await chat.runtime.respondToRequest({ sessionId, requestId: 'asked', approved: false })).ok)
  await chat.restart()
  expect(await awaits()).toBe(false)
})

test('a chat kept to a mode is not moved to an agent that has no such mode', async () => {
  const chat = await setup('told')
  await chat.send('one')
  expect(await chat.move('pointed', 'plan')).toMatchObject({ ok: false })
  expect(await chat.move('planner', 'plan')).toEqual({ ok: true })
})

test('a chat with no messages moves with nothing to tell', async () => {
  const chat = await setup('told')
  await chat.start()
  expect(await chat.move('pointed')).toEqual({ ok: true })
  expect(await chat.moves()).toEqual([])
  expect(await chat.send('one')).toEqual({ agent: 'pointed', session: 'pointed-1', message: 'one' })
})

test('the recap keeps the latest messages whole, shortens older ones and stays within its budget', () => {
  const long = 'word '.repeat(2_000)
  const history = Array.from({ length: 200 }, (_, index) => ({
    role: index % 2 ? ('assistant' as const) : ('user' as const),
    content: `${index} ${long}`,
  }))
  const recap = recapMessages(history)
  expect(recap.at(-1)).toEqual(history.at(-1))
  expect(recap[0].content.length).toBeLessThan(600)
  expect(recap.reduce((sum, message) => sum + message.content.length, 0)).toBeLessThanOrEqual(48_000)
  // One message larger than the budget is cut, not dropped.
  const huge = recapMessages([{ role: 'user', content: 'x'.repeat(100_000) }])
  expect(huge[0].content.length).toBeLessThan(33_000)
})
