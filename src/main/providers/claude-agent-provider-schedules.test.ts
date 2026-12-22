import { afterEach, expect, test, vi } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { copy } from '../../shared/copy'
import { CLAUDE_AGENT_PROVIDER_ID, createClaudeAgentProvider } from './claude-agent-provider'
import { keptSchedules, readClaudeSchedules, SCHEDULE_LIMITS } from './claude-schedules'

// What Claude schedules in a chat keeps the chat's process, within limits. The
// lists are the ones Claude Code 2.1.354 gave its Stop hook for a wakeup, a
// half-hourly cron task and one set for the next morning.

const AT = 1797967260000
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const wakeup = {
  id: 'a9bf32ce',
  schedule: '41 19 * * *',
  recurring: false,
  prompt: 'Check the\n build',
  loop: true,
  next_fire_at: 1797968460000,
}
const halfHourly = {
  id: '57d798b0',
  schedule: '*/30 * * * *',
  recurring: true,
  prompt: 'B',
  next_fire_at: 1797968108820.1414,
}
const tomorrow = {
  id: '8d218457',
  schedule: '7 9 23 12 *',
  recurring: false,
  prompt: 'C',
  next_fire_at: 1798016820000,
}

const words = copy.main.providers.claudeAgentProvider

afterEach(() => vi.useRealTimers())

test('a run that is near is kept for, and one that is far is not until it is near', () => {
  const read = readClaudeSchedules([wakeup, halfHourly, tomorrow, { prompt: 'no id' }, null])
  const { kept, far, changesAt } = keptSchedules(read, AT, AT)
  expect(kept).toEqual([
    { taskId: 'a9bf32ce', kind: 'scheduled', description: 'Check the build', nextRunAt: 1797968460000 },
    { taskId: '57d798b0', kind: 'scheduled', description: 'B', nextRunAt: 1797968108820 },
  ])
  expect(far).toEqual(['8d218457'])
  expect(changesAt).toBe(1797968460000 + SCHEDULE_LIMITS.overdueMs)
  const near = keptSchedules(read, tomorrow.next_fire_at - HOUR, tomorrow.next_fire_at - HOUR)
  expect(near.kept.map((task) => task.taskId)).toContain('8d218457')
})

test('a single run that never reported back is let go, and nothing is kept a day after the last message', () => {
  const read = readClaudeSchedules([wakeup, halfHourly])
  const late = keptSchedules(read, AT, wakeup.next_fire_at + SCHEDULE_LIMITS.overdueMs)
  expect(late.kept.map((task) => task.taskId)).toEqual(['57d798b0'])
  expect(keptSchedules(read, AT, AT + SCHEDULE_LIMITS.keepMs)).toEqual({
    kept: [],
    far: [],
    lapsed: true,
    changesAt: null,
  })
  // A Claude Code that does not say when it runs next is kept for within the day.
  const { next_fire_at: _, ...unsaid } = wakeup
  expect(keptSchedules(readClaudeSchedules([unsaid]), AT, AT + HOUR).kept).toHaveLength(1)
})

type Child = {
  options: { hooks: { Stop: Array<{ hooks: Array<(input: unknown) => Promise<unknown>> }> } }
  stopped: string[]
  ended: boolean
  /** What the child says by itself, between turns. */
  emit: (...messages: Record<string, unknown>[]) => Promise<void>
}

const result = { type: 'result', subtype: 'success', is_error: false, session_id: 'native' }

// A chat whose child answers each message with a Stop hook listing `crons`,
// then a result, as Claude Code does.
async function chat() {
  const children: Child[] = []
  const between: ConversationEvent[] = []
  const crons: { now: unknown[] } = { now: [] }
  const query = (params: {
    prompt: AsyncIterable<unknown>
    options: Child['options'] & { abortController: AbortController }
  }) => {
    const said: Record<string, unknown>[] = []
    let wake = (): void => undefined
    const say = (...messages: Record<string, unknown>[]) => {
      said.push(...messages)
      wake()
    }
    const child: Child = {
      options: params.options,
      stopped: [],
      ended: false,
      emit: async (...messages) => {
        say(...messages)
        await new Promise((resolve) => setImmediate(resolve))
      },
    }
    void (async () => {
      for await (const _ of params.prompt) {
        say({ type: 'system', subtype: 'init', session_id: 'native' })
        await params.options.hooks.Stop[0]!.hooks[0]!({ hook_event_name: 'Stop', session_crons: crons.now })
        say(result)
      }
    })()
    children.push(child)
    params.options.abortController.signal.addEventListener('abort', () => (child.ended = true))
    return {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          if (!said.length) await new Promise<void>((resolve) => (wake = resolve))
          while (said.length) yield said.shift()!
        }
      },
      interrupt: async () => undefined,
      setPermissionMode: async () => undefined,
      // As the real one does, it answers for a schedule and leaves it.
      stopTask: async (id: string) => void child.stopped.push(id),
    }
  }
  const adapter = createClaudeAgentProvider({
    loadQuery: (async () => query) as never,
    resolveExecutable: async () => '/fake/bin/claude',
    buildEnv: () => ({ PATH: '/usr/bin' }),
  })
  const input = {
    sessionId: 's',
    workspaceId: 'w',
    agentId: 'a',
    providerId: CLAUDE_AGENT_PROVIDER_ID,
    modelId: 'sonnet',
    workspaceRoot: '/Users/dev/app',
  }
  await adapter.startSession({ ...input, onSessionEvent: (event) => void between.push(event) })
  let turns = 0
  const send = async (list: unknown[]) => {
    crons.now = list
    const turnId = `t${++turns}`
    const events: ConversationEvent[] = []
    const turn = { ...input, turnId, requestId: `approval_${turnId}`, message: 'go' }
    for await (const event of (await adapter.sendTurn(turn)) as AsyncIterable<ConversationEvent>) events.push(event)
    return events
  }
  return { adapter, children, between, send }
}

const lists = (events: ConversationEvent[]) =>
  events.flatMap((event) => (Array.isArray(event.payload?.backgroundTasks) ? [event.payload.backgroundTasks] : []))
const notices = (events: ConversationEvent[]) =>
  events.flatMap((event) => (event.type === 'session_updated' && event.payload?.notice ? [event.payload.notice] : []))

test('a chat lists what Claude scheduled for as long as it is pending, and says once what it cannot keep', async () => {
  vi.useFakeTimers({ now: AT, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const { adapter, between, send } = await chat()
  const first = await send([wakeup, tomorrow])
  expect(lists(first)).toEqual([[expect.objectContaining({ taskId: 'a9bf32ce', kind: 'scheduled' })]])
  expect(notices(first)).toEqual([words.scheduleTooFarOff])
  expect(notices(await send([wakeup, tomorrow]))).toEqual([])
  // The wakeup ran, and Claude set no other.
  expect(lists(await send([]))).toEqual([[]])

  await send([halfHourly])
  vi.advanceTimersByTime(SCHEDULE_LIMITS.keepMs)
  expect(lists(between)).toEqual([[]])
  expect(notices(between)).toEqual([words.schedulesLapsed])
  // A message starts the day again.
  expect(lists(await send([{ ...halfHourly, next_fire_at: Date.now() + MINUTE }]))).toHaveLength(1)
  await adapter.disposeAll()
})

test('Stop between turns ends the process that a schedule would run in', async () => {
  vi.useFakeTimers({ now: AT, toFake: ['Date'] })
  const { adapter, children, between, send } = await chat()
  await send([wakeup])
  expect(await adapter.stopBackgroundTasks('s')).toBe(true)
  expect(children[0]!.ended).toBe(true)
  expect(lists(between)).toEqual([[]])
  expect(await adapter.stopBackgroundTasks('s')).toBe(false)
  await adapter.disposeAll()
})

test('Stop while a background agent works ends the process once Claude has read the agent’s answer', async () => {
  vi.useFakeTimers({ now: AT, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const { adapter, children, between, send } = await chat()
  const agent = (subtype: string, rest: object) => ({
    type: 'system',
    subtype,
    task_id: 'task_1',
    tool_use_id: 'toolu_agent',
    ...rest,
  })
  const started = agent('task_started', { task_type: 'local_agent', is_backgrounded: true })
  const finished = agent('task_notification', { status: 'completed' })

  // A new message forgets the Stop.
  await send([halfHourly])
  await children[0]!.emit(started)
  expect(await adapter.stopBackgroundTasks('s')).toBe(true)
  expect(children[0]!.ended).toBe(false)
  await send([halfHourly])
  await children[0]!.emit(finished)
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(children[0]!.ended).toBe(false)

  // The exchange that follows the agent's end goes first, however long it takes.
  await children[0]!.emit(started)
  expect(await adapter.stopBackgroundTasks('s')).toBe(true)
  await children[0]!.emit(finished, { type: 'system', subtype: 'init', session_id: 'native' })
  await vi.advanceTimersByTimeAsync(MINUTE)
  await children[0]!.emit({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'text', text: 'The agent is done.' }] },
  })
  expect(children[0]!.ended).toBe(false)
  await children[0]!.emit(result)
  expect(children[0]!.ended).toBe(true)
  expect(lists(between).at(-1)).toEqual([])

  // An end that nothing follows, as an agent's own Stop can be.
  await send([halfHourly])
  await children[1]!.emit(started)
  await adapter.stopBackgroundTasks('s')
  await children[1]!.emit(agent('task_notification', { status: 'stopped' }))
  await vi.advanceTimersByTimeAsync(MINUTE)
  expect(children[1]!.ended).toBe(true)
  await adapter.disposeAll()
})
