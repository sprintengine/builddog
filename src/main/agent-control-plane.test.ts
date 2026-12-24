import assert from 'node:assert/strict'
import type { AgentPhase, TerminalSessionSnapshot } from '../shared/electron-api'
import type { ConversationSessionSummary } from '../shared/conversation-runtime'
import { createAgentControlPlane, type ControlPlaneConversationPort } from './agent-control-plane'
import { test } from 'vitest'

test('agent-control-plane', async () => {
  const tests: Array<{ name: string; body: () => Promise<void> | void }> = []
  function run(name: string, body: () => Promise<void> | void): void {
    tests.push({ name, body })
  }

  const PASTE_START = '\x1b[200~'
  const PASTE_END = '\x1b[201~'

  function agentSession(overrides: Partial<TerminalSessionSnapshot> = {}): TerminalSessionSnapshot {
    return {
      sessionId: 'session-1',
      processAlive: true,
      kind: 'agent',
      visible: false,
      suspended: false,
      reapExempt: false,
      startedAt: 0,
      lastOutputAt: null,
      lastInputAt: null,
      lastVisibleAt: null,
      activity: { kind: 'idle', since: 0 },
      agentState: { phase: 'idle', since: 0, source: 'hook' },
      exitedAt: null,
      outputBufferLength: 0,
      fileChanges: [],
      activeSubagents: 0,
      contextUsage: null,
      retainedOutputBytes: 0,
      ...overrides,
    }
  }

  function conversationSession(overrides: Partial<ConversationSessionSummary> = {}): ConversationSessionSummary {
    return {
      sessionId: 'chat-1',
      workspaceId: 'ws-1',
      agentId: 'designer',
      providerId: 'claude-agent',
      modelId: 'claude-opus-5',
      status: 'ready',
      createdAt: 0,
      updatedAt: 0,
      ...overrides,
    }
  }

  // A clock the plane's own waits drive: every `delay` advances it, so readiness
  // gates, confirmations and timeouts resolve deterministically without sleeping.
  function makeClock(start = 1_000): { now: () => number; delay: (ms: number) => Promise<void> } {
    let current = start
    return {
      now: () => current,
      delay: async (ms: number) => {
        current += ms
      },
    }
  }

  type Harness = {
    plane: ReturnType<typeof createAgentControlPlane>
    writes: Array<{ sessionId: string; data: string }>
    sessions: TerminalSessionSnapshot[]
    now: () => number
  }

  function makeHarness(
    options: {
      sessions?: TerminalSessionSnapshot[]
      conversation?: ControlPlaneConversationPort
      onWrite?: (sessionId: string, data: string) => void
      throwOnWrite?: string
    } = {},
  ): Harness {
    const sessions = options.sessions ?? [agentSession()]
    const writes: Array<{ sessionId: string; data: string }> = []
    const clock = makeClock()

    const plane = createAgentControlPlane({
      terminal: {
        list: () => sessions,
        write: (sessionId, data) => {
          if (options.throwOnWrite === sessionId) throw new Error('pty is gone')
          writes.push({ sessionId, data })
          // The real runtime stamps `lastInputAt` on every write it accepts; the
          // user-typing guard reads that field, so the fake has to stamp it too.
          const session = sessions.find((entry) => entry.sessionId === sessionId)
          if (session) session.lastInputAt = clock.now()
          options.onWrite?.(sessionId, data)
        },
      },
      ...(options.conversation ? { conversation: options.conversation } : {}),
      now: clock.now,
      delay: clock.delay,
    })

    return { plane, writes, sessions, now: clock.now }
  }

  // ── Submit determinism ──────────────────────────────────────────────────────

  run('send pastes the text bracketed and submits with a separate carriage return', async () => {
    const harness = makeHarness()
    const result = await harness.plane.send({ sessionId: 'session-1' }, 'do the thing')

    assert.equal(result.ok, true)
    assert.equal(harness.writes.length, 2, 'the text and the submit are separate writes')
    assert.equal(harness.writes[0].data, `${PASTE_START}do the thing${PASTE_END}`)
    assert.equal(harness.writes[1].data, '\r', 'the CR is dispatched on its own, not inside the paste')
  })

  run('a send’s precondition is checked in the queue, right before typing, and can stop it', async () => {
    const harness = makeHarness()
    let blocker: string | null = 'Something may be typed at the agent’s prompt.'
    const refused = await harness.plane.send({ sessionId: 'session-1' }, '/compact', { precondition: () => blocker })
    assert.deepEqual(refused, {
      ok: false,
      sessionId: 'session-1',
      reason: 'unsupported',
      message: 'Something may be typed at the agent’s prompt.',
    })
    assert.equal(harness.writes.length, 0, 'nothing is typed')
    blocker = null
    assert.equal(
      (await harness.plane.send({ sessionId: 'session-1' }, '/compact', { precondition: () => blocker })).ok,
      true,
    )
    assert.equal(harness.writes.length, 2)
  })

  // ── Single writer per session ───────────────────────────────────────────────

  run('concurrent sends to one session never interleave their bytes', async () => {
    const harness = makeHarness()
    const [first, second] = await Promise.all([
      harness.plane.send({ sessionId: 'session-1' }, 'first'),
      harness.plane.send({ sessionId: 'session-1' }, 'second'),
    ])

    assert.equal(first.ok, true)
    assert.equal(second.ok, true)
    assert.deepEqual(
      harness.writes.map((write) => write.data),
      [`${PASTE_START}first${PASTE_END}`, '\r', `${PASTE_START}second${PASTE_END}`, '\r'],
      'the second prompt waits for the first turn to be submitted',
    )
  })

  run('a raw write queues behind a send instead of splitting its paste and submit', async () => {
    const harness = makeHarness()
    const sending = harness.plane.send({ sessionId: 'session-1' }, 'prompt')
    const writing = harness.plane.write({ sessionId: 'session-1' }, 'x')
    await Promise.all([sending, writing])

    assert.deepEqual(
      harness.writes.map((write) => write.data),
      [`${PASTE_START}prompt${PASTE_END}`, '\r', 'x'],
    )
  })

  run('sends to different sessions do not block each other', async () => {
    const harness = makeHarness({
      sessions: [agentSession({ sessionId: 'a' }), agentSession({ sessionId: 'b' })],
    })
    await Promise.all([harness.plane.send({ sessionId: 'a' }, 'one'), harness.plane.send({ sessionId: 'b' }, 'two')])
    assert.equal(harness.writes.filter((write) => write.sessionId === 'a').length, 2)
    assert.equal(harness.writes.filter((write) => write.sessionId === 'b').length, 2)
  })

  run('a failed send does not poison the queue for the next caller', async () => {
    const sessions = [agentSession()]
    let killOnPaste = true
    const harness = makeHarness({
      sessions,
      onWrite: (_sessionId, data) => {
        // The pty dies the moment the first paste lands.
        if (!killOnPaste || !data.startsWith(PASTE_START)) return
        killOnPaste = false
        sessions[0].processAlive = false
      },
    })

    const failed = await harness.plane.send({ sessionId: 'session-1' }, 'one')
    assert.equal(failed.ok, false)
    if (!failed.ok) assert.equal(failed.reason, 'not_alive', 'the submit half refuses a dead pty')

    sessions[0].processAlive = true
    const recovered = await harness.plane.send({ sessionId: 'session-1' }, 'two')
    assert.equal(recovered.ok, true, 'the next caller still gets served')
  })

  // ── Honest failure ──────────────────────────────────────────────────────────

  run('a send to a dead session writes nothing and says so', async () => {
    const harness = makeHarness({ sessions: [agentSession({ processAlive: false })] })
    const result = await harness.plane.send({ sessionId: 'session-1' }, 'hello')
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'not_alive')
    assert.equal(harness.writes.length, 0)
  })

  run('a throwing pty write is reported, not swallowed', async () => {
    const harness = makeHarness({ throwOnWrite: 'session-1' })
    const result = await harness.plane.send({ sessionId: 'session-1' }, 'hello')
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.reason, 'write_failed')
      assert.match(result.message, /pty is gone/)
    }
  })

  // ── Readiness gate ──────────────────────────────────────────────────────────

  run('readyTimeoutMs holds a send until the agent stops working', async () => {
    const sessions = [agentSession({ agentState: { phase: 'tool_use', since: 0, source: 'hook' } })]
    const writes: Array<{ sessionId: string; data: string }> = []
    let polls = 0
    const clock = makeClock()
    const plane = createAgentControlPlane({
      terminal: {
        // The gate re-reads the session each poll; flip it to idle partway so the
        // send lands only after the agent's turn ended.
        list: () => {
          polls += 1
          if (polls > 3) sessions[0].agentState = { phase: 'idle', since: 0, source: 'hook' }
          return sessions
        },
        write: (sessionId, data) => writes.push({ sessionId, data }),
      },
      now: clock.now,
      delay: clock.delay,
    })

    const result = await plane.send({ sessionId: 'session-1' }, 'go', { readyTimeoutMs: 30_000 })
    assert.equal(result.ok, true)
    assert.ok(polls > 3, 'the gate polled while the agent was working')
    assert.equal(writes.length, 2, 'the prompt landed once the agent was idle')
  })

  run('readyTimeoutMs gives up with `busy` when the agent never goes idle', async () => {
    const harness = makeHarness({
      sessions: [agentSession({ agentState: { phase: 'thinking', since: 0, source: 'hook' } })],
    })
    const result = await harness.plane.send({ sessionId: 'session-1' }, 'go', {
      readyTimeoutMs: 500,
    })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'busy')
    assert.equal(harness.writes.length, 0, 'nothing is pasted into a busy agent')
  })

  run('readyTimeoutMs stands down while a person is typing in the pane', async () => {
    const harness = makeHarness({
      sessions: [agentSession({ lastInputAt: 1_000 })],
    })
    const result = await harness.plane.send({ sessionId: 'session-1' }, 'go', {
      readyTimeoutMs: 400,
    })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'user_typing')
    assert.equal(harness.writes.length, 0, 'an automated flush never collides with a human keystroke')
  })

  run("the plane's own write is not mistaken for a person typing", async () => {
    const harness = makeHarness()
    const first = await harness.plane.send({ sessionId: 'session-1' }, 'one')
    assert.equal(first.ok, true)
    // The first send stamped lastInputAt. A gated send right behind it must still
    // go through: that timestamp is ours, not a human's.
    const second = await harness.plane.send({ sessionId: 'session-1' }, 'two', { readyTimeoutMs: 30_000 })
    assert.equal(second.ok, true)
    assert.equal(harness.writes.length, 4)
  })

  run('a plain shell terminal has no phase and is always ready', async () => {
    const harness = makeHarness({
      sessions: [{ ...agentSession({ kind: 'terminal' }), agentState: undefined }],
    })
    const result = await harness.plane.send({ sessionId: 'session-1' }, 'ls', { readyTimeoutMs: 30_000 })
    assert.equal(result.ok, true)
  })

  // ── Conversation transport ──────────────────────────────────────────────────

  run('a conversation session takes a structured turn, never a pty write', async () => {
    const turns: Array<{ sessionId: string; message: string }> = []
    const harness = makeHarness({
      sessions: [],
      conversation: {
        list: () => [conversationSession()],
        sendTurn: async (input) => {
          turns.push(input)
          return { ok: true }
        },
      },
    })

    const result = await harness.plane.send({ sessionId: 'chat-1' }, 'hello there')
    assert.equal(result.ok, true)
    assert.deepEqual(turns, [{ sessionId: 'chat-1', message: 'hello there' }])
    assert.equal(harness.writes.length, 0, 'writing \\r at a conversation session would do nothing')
  })

  run('a rejected conversation turn is reported as a failure', async () => {
    const harness = makeHarness({
      sessions: [],
      conversation: {
        list: () => [conversationSession({ status: 'active' })],
        sendTurn: async () => ({ ok: false, message: 'Conversation turn is already in progress.' }),
      },
    })
    const result = await harness.plane.send({ sessionId: 'chat-1' }, 'hello')
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.reason, 'write_failed')
      assert.match(result.message, /already in progress/)
    }
  })

  run('a conversation session refuses a raw terminal write plainly', async () => {
    const harness = makeHarness({
      sessions: [],
      conversation: {
        list: () => [conversationSession()],
        sendTurn: async () => ({ ok: true }),
      },
    })

    const result = await harness.plane.write({ sessionId: 'chat-1' }, '\r')
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'unsupported')
  })

  run('a stopped conversation session is not alive', async () => {
    const harness = makeHarness({
      sessions: [],
      conversation: {
        list: () => [conversationSession({ status: 'stopped' })],
        sendTurn: async () => ({ ok: true }),
      },
    })
    const result = await harness.plane.send({ sessionId: 'chat-1' }, 'hello')
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.reason, 'not_alive')
  })

  run('a host with no conversation transport still resolves its terminals', async () => {
    const harness = makeHarness()
    assert.equal(harness.plane.listSessions().length, 1)
    const missing = await harness.plane.send({ sessionId: 'chat-1' }, 'hello')
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.reason, 'not_found')
  })

  run('both transports appear in one session list with their phases mapped', () => {
    const phases: AgentPhase[] = []
    const harness = makeHarness({
      conversation: {
        list: () => [
          conversationSession({ sessionId: 'chat-ready' }),
          conversationSession({ sessionId: 'chat-active', status: 'active' }),
          conversationSession({ sessionId: 'chat-approval', status: 'awaiting_approval' }),
        ],
        sendTurn: async () => ({ ok: true }),
      },
    })
    for (const session of harness.plane.listSessions()) {
      if (session.phase) phases.push(session.phase)
    }
    assert.deepEqual(phases, ['idle', 'idle', 'thinking', 'awaiting_input'])
  })

  async function main(): Promise<void> {
    let failed = false
    for (const test of tests) {
      try {
        await test.body()
        console.log(`ok - ${test.name}`)
      } catch (error) {
        failed = true
        console.error(`not ok - ${test.name}`)
        console.error(error)
      }
    }
    if (failed) process.exit(1)
    console.log('agent-control-plane.test.ts: ok')
  }

  const suiteRun = main()

  await suiteRun
})
