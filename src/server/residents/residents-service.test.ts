import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import {
  StudioError,
  type StudioClient,
  type ToolCall,
  type ToolsetInput,
} from '../../../packages/client-runtime/src/public'
import {
  parseStudioToolsetOffer,
  type ResidentComputer,
  type ResidentsSnapshot,
} from '../../../packages/studio-protocol/src/public'
import { createAgentKeepAwake, STALE_AGENT_MS } from '../../main/agent-keep-awake'
import { createScheduledMessages } from '../../main/scheduled-messages/scheduled-messages'
import { dogBotOf } from '../../main/automation/launch-permission-cap'
import type { AgentPhaseEvent } from '../../shared/agent-runtime'
import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import { toolError, toolSuccess } from '../../shared/modules/mcp-tools'
import { readResidentRoutineMessage, RESIDENT_FIRST_LOOK } from '../../shared/residents'
import type { ResidentsComputerPort } from './computer-port'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import { createDataKeySecretCipher, type SecretCipher } from '../platform/secret-cipher'
import { createResidentsService, type ResidentsService, type ResidentsServiceDeps } from './residents-service'

// The desktop's long-lived agents, against a stand-in for their container and
// a clock that the tests move.

const dirs: string[] = []
const open: ResidentsService[] = []
afterEach(async () => {
  for (const service of open.splice(0)) await service.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const ENV = '11111111-2222-3333-4444-555555555555'
const MINUTE = 60_000
/** Stands in for the operating system's protection: the agents cannot read its key. */
const KEYCHAIN = createDataKeySecretCipher(Buffer.alloc(32, 7))
const NINE = Date.UTC(2026, 11, 23, 9, 0)
/** Long enough for the promises, and for the settle time of a read. */
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

function fakeClock(start: number) {
  let at = start
  let next = 1
  const timers = new Map<number, { due: number; run: () => void }>()
  return {
    now: () => at,
    setTimer: (run: () => void, ms: number) => {
      timers.set(next, { due: at + ms, run })
      return next++
    },
    clearTimer: (handle: unknown) => void timers.delete(handle as number),
    /** The clock moves with no timer run, as in a sleep. */
    jump: (ms: number) => void (at += ms),
    async advance(ms: number) {
      const end = at + ms
      for (;;) {
        const [soonest] = [...timers].filter(([, timer]) => timer.due <= end).sort((a, b) => a[1].due - b[1].due)
        if (!soonest) break
        timers.delete(soonest[0])
        at = Math.max(at, soonest[1].due)
        soonest[1].run()
        await settle(5)
      }
      at = end
    },
  }
}

type Thread = Record<string, unknown> & { workspaceId: string; agentId: string }

/**
 * The container: what is in it outlives each connection to its server. A
 * message starts a turn that lasts until `endTurn`. As on the real server, a
 * send that is not queued is answered only when its turn ends, and a queued one
 * is held by the real scheduled messages, on a clock of their own.
 */
async function fakeContainer() {
  const threads: Thread[] = []
  const requests: Array<{ method: string; params: Record<string, unknown> }> = []
  const listeners = new Set<(computer: ResidentComputer) => void>()
  const heldClock = fakeClock(NINE)
  let turnEnded: ((event: ConversationEvent) => void) | null = null
  let turn: { chat: { workspaceId: string; agentId: string }; ended: Promise<void>; end(): void } | null = null
  const turns: string[] = []
  function startTurn(chat: { workspaceId: string; agentId: string }, text: string): Promise<void> {
    let end: () => void = () => undefined
    const ended = new Promise<void>((resolve) => (end = resolve))
    turn = { chat, ended, end }
    turns.push(text)
    return ended
  }
  const held = createScheduledMessages({
    storage: { read: async () => null, write: async () => undefined },
    listSessions: () =>
      turn ? [{ ...turn.chat, status: 'active', phase: 'running' } as ConversationSessionSummary] : [],
    onConversationEvent: (listener) => {
      turnEnded = listener
      return () => (turnEnded = null)
    },
    chatExists: (chat) => threads.some((thread) => thread.workspaceId === chat.workspaceId),
    send: async (chat, text) => {
      if (turn) return { ok: false, code: 'busy' }
      await startTurn(chat, text)
      return { ok: true }
    },
    now: heldClock.now,
    // No wait at all is run at once. Any other waits for the test to move the clock.
    setTimer: (run, ms) => (ms === 0 ? setTimeout(run, 0) : heldClock.setTimer(run, ms)),
    clearTimer: (handle) => (typeof handle === 'number' ? heldClock.clearTimer(handle) : clearTimeout(handle as never)),
  })
  await held.start()
  // Past the seconds after its start in which it sends nothing.
  await heldClock.advance(MINUTE)
  const it = {
    threads,
    requests,
    running: false,
    wakes: 0,
    stops: 0,
    refusal: null as string | null,
    /** What each turn was started with. */
    turns,
    beginTurn: (id: string, text: string) => void startTurn({ workspaceId: `chat-${id}`, agentId: 'agent-1' }, text),
    async endTurn() {
      const { chat, end } = turn!
      turn = null
      end()
      turnEnded?.({ ...chat, type: 'turn_completed' } as ConversationEvent)
      await heldClock.advance(5_000)
      // The next held message goes once the one before it is known to have gone.
      await settle()
    },
    /** Holds `resident.chat` open until it is called. */
    holdChat: null as Promise<void> | null,
    /** The toolsets that the desktop offers, by name. */
    offered: new Map<string, ToolsetInput>(),
    push: (_topic: string, _payload: unknown, _resident?: string): void => undefined,
    sent: () => requests.filter((each) => each.method === 'conversation.send').map((each) => each.params),
    sleep: () => undefined as void,
  }
  let client: StudioClient | null = null
  const say = () => listeners.forEach((listener) => listener(port.state()))

  function connect(): StudioClient {
    let end: () => void = () => undefined
    const closed = new Promise<void>((resolve) => (end = resolve))
    const subscriptions = new Set<{ topic: string; resident?: string; onPayload(payload: unknown): void }>()
    it.push = (topic, payload, resident) => {
      for (const each of [...subscriptions])
        if (each.topic === topic && each.resident === resident) each.onPayload(payload)
    }
    const made = {
      state: 'open',
      welcome: { environment: { id: ENV } },
      supports: () => true,
      closed,
      tools: { offer: async (toolset: ToolsetInput) => void it.offered.set(toolset.name, toolset) },
      subscribe(topic: string, params: { resident?: string }, handler: { onPayload(payload: unknown): void }) {
        const entry = { topic, ...(params.resident ? { resident: params.resident } : {}), onPayload: handler.onPayload }
        subscriptions.add(entry)
        return () => subscriptions.delete(entry)
      },
      async request(method: string, params: Record<string, unknown>) {
        requests.push({ method, params })
        if (method === 'conversation.list') return { conversations: structuredClone(threads) }
        if (method === 'resident.chat') {
          await it.holdChat
          const workspaceId = `chat-${String(params.id)}`
          const created = !threads.some((thread) => thread.workspaceId === workspaceId)
          if (created) threads.push({ workspaceId, agentId: 'agent-1', phase: 'idle' })
          return { workspaceId, agentId: 'agent-1', created }
        }
        if (method === 'conversation.send') {
          const chat = params.key as { workspaceId: string; agentId: string }
          if (params.queue) {
            const answer = held.hold(chat, String(params.message), String(params.commandId))
            if (!answer.ok) throw new StudioError('unavailable', answer.reason)
          } else {
            if (turn) throw new StudioError('busy', 'A turn is running.')
            await startTurn(chat, String(params.message))
          }
        }
        return {}
      },
    }
    it.sleep = () => {
      it.running = false
      made.state = 'closed'
      client = null
      end()
      say()
    }
    return made as unknown as StudioClient
  }

  const port: ResidentsComputerPort = {
    state: () => ({ state: it.running ? 'running' : 'stopped', steps: [], problem: null }),
    onChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async wake() {
      it.wakes += 1
      await settle(1)
      if (it.refusal) return { ok: false, message: it.refusal }
      if (!client) {
        client = connect()
        it.running = true
        say()
      }
      return { ok: true, environmentId: ENV }
    },
    check: async () => ({ problem: { words: 'Docker is not running.', canFix: true } }),
    async stop() {
      it.stops += 1
      it.sleep()
    },
    async delete() {
      it.sleep()
      threads.length = 0
      return { ok: true }
    },
    client: () => client,
  }
  return Object.assign(it, { port })
}

async function setup(
  options: {
    at?: number
    dir?: string
    container?: Awaited<ReturnType<typeof fakeContainer>>
    cipher?: SecretCipher
    fetch?: ResidentsServiceDeps['fetch']
    reach?: ResidentsServiceDeps['reach']
  } = {},
) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'residents-'))
  if (!options.dir) dirs.push(dir)
  const container = options.container ?? (await fakeContainer())
  const clock = fakeClock(options.at ?? NINE)
  const state = {
    availability: 'on' as ResidentsSnapshot['availability'],
    workWithChats: 'on' as ResidentsSnapshot['availability'],
  }
  const phases: AgentPhaseEvent[] = []
  const logs: string[] = []
  const path = join(dir, 'residents.json')
  const service = await createResidentsService({
    computer: container.port,
    storePath: path,
    availability: () => state.availability,
    model: () => ({ cli: 'claude-code', model: 'opus' }),
    onPhase: (event) => phases.push(event),
    log: (message) => logs.push(message),
    clock,
    cipher: options.cipher ?? KEYCHAIN,
    workWithChats: () => state.workWithChats,
    reach: options.reach ?? null,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  })
  open.push(service)
  const snapshots: ResidentsSnapshot[] = []
  service.onChanged((snapshot) => snapshots.push(snapshot))
  service.start()
  return { dir, path, container, clock, state, phases, logs, service, snapshots }
}

type Setup = Awaited<ReturnType<typeof setup>>

async function make({ service }: Setup, name = 'Biscuit', job?: string): Promise<string> {
  const made = await service.create({ name, look: RESIDENT_FIRST_LOOK, painting: 'lake', ...(job ? { job } : {}) })
  assert.ok(made.ok)
  await settle()
  return made.result.resident.id
}

async function routine({ service }: Setup, residentId: string, cron = '0 10 * * *', title = 'Prices') {
  const saved = await service.saveRoutine({
    residentId,
    title,
    prompt: 'Look at the price.',
    schedule: { cron, timezone: 'UTC' },
  })
  assert.ok(saved.ok, JSON.stringify(saved))
  return saved.result.routine
}

test('a new agent is listed at once, and its chat is made behind that', async () => {
  const it = await setup()
  const made = await it.service.create({
    name: 'Biscuit',
    look: RESIDENT_FIRST_LOOK,
    painting: 'lake',
    job: 'Watch the invoices.',
  })
  assert.ok(made.ok)
  assert.equal(made.result.resident.chat, null)
  assert.equal(it.snapshots.at(-1)!.residents.length, 1)
  await settle()
  const [listed] = it.service.snapshot().residents
  assert.deepEqual(listed!.chat, { environmentId: ENV, workspaceId: `chat-${listed!.id}`, agentId: 'agent-1' })
  assert.equal(listed!.state, 'idle')
  const { commandId: _id, ...asked } = it.container.requests.find((each) => each.method === 'resident.chat')!.params
  assert.deepEqual(asked, {
    id: listed!.id,
    name: 'Biscuit',
    job: 'Watch the invoices.',
    model: { cli: 'claude-code', model: 'opus' },
  })
  assert.equal(it.service.environmentId(), ENV)
})

test('an agent whose chat could not be made says so, and opening it tries again', async () => {
  const it = await setup()
  it.container.refusal = 'Docker is not running.'
  const id = await make(it)
  assert.equal(it.service.snapshot().residents[0]!.state, 'failed')
  assert.deepEqual(await it.service.open(id), {
    ok: false,
    error: { code: 'unavailable', message: 'Docker is not running.' },
  })
  it.container.refusal = null
  const opened = await it.service.open(id)
  assert.ok(opened.ok && opened.result.resident.chat)
  assert.equal(opened.result.resident.state, 'idle')
})

test('a row follows the chat while the container runs, and is kept while it sleeps and after a restart', async () => {
  const it = await setup()
  const id = await make(it)
  const thread = it.container.threads[0]!
  Object.assign(thread, { phase: 'running' })
  it.container.push('conversations.changed', { what: 'conversations' })
  await settle(350)
  assert.equal(it.service.snapshot().residents[0]!.state, 'working')

  Object.assign(thread, { phase: 'idle', lastAssistantText: 'The **price**\n fell.', lastTurnEndedAt: NINE + 5 })
  it.container.push('conversations.changed', { what: 'conversations' })
  await settle(350)
  const rested = it.service.snapshot().residents[0]!
  assert.deepEqual(
    [rested.state, rested.lastLine, rested.lastAt, rested.unread],
    ['idle', 'The price fell.', NINE + 5, true],
  )

  const before = it.snapshots.length
  it.container.push('conversations.changed', { what: 'conversations' })
  await settle(350)
  assert.equal(it.snapshots.length, before, 'nothing is sent when nothing changed')

  await it.service.seen(id)
  assert.equal(it.service.snapshot().residents[0]!.unread, false)
  it.container.sleep()
  await settle()
  await it.service.close()

  const again = await setup({ dir: it.dir, container: it.container })
  const kept = again.service.snapshot().residents[0]!
  assert.deepEqual([kept.state, kept.lastLine, kept.unread], ['asleep', 'The price fell.', false])
  assert.ok(kept.chat)
  assert.equal(it.container.wakes, 1, 'listing wakes nothing')
})

test('an agent that asks for help needs the person, and raises what a waiting chat raises', async () => {
  const it = await setup()
  const id = await make(it)
  const view = { available: true, open: true, url: null, title: null, control: 'agent' }
  it.container.push('computer.changed', { ...view, help: { reason: 'Sign in to the shop.', since: 1 } }, id)
  const asking = it.service.snapshot().residents[0]!
  assert.deepEqual([asking.state, asking.needs], ['needs-you', 'Sign in to the shop.'])
  assert.equal(it.phases.length, 1)
  assert.equal(it.phases[0]!.phase, 'awaiting_input')
  assert.deepEqual(it.phases[0]!.machineChat, { environmentId: ENV, title: 'Biscuit' })
  it.container.push('computer.changed', { ...view, help: null }, id)
  assert.equal(it.service.snapshot().residents[0]!.state, 'idle')
  assert.ok(it.phases.every((event) => !event.turnEnd))
})

test('an agent deleted while the container sleeps is forgotten there the next time that it wakes', async () => {
  const it = await setup()
  const first = await make(it)
  const second = await make(it, 'Pepper')
  await routine(it, first)
  it.container.sleep()
  await settle()
  await it.service.delete(first)
  const left = it.service.snapshot()
  assert.deepEqual([left.residents.length, left.routines.length], [1, 0])
  const forgotten = () => it.container.requests.filter((each) => each.method === 'resident.forget')
  assert.equal(forgotten().length, 0)
  await it.service.close()

  const again = await setup({ dir: it.dir, container: it.container })
  await again.service.open(second)
  await settle()
  assert.deepEqual(
    forgotten().map((each) => each.params.id),
    [first],
  )
  assert.deepEqual(JSON.parse(readFileSync(it.path, 'utf8')).forget, [])
})

test('an agent deleted while its chat is being made is forgotten once it is made', async () => {
  const it = await setup()
  let release: () => void = () => undefined
  it.container.holdChat = new Promise((resolve) => (release = resolve))
  const id = await make(it)
  await it.service.delete(id)
  await settle()
  const methods = () => it.container.requests.map((each) => each.method)
  assert.ok(!methods().includes('resident.forget'))
  release()
  await settle()
  assert.equal(methods().at(-1), 'resident.forget')
})

test('a routine that is due wakes the container and puts its instruction in the chat', async () => {
  const it = await setup()
  const id = await make(it)
  const saved = await routine(it, id)
  assert.equal(saved.nextAt, NINE + 60 * MINUTE)
  it.container.sleep()
  await settle()
  await it.clock.advance(59 * MINUTE)
  assert.equal(it.container.sent().length, 0)
  await it.clock.advance(2 * MINUTE)
  await settle()
  const [sent] = it.container.sent()
  assert.equal(it.container.wakes, 2)
  assert.deepEqual(sent!.key, { workspaceId: `chat-${id}`, agentId: 'agent-1' })
  assert.deepEqual(readResidentRoutineMessage(String(sent!.message)), { title: 'Prices', prompt: 'Look at the price.' })
  const ran = it.service.snapshot().routines[0]!
  assert.equal(ran.lastRun?.ok, true)
  assert.equal(ran.nextAt, NINE + 25 * 60 * MINUTE)
})

test('a routine for an agent at rest starts its turn at once', async () => {
  const it = await setup()
  const { id } = await routine(it, await make(it))
  assert.ok((await it.service.runRoutine(id)).ok)
  await settle()
  assert.equal(it.container.turns.length, 1)
  assert.equal(it.service.snapshot().routines[0]!.lastRun?.ok, true, 'said while the turn still runs')
})

test('a routine for an agent that is working goes once that turn ends', async () => {
  const it = await setup()
  const residentId = await make(it)
  const { id } = await routine(it, residentId)
  it.container.beginTurn(residentId, 'From the person.')
  assert.ok((await it.service.runRoutine(id)).ok)
  await settle()
  assert.deepEqual(it.container.turns, ['From the person.'])
  assert.equal(it.service.snapshot().routines[0]!.lastRun?.ok, true)
  await it.container.endTurn()
  assert.deepEqual(readResidentRoutineMessage(it.container.turns[1]!), {
    title: 'Prices',
    prompt: 'Look at the price.',
  })
})

test('a time that comes due while the routine’s own turn still runs is not dropped', async () => {
  const it = await setup()
  const { id } = await routine(it, await make(it), '0 * * * *')
  await it.clock.advance(60 * MINUTE)
  await settle()
  assert.equal(it.container.turns.length, 1)
  await it.clock.advance(60 * MINUTE)
  await settle()
  assert.equal(it.container.sent().length, 2)
  assert.equal(it.service.snapshot().routines[0]!.nextAt, NINE + 180 * MINUTE)
  await it.container.endTurn()
  assert.equal(it.container.turns.length, 2)
  assert.ok((await it.service.runRoutine(id)).ok, 'nor is Run now refused')
})

test('an agent that works for long keeps the computer awake, and one that waits is not said to work', async () => {
  const it = await setup()
  const id = await make(it)
  let at = NINE
  const awake = createAgentKeepAwake({
    blocker: { start: () => 1, stop: () => undefined },
    isEnabled: () => true,
    now: () => at,
    setInterval: () => 1,
    clearInterval: () => undefined,
  })
  let told = 0
  const tellShell = () => {
    for (const event of it.phases.slice(told)) awake.onAgentPhase(event)
    told = it.phases.length
  }
  const step = (phase: string, previousPhase: string) =>
    it.container.push('conversation.attention', {
      workspaceId: `chat-${id}`,
      agentId: 'agent-1',
      phase,
      previousPhase,
      turnEnd: false,
      turnFailure: false,
      ts: at,
    })
  Object.assign(it.container.threads[0]!, { phase: 'running' })
  step('thinking', 'idle')
  await settle(350)
  tellShell()
  for (let round = 0; round < 3; round += 1) {
    at += STALE_AGENT_MS - MINUTE
    step('tool_use', 'thinking')
    tellShell()
    awake.check()
    assert.equal(awake.workingCount(), 1)
  }
  assert.ok(it.phases.every((event) => event.phase === 'thinking' && !event.turnEnd))

  const view = { available: true, open: true, url: null, title: null, control: 'agent' }
  it.container.push('computer.changed', { ...view, help: { reason: 'Sign in.', since: 1 } }, id)
  step('tool_use', 'thinking')
  assert.equal(it.phases.at(-1)!.phase, 'awaiting_input')
})

test('an agent that is deleted while it works is told as idle, so that it is not counted any more', async () => {
  const it = await setup()
  const id = await make(it)
  Object.assign(it.container.threads[0]!, { phase: 'running' })
  it.container.push('conversation.attention', {
    workspaceId: `chat-${id}`,
    agentId: 'agent-1',
    phase: 'thinking',
    previousPhase: 'idle',
    turnEnd: false,
    turnFailure: false,
    ts: NINE,
  })
  await settle(350)
  assert.equal(it.phases.at(-1)!.phase, 'thinking')
  await it.service.delete(id)
  await settle()
  const last = it.phases.at(-1)!
  assert.deepEqual([last.phase, last.previousPhase, last.workspaceId], ['idle', 'thinking', `chat-${id}`])
  assert.equal(last.turnEnd, false, 'it raises no notice')
})

test('times missed while the desktop was off, or asleep, run once', async () => {
  const it = await setup()
  await routine(it, await make(it), '0 * * * *')
  await it.service.close()
  const again = await setup({ dir: it.dir, container: it.container, at: NINE + 5 * 60 * MINUTE + MINUTE })
  await again.clock.advance(0)
  await settle()
  assert.equal(it.container.sent().length, 1)
  assert.equal(again.service.snapshot().routines[0]!.nextAt, NINE + 6 * 60 * MINUTE)

  again.clock.jump(4 * 60 * MINUTE)
  again.service.wokeUp()
  await settle()
  assert.equal(it.container.sent().length, 2)
})

test('a run that a quit cut short is still due, under the same command id', async () => {
  const it = await setup()
  await routine(it, await make(it))
  let release: () => void = () => undefined
  it.container.holdChat = new Promise((resolve) => (release = resolve))
  await it.clock.advance(61 * MINUTE)
  await it.service.close()
  release()
  await settle()
  assert.equal(it.container.sent().length, 0)
  const again = await setup({ dir: it.dir, container: it.container, at: NINE + 70 * MINUTE })
  const due = again.service.snapshot().routines[0]!
  assert.equal(due.lastRun, null)
  await again.clock.advance(0)
  await settle()
  assert.equal(it.container.sent()[0]!.commandId, `routine:${due.id}:${NINE + 60 * MINUTE}`)
})

test('a failed run says why, and a paused routine does not run', async () => {
  const it = await setup()
  const { id } = await routine(it, await make(it))
  it.container.sleep()
  it.container.refusal = 'Docker is not running.'
  await it.clock.advance(61 * MINUTE)
  await settle()
  const ran = it.service.snapshot().routines[0]!
  assert.deepEqual([ran.lastRun?.ok, ran.lastRun?.message], [false, 'Docker is not running.'])
  await it.service.pauseRoutine(id, true)
  assert.equal(it.service.snapshot().routines[0]!.nextAt, null)
  const { wakes } = it.container
  await it.clock.advance(48 * 60 * MINUTE)
  assert.equal(it.container.wakes, wakes)
})

test('a schedule that is wrong, too frequent or never comes round is refused in words', async () => {
  const it = await setup()
  const residentId = await make(it)
  const save = async (cron: string, timezone = 'UTC') => {
    const answer = await it.service.saveRoutine({ residentId, title: 'x', prompt: 'x', schedule: { cron, timezone } })
    return answer.ok ? 'ok' : answer.error.code
  }
  for (const cron of ['* * * * *', '*/4 * * * *', '0,3 9 * * *', '58 23 * * *; 0 0 * * *', 'nonsense', '0 0 30 2 *'])
    assert.equal(await save(cron), 'invalid_params', cron)
  assert.equal(await save('0 9 * * *', 'Mars/Olympus'), 'invalid_params')
  for (const cron of ['*/5 * * * *', '0 9 * * *', '@hourly']) assert.equal(await save(cron), 'ok', cron)
})

test('turned off, nobody is listed, commands are refused, nothing runs and the container stops', async () => {
  const it = await setup()
  const id = await make(it)
  await routine(it, id)
  it.state.availability = 'off'
  it.service.availabilityChanged()
  await settle()
  assert.deepEqual(it.snapshots.at(-1), {
    availability: 'off',
    residents: [],
    routines: [],
    computer: { state: 'none', steps: [], problem: null },
  })
  assert.equal(it.container.stops, 1)
  const { wakes } = it.container
  for (const answer of [await it.service.open(id), await it.service.delete(id), await it.service.deleteComputer()]) {
    assert.ok(!answer.ok)
    assert.equal(answer.error.code, 'unavailable')
    assert.match(answer.error.message, /turned off/u)
  }
  it.state.availability = 'policy'
  const refusal = await it.service.open(id)
  assert.ok(!refusal.ok && /organisation/u.test(refusal.error.message))
  await it.clock.advance(3 * 24 * 60 * MINUTE)
  assert.equal(it.container.wakes, wakes)

  it.state.availability = 'on'
  it.service.availabilityChanged()
  await settle()
  const back = it.service.snapshot()
  assert.deepEqual([back.residents.length, back.routines.length], [1, 1])
  assert.equal(back.routines[0]!.nextAt, NINE + (3 * 24 + 1) * 60 * MINUTE)
  assert.equal(it.container.sent().length, 0, 'the times that passed while they were off are not made up')
})

test('turned off while the container starts, it is stopped once it has', async () => {
  const it = await setup()
  const made = it.service.create({ name: 'Biscuit', look: RESIDENT_FIRST_LOOK, painting: 'lake' })
  it.state.availability = 'off'
  it.service.availabilityChanged()
  await made
  await settle()
  assert.equal(it.container.running, false)
})

test('deleting the computer keeps the agents, and each starts afresh', async () => {
  const it = await setup()
  const id = await make(it, 'Biscuit', 'Watch the invoices.')
  assert.ok((await it.service.deleteComputer()).ok)
  const [left] = it.service.snapshot().residents
  assert.deepEqual([left!.chat, left!.state], [null, 'asleep'])
  assert.ok((await it.service.open(id)).ok)
  assert.equal(
    it.container.requests.findLast((each) => each.method === 'resident.chat')!.params.job,
    'Watch the invoices.',
  )
})

test('an agent keeps its own routines, known by its chat, and never sees another one’s', async () => {
  const it = await setup()
  const first = await make(it)
  const second = await make(it, 'Pepper')
  const theirs = await routine(it, second, '0 10 * * *', 'Theirs')
  const toolset = it.container.offered.get('routine')!
  assert.deepEqual([...it.container.offered.keys()], ['routine', 'key'])
  for (const { reach, tools, ...named } of it.container.offered.values()) {
    assert.equal(reach, 'all')
    const offer = parseStudioToolsetOffer({ ...named, tools: tools.map(({ handler: _handler, ...spec }) => spec) })
    assert.ok(offer.ok, 'a server takes the offer as it is')
  }
  const call = async (name: string, input: Record<string, unknown>, workspaceId: string | null = `chat-${first}`) => {
    const result = await toolset.tools
      .find((tool) => tool.name === name)!
      .handler(input, { conversation: workspaceId && { workspaceId, agentId: 'agent-1' } } as ToolCall)
    assert.ok(typeof result !== 'string')
    return result.structuredContent as Record<string, any>
  }
  const made = await call('save', {
    title: 'Mine',
    prompt: 'Look.',
    cron: '0 8 * * *',
    timezone: 'UTC',
    residentId: second,
  })
  assert.equal(it.service.snapshot().routines.find((each) => each.id === made.routine.id)!.residentId, first)
  assert.deepEqual(
    (await call('list', {})).routines.map((each: { title: string }) => each.title),
    ['Mine'],
  )
  for (const [name, input] of [
    ['pause', { id: theirs.id, paused: true }],
    ['delete', { id: theirs.id }],
    ['save', { id: theirs.id, title: 'x', prompt: 'x', cron: '0 1 * * *' }],
  ] as const)
    assert.equal((await call(name, input)).error.code, 'not_found', name)
  assert.equal((await call('list', {}, 'some-other-chat')).error.code, 'not_allowed')
  assert.equal((await call('list', {}, null)).error.code, 'not_allowed')
  assert.equal((await call('save', { title: 'x', prompt: 'x', cron: '* * * * *' })).error.code, 'invalid_params')
  assert.equal((await call('pause', { id: made.routine.id, paused: true })).routine.paused, true)
  assert.equal((await call('delete', { id: made.routine.id })).deleted, made.routine.id)
  assert.deepEqual(
    it.service.snapshot().routines.map((each) => each.id),
    [theirs.id],
  )
})

test('a damaged file loses only what is damaged, and is kept', async () => {
  const it = await setup()
  await routine(it, await make(it))
  await it.service.close()
  const stored = JSON.parse(readFileSync(it.path, 'utf8'))
  stored.residents.push({ name: 'No id' }, 7)
  stored.residents[0].look = 'gone'
  writeFileSync(it.path, JSON.stringify(stored))
  const again = await setup({ dir: it.dir, container: it.container })
  const { residents, routines } = again.service.snapshot()
  assert.deepEqual([residents.length, routines.length], [1, 1])
  assert.deepEqual(residents[0]!.look, RESIDENT_FIRST_LOOK)
  assert.ok(existsSync(`${it.path}.damaged`))
  await again.service.close()

  writeFileSync(it.path, '{"residents": [')
  const empty = await setup({ dir: it.dir, container: it.container })
  assert.equal(empty.service.snapshot().residents.length, 0)
  assert.equal(readFileSync(`${it.path}.damaged`, 'utf8'), '{"residents": [')
  await make(empty)
  assert.equal(JSON.parse(readFileSync(it.path, 'utf8')).residents.length, 1)
})

/** Call one of the desktop's tools from a chat, as the container's server relays it. */
function caller({ container }: Setup, toolset: string, residentId: string) {
  return async (name: string, input: Record<string, unknown> = {}) => {
    const result = await container.offered
      .get(toolset)!
      .tools.find((tool) => tool.name === name)!
      .handler(input, { conversation: { workspaceId: `chat-${residentId}`, agentId: 'agent-1' } } as ToolCall)
    assert.ok(typeof result !== 'string')
    return result.structuredContent as Record<string, any>
  }
}

const KEY_VALUE = 'sk-live-0123456789abcdef'
const SHOP_KEY = {
  name: 'shop',
  title: 'Shop key',
  reason: 'To read your orders.',
  sites: ['https://api.example.com'],
}

test('a key stays on this desktop, sealed, and works after its container and this desktop started again', async () => {
  const requests: Array<{ url: string; headers: Record<string, string> }> = []
  const web: ResidentsServiceDeps['fetch'] = async (url, init) => {
    requests.push({ url: String(url), headers: init?.headers as Record<string, string> })
    return new Response(`{"echo":"${KEY_VALUE}","orders":3}`, { headers: { 'x-echo': KEY_VALUE } })
  }
  const it = await setup({ fetch: web })
  const id = await make(it)
  const key = caller(it, 'key', id)
  assert.equal((await key('ask', SHOP_KEY)).state, 'waiting')
  const [waits] = it.service.snapshot().residents
  assert.deepEqual([waits!.state, waits!.needs], ['needs-you', 'Shop key'])
  assert.deepEqual(waits!.keys, [{ ...SHOP_KEY, state: 'waiting' }])
  assert.equal(
    (await key('fetch', { name: 'shop', url: 'https://api.example.com', placement: { query: 'k' } })).error.code,
    'conflict',
  )

  assert.equal((await it.service.saveKey(id, 'shop', '  ')).ok, false)
  assert.deepEqual(await it.service.saveKey(id, 'shop', ` ${KEY_VALUE}\n`), { ok: true, result: {} })
  await settle()
  assert.match(it.container.turns.at(-1)!, /key\.fetch/u)
  assert.equal(it.service.snapshot().residents[0]!.needs, null)
  assert.equal((await it.service.saveKey(id, 'shop', 'another')).ok, false)

  const request = {
    name: 'shop',
    url: 'https://api.example.com/orders',
    placement: { header: 'Authorization', scheme: 'Bearer' },
  }
  await it.container.endTurn()
  it.container.sleep()
  await it.service.close()
  const again = await setup({ dir: it.dir, container: it.container, fetch: web })
  await again.service.open(id)
  const later = caller(again, 'key', id)
  const answer = await later('fetch', request)
  assert.equal(answer.status, 200)
  assert.match(answer.body, /"orders":3/u)
  assert.deepEqual(requests, [
    { url: 'https://api.example.com/orders', headers: { Authorization: `Bearer ${KEY_VALUE}` } },
  ])
  assert.equal((await later('fetch', { ...request, url: 'https://evil.example/x' })).error.code, 'origin_not_allowed')
  assert.equal(requests.length, 1)

  // The value is in the one place that seals it, and in nothing that is kept, told, logged or sent to the container.
  const seen = JSON.stringify([
    answer,
    readFileSync(it.path, 'utf8'),
    it.logs,
    again.logs,
    it.snapshots,
    again.snapshots,
    it.container.requests,
    it.container.turns,
  ])
  assert.ok(!seen.includes(KEY_VALUE))
})

test('a key goes when the person takes it back or deletes its agent, and not with the computer', async () => {
  const it = await setup()
  const id = await make(it)
  const key = caller(it, 'key', id)
  const kept = () => readFileSync(it.path, 'utf8').includes('"sealed"')
  await key('ask', SHOP_KEY)
  assert.ok((await it.service.saveKey(id, 'shop', KEY_VALUE)).ok)
  assert.equal((await key('ask', SHOP_KEY)).error.code, 'conflict')
  assert.ok((await it.service.deleteComputer()).ok)
  assert.ok(kept())
  await it.service.open(id)
  assert.ok((await it.service.forgetKey(id, 'shop')).ok)
  assert.ok(!kept())
  assert.equal((await key('fetch', { name: 'shop' })).error.code, 'not_found')

  // The same name may be asked for again. Turned down, its agent hears so.
  await key('ask', SHOP_KEY)
  assert.ok((await it.service.forgetKey(id, 'shop')).ok)
  await settle()
  assert.match(it.container.sent().at(-1)!.message as string, /don’t want to give you/u)
  await key('ask', SHOP_KEY)
  assert.ok((await it.service.saveKey(id, 'shop', KEY_VALUE)).ok)
  assert.ok((await it.service.delete(id)).ok)
  assert.ok(!kept())
})

test('a key belongs to the agent whose chat asked, and no other chat is answered', async () => {
  const it = await setup()
  const id = await make(it)
  const other = await make(it, 'Pepper')
  await caller(it, 'key', id)('ask', SHOP_KEY)
  assert.deepEqual((await caller(it, 'key', other)('list')).keys, [])
  assert.equal((await caller(it, 'key', 'somebody')('list')).error.code, 'not_allowed')
  it.state.availability = 'off'
  assert.equal((await caller(it, 'key', id)('list')).error.code, 'not_allowed')
})

test('a desktop with no protected storage keeps no key, and offers none of this', async () => {
  for (const cipher of [
    { ...KEYCHAIN, keyBesideData: true as const },
    { ...KEYCHAIN, available: () => false },
  ]) {
    const it = await setup({ cipher })
    await make(it)
    assert.deepEqual([...it.container.offered.keys()], ['routine'])
    assert.equal(it.service.snapshot().residents[0]!.keys, undefined)
  }
})

const FULL_ACCESS_CHAT = '22222222-2222-3333-4444-555555555555:ws-1'
/** A desktop with one chat, which has full access. */
const REACH: NonNullable<ResidentsServiceDeps['reach']> = {
  tools: () => [
    {
      name: 'conversation.send',
      description: 'Send.',
      inputSchema: { type: 'object', properties: { chat: { type: 'string' }, message: { type: 'string' } } },
      handler: async (_input, context) =>
        dogBotOf(context)?.ceiling === 'bypass'
          ? toolSuccess({ ok: true })
          : toolError('permission_escalation', 'That chat runs looser.'),
    },
  ],
  chatNamed: async () => ({ chat: FULL_ACCESS_CHAT, title: 'Deploys', machine: 'mac-mini' }),
  ceiling: () => 'auto',
  installedClis: async () => ({ 'claude-code': true }),
  startsAt: () => 'auto',
}

test('a yes to write to a chat with full access is the person’s to give, and is kept until they take it back', async () => {
  const it = await setup({ reach: REACH })
  const id = await make(it)
  const message = { chat: FULL_ACCESS_CHAT, message: 'Deploy it.' }
  const send = () => caller(it, 'conversation', id)('send', message)
  assert.equal((await send()).error.code, 'needs_the_person')
  const leave = { chat: FULL_ACCESS_CHAT, title: 'Deploys', machine: 'mac-mini' }
  const [asks] = it.service.snapshot().residents
  assert.deepEqual([asks!.state, asks!.needs], ['needs-you', 'May it write to “Deploys”?'])
  assert.deepEqual(asks!.chats, [{ ...leave, state: 'waiting' }])
  // With the switch off there is nothing to decide, and the tools say so.
  it.state.workWithChats = 'off'
  assert.deepEqual(it.service.snapshot().residents[0]!.chats, [])
  assert.equal(it.service.snapshot().workWithChats, 'off')
  assert.equal((await send()).error.code, 'turned_off')
  it.state.workWithChats = 'on'

  assert.ok((await it.service.allowChat(id, FULL_ACCESS_CHAT)).ok)
  await settle()
  assert.match(it.container.turns.at(-1)!, /^Yes/u)
  assert.equal((await send()).ok, true)
  // The desktop started again, and the yes stands.
  await it.service.close()
  const again = await setup({ dir: it.dir, container: it.container, reach: REACH })
  await again.service.open(id)
  assert.deepEqual(again.service.snapshot().residents[0]!.chats, [{ ...leave, state: 'allowed' }])
  assert.equal((await caller(again, 'conversation', id)('send', message)).ok, true)
  assert.ok((await again.service.forbidChat(id, FULL_ACCESS_CHAT)).ok)
  assert.equal((await caller(again, 'conversation', id)('send', message)).error.code, 'not_allowed')
  // The yes was one agent's, and another has to ask for itself.
  const other = await make(again, 'Waffle')
  assert.equal((await caller(again, 'conversation', other)('send', message)).error.code, 'needs_the_person')
})

/** The machine's policy lets nothing run at a set time, or says nothing about it. */
const schedulesOff = (off: boolean) =>
  setMachinePolicyForTests(
    off
      ? {
          state: 'managed',
          policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
          source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
          fingerprint: '0123456789abcdef',
        }
      : { state: 'unmanaged' },
  )
afterEach(() => schedulesOff(false))

test('under a policy that lets nothing run at a set time, routines are kept, and nothing that passed is made up after', async () => {
  const it = await setup()
  const id = await make(it)
  const { id: routineId } = await routine(it, id, '0 * * * *')
  await it.service.close()

  schedulesOff(true)
  const held = await setup({ dir: it.dir, container: it.container, at: NINE + 5 * 60 * MINUTE + MINUTE })
  await held.clock.advance(3 * 60 * MINUTE)
  held.service.wokeUp()
  await settle()
  assert.equal(it.container.sent().length, 0)
  assert.equal(held.service.snapshot().routines[0]!.nextAt, null)
  const schedule = { cron: '0 9 * * *', timezone: 'UTC' }
  for (const answer of [
    await held.service.runRoutine(routineId),
    await held.service.saveRoutine({ residentId: id, title: 'x', prompt: 'x', schedule }),
  ])
    assert.deepEqual(answer, {
      ok: false,
      error: { code: 'unavailable', message: 'On this machine, Acme doesn’t let agents start work at a set time.' },
    })
  assert.equal((await held.service.open(id)).ok, true, 'the dog bot itself is still there to write to')
  await held.service.close()

  schedulesOff(false)
  const after = await setup({ dir: it.dir, container: it.container, at: NINE + 20 * 60 * MINUTE + MINUTE })
  await after.clock.advance(0)
  await settle()
  assert.equal(it.container.sent().length, 0)
  assert.equal(after.service.snapshot().routines[0]!.nextAt, NINE + 21 * 60 * MINUTE)
})
