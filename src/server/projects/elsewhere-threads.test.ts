import { afterEach, expect, test, vi } from 'vitest'

import { StudioError } from '../../../packages/client-runtime/src/public'
import type { AgentState, QueuedSubagentStart } from '../../shared/agent-state'
import { readProjectThreadTask } from '../../shared/project-thread'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { readElsewhereThread, type ElsewhereThread } from './elsewhere-record'
import { createElsewhereThreads, type ElsewhereThreadsDeps } from './elsewhere-threads'
import { farMachine, HOUR, type FarMachine } from './elsewhere-machine.test-helper'

// A project's threads on another machine, against a stand-in for that machine
// (`elsewhere-machine.test-helper.ts`). Two whole servers are in
// `studio-server.project-threads-elsewhere.test.ts`.

const CHAT = 'project-chat'
const open: { close(): void }[] = []
afterEach(() => {
  for (const threads of open.splice(0)) threads.close()
})

/** The project's own server. `restart` starts it again on what its file holds. */
function setUp(far: FarMachine = farMachine(), waits: ElsewhereThreadsDeps['waits'] = {}) {
  let kept: ElsewhereThread[] = []
  const heard: ConversationEvent[] = []
  const failed: string[] = []
  const answered: unknown[] = []
  const sentOn: string[] = []
  const reach = { ...far.reach }
  const make = () => {
    const threads = createElsewhereThreads({
      list: {
        chats: () => [CHAT],
        of: () => kept,
        add: (_chat, thread) => (kept.push(thread), (kept = [...kept]), true),
        set(_chat, agentId, next) {
          if (!kept.some((each) => each.agentId === agentId)) return false
          kept = kept.flatMap((each) => (each.agentId === agentId ? (next ?? []) : each))
          return true
        },
        written: async () => undefined,
      },
      ownEnvironmentId: () => 'env-mac-mini',
      projectName: () => 'Storefront',
      keepAnswer: (_parent, payload) => void answered.push(payload),
      reportFailed: ({ agentId }, message) => void failed.push(`${agentId}: ${message}`),
      sentOn: ({ agentId }) => void sentOn.push(agentId),
      log: () => undefined,
      waits: { retryMs: 5, lostMs: 60_000, neverBeganMs: 60_000, lookMs: 1, leaveMs: 50, ...waits },
    })
    threads.onEvent((event) => void heard.push(event))
    open.push(threads)
    return threads
  }
  const world = {
    far,
    reach,
    heard,
    failed,
    answered,
    sentOn,
    threads: make(),
    kept: () => kept,
    ref: (agentId: string) => ({ workspaceId: CHAT, agentId }),
    of: (agentId: string) => world.threads.agentsOf(CHAT)[agentId],
    status(agentId: string) {
      const agent = world.of(agentId)
      return agent?.subagentEnd?.status ?? world.threads.session(world.ref(agentId))?.phase
    },
    begin: () => world.threads.begin(reach, 100),
    /** List one as the starter does, and make its chat. */
    list(agentId: string, start: Partial<QueuedSubagentStart> = {}) {
      world.threads.write(world.ref(agentId), {
        name: `Thread ${agentId}`,
        conversation: { providerId: 'claude-agent', modelId: 'opus' },
        cliPermissionPreset: 'auto',
        subagentOf: { agentId: 'lead', startedAt: Date.now(), task: 'Fix it' },
        subagentQueued: {
          at: Date.now(),
          start: {
            cli: 'claude',
            prompt: 'Fix it',
            startedBy: { kind: 'agent', ceiling: 'auto' },
            worktree: true,
            limit: 'auto',
            elsewhere: { environmentId: far.environmentId, machine: far.name, repository: '/Users/dev/storefront' },
            ...start,
          },
        },
      } as Partial<AgentState>)
      return world.ref(agentId)
    },
    async started(agentId = 'agent-a', start: Partial<QueuedSubagentStart> = {}) {
      const ref = world.list(agentId, start)
      expect(await world.threads.launch(ref)).toEqual({ ok: true })
      await vi.waitFor(() => expect(kept.find((each) => each.agentId === agentId)!.heard.seq).toBeGreaterThan(0))
      return far.only()
    },
    async restart() {
      world.threads.close()
      kept = (JSON.parse(JSON.stringify(kept)) as unknown[]).flatMap((each) => readElsewhereThread(each) ?? [])
      heard.length = 0
      world.threads = make()
      await world.begin()
    },
  }
  return world
}

const ends = (heard: ConversationEvent[]) => heard.filter(({ type }) => type === 'turn_completed').length
const quiet = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

test('a thread is an ordinary chat there, made as a window makes one, and an ordinary sub-agent here', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started('agent-a', { cliModel: 'opus', effort: 'high', mode: 'ask' })
  expect(chat.request).toMatchObject({
    folder: '/home/dev/storefront',
    agentId: 'agent-a',
    name: 'Thread agent-a',
    newWorktree: true,
    worktreeName: 'thread-agent-a',
    cliModel: 'opus',
    reasoningEffort: 'high',
    mode: 'ask',
    limit: 'auto',
  })
  expect(world.of('agent-a')).toMatchObject({
    name: 'Thread agent-a',
    subagentOf: { agentId: 'lead' },
    execution: { branch: 'agent/far-1' },
  })
  expect(world.of('agent-a')?.subagentQueued).toBeUndefined()
  expect(world.threads.placeOf(world.ref('agent-a'))).toEqual({
    environmentId: 'env-build-box',
    chatId: 'far-1',
    machine: 'build-box',
  })

  world.far.push(chat, 'approval_requested', { requestId: 'q', kind: 'question', questions: [{ question: 'Which?' }] })
  world.far.stands(chat, { phase: 'waiting_for_input', waitingFor: 'Which?' })
  await vi.waitFor(() => expect(world.threads.session(world.ref('agent-a'))?.waitingFor).toBe('Which?'))
  world.far.push(chat, 'approval_resolved', { requestId: 'q', approved: true, answers: { 'Which?': 'This one' } })
  await vi.waitFor(() => expect(world.answered).toHaveLength(1))
  world.far.push(chat, 'content_delta', { text: 'It is fixed.' })
  world.far.end(chat, 'It is fixed.')
  world.far.artifacts(chat, [{ id: 'art-1', title: 'Plan' }])
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  expect(world.threads.artifactsOf(world.ref('agent-a'))).toEqual([{ id: 'art-1', title: 'Plan' }])
  // Its machine's clock is an hour ahead, and the record is on this one's.
  const { startedAt } = world.of('agent-a')!.subagentOf!
  expect(world.of('agent-a')!.subagentEnd!.at - startedAt).toBeLessThan(HOUR / 2)
  // The reply is kept, for when the machine is not there.
  expect((await world.threads.lifecycle.result(world.ref('agent-a')))?.text).toMatch(/It is fixed\.$/u)
  world.far.down()
  expect((await world.threads.lifecycle.result(world.ref('agent-a')))?.text).toMatch(/It is fixed\.$/u)
  expect(world.threads.placeOf(world.ref('agent-a'))?.away).toBeUndefined()
})

test('news that comes again, or of an old log, is heard once', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  for (const event of chat.events) world.far.emit(chat, event)
  world.far.emit(chat, chat.events[0]!)
  world.far.snapshot(chat)
  await quiet()
  expect(ends(world.heard)).toBe(1)
  await world.restart()
  await quiet()
  expect(ends(world.heard)).toBe(0)
  expect(world.kept()[0]!.heard.to).toBe(3)
})

test('a lost connection ends nothing: the thread is away, and what happened meanwhile is heard once it is back', async () => {
  const world = setUp()
  world.far.pageSize = 3
  await world.begin()
  const chat = await world.started()
  world.far.down()
  await vi.waitFor(() => expect(world.threads.placeOf(world.ref('agent-a'))?.away).toBe(true))
  expect(world.threads.away(world.ref('agent-a'))).toBe(true)
  expect(world.of('agent-a')?.subagentEnd).toBeUndefined()
  expect(world.threads.sessions(CHAT)).toEqual([])
  expect(await world.threads.unreachable(world.ref('agent-a'))).toMatch(/build-box can't be reached/u)
  // More than one page of it, so the ones between are read back.
  for (let n = 0; n < 8; n += 1) world.far.push(chat, 'tool_started', { toolUseId: `t${n}` })
  world.far.end(chat, 'Done.')
  world.far.back()
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  expect(world.kept()[0]!.heard.seq).toBe(11)
  expect(ends(world.heard)).toBe(1)
  expect(world.failed).toEqual([])
})

test('after a restart of this server a thread is read again, and an answer still keeps its question', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.push(chat, 'approval_requested', { requestId: 'q', kind: 'question', questions: [{ question: 'Which?' }] })
  world.far.stands(chat, { phase: 'waiting_for_input', waitingFor: 'Which?' })
  await vi.waitFor(() => expect(world.threads.session(world.ref('agent-a'))?.waitingFor).toBe('Which?'))
  world.far.down()
  world.threads.close()
  await world.restart()
  // What was heard last still stands while the machine is not there.
  expect(world.threads.placeOf(world.ref('agent-a'))?.away).toBe(true)
  expect(world.threads.session(world.ref('agent-a'))?.waitingFor).toBe('Which?')
  world.far.back()
  await vi.waitFor(() => expect(world.threads.placeOf(world.ref('agent-a'))?.away).toBeUndefined())
  await quiet()
  world.far.push(chat, 'approval_resolved', { requestId: 'q', approved: true, answers: { 'Which?': 'This one' } })
  await vi.waitFor(() => expect(world.answered).toMatchObject([{ subagentId: 'agent-a' }]))
})

test('a start whose answer was lost is asked for again under the same id, and makes one chat', async () => {
  const world = setUp()
  await world.begin()
  world.far.afterCreate = () => {
    world.far.afterCreate = null
    world.far.down()
  }
  const ref = world.list('agent-a')
  expect(await world.threads.launch(ref)).toEqual({ ok: true })
  expect(world.kept()[0]).toMatchObject({ asked: true, place: { chatId: '' } })
  expect(world.threads.placeOf(ref)?.away).toBe(true)
  expect(world.status('agent-a')).toBe('starting')
  // This server restarts too before the machine is back.
  await world.restart()
  world.far.back()
  await vi.waitFor(() => expect(world.kept()[0]!.place.chatId).toBe('far-1'))
  expect(world.far.chats.size).toBe(1)
  expect(world.far.calls('launch')).toHaveLength(1)
  world.far.end(world.far.only(), 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
})

test('a start that never reached its machine is made when it is back', async () => {
  const world = setUp()
  await world.begin()
  const make = world.reach.launch
  world.reach.launch = async (route, request) => {
    world.reach.launch = make
    world.far.down()
    return make(route, request)
  }
  expect(await world.threads.launch(world.list('agent-a'))).toEqual({ ok: true })
  expect(world.far.chats.size).toBe(0)
  world.far.back()
  await vi.waitFor(() => expect(world.kept()[0]!.place.chatId).toBe('far-1'))
  expect(world.kept()[0]).toMatchObject({ branch: 'agent/far-1', agent: { conversation: { modelId: 'opus' } } })
})

test('a start that is refused half way leaves no thread that seems to work', async () => {
  const world = setUp()
  await world.begin()
  world.far.answers.launch = () => ({ ok: false, code: 'unknown_cli', message: 'build-box: Claude Code is not there.' })
  const ref = world.list('agent-a')
  expect(await world.threads.launch(ref)).toEqual({
    ok: false,
    code: 'unknown_cli',
    message: 'build-box: Claude Code is not there.',
  })
  expect(world.kept()[0]!.asked).toBeUndefined()
  world.threads.drop(ref)
  expect(world.kept()).toEqual([])

  const home = world.list('agent-b', {
    elsewhere: { environmentId: 'env-build-box', machine: 'build-box', repository: '/Users/dev/no-remote' },
  })
  expect(await world.threads.launch(home)).toMatchObject({ ok: false, code: 'repository_missing' })
})

test('a queued one waits for a machine that is away, and holds no place', async () => {
  const world = setUp()
  world.far.up = false
  await world.begin()
  const ref = world.list('agent-a')
  expect(world.threads.away(ref)).toBe(false)
  expect(await world.threads.launch(ref)).toMatchObject({ ok: false, away: true })
  expect(world.of('agent-a')?.subagentQueued).toBeDefined()
  expect(world.threads.away(ref)).toBe(true)
  const told = vi.fn()
  world.threads.onChanged(told)
  world.far.back()
  await vi.waitFor(() => expect(world.threads.away(ref)).toBe(false))
  expect(told).toHaveBeenCalledWith(CHAT)
  expect(await world.threads.launch(ref)).toEqual({ ok: true })
})

test('one that was stopped, or whose project went, while its chat was made leaves nothing at work there', async () => {
  const world = setUp()
  await world.begin()
  const stopped = world.list('agent-a')
  world.far.afterCreate = () => void world.threads.lifecycle.stop(stopped)
  expect(await world.threads.launch(stopped)).toMatchObject({ ok: false })
  expect(world.far.calls('conversation.stop')).toHaveLength(1)
  expect(world.far.calls('conversation.delete')).toHaveLength(0)
  expect(world.status('agent-a')).toBe('stopped')

  const gone = world.list('agent-b')
  world.far.afterCreate = () => world.threads.drop(gone)
  expect(await world.threads.launch(gone)).toMatchObject({ ok: false })
  await vi.waitFor(() => expect(world.far.calls('conversation.delete')).toHaveLength(1))
  expect([...world.far.chats.keys()]).toEqual(['far-1'])
})

test('a chat that was deleted there ends its thread with why, and takes one that had ended with it', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.chats.delete(chat.id)
  world.far.changed()
  await vi.waitFor(() => expect(world.failed).toEqual(["agent-a: This thread's chat was deleted on build-box."]))
  expect(world.status('agent-a')).toBe('failed')
  expect(await world.threads.unreachable(world.ref('agent-a'))).toMatch(/deleted on build-box/u)
  expect(await world.threads.unreachable(world.ref('agent-a'), true)).toBeNull()

  const second = await world.started('agent-b')
  world.far.end(second, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-b')).toBe('completed'))
  world.far.chats.delete(second.id)
  world.far.changed()
  await vi.waitFor(() => expect(world.kept().map((each) => each.agentId)).toEqual(['agent-a']))
})

test('a new name there is its name here', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  chat.name = 'Refunds'
  world.far.changed()
  await vi.waitFor(() => expect(world.of('agent-a')?.name).toBe('Refunds'))
})

test('what a person writes there after its end is no new end of its task', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  const { subagentEnd } = world.of('agent-a')!
  world.far.stands(chat, { lastAssistantTail: 'You are welcome.' })
  world.far.turn(chat, 'Thanks', 'You are welcome.')
  await quiet()
  expect(world.of('agent-a')?.subagentEnd).toEqual(subagentEnd)
  expect(world.of('agent-a')?.subagentRound).toBeUndefined()
  expect(world.sentOn).toEqual([])
})

test('what its own background work wakes it to say there is its report, also after a restart of this server', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  const ref = world.ref('agent-a')
  const report = async () => (await world.threads.lifecycle.result(ref))?.text
  const wake = (text: string) => {
    world.far.push(chat, 'turn_started', { turnId: 'cont' })
    world.far.push(chat, 'content_delta', { turnId: 'cont', text })
    world.far.push(chat, 'turn_completed', { turnId: 'cont', text, ownReport: true })
  }
  world.far.push(chat, 'content_delta', { turnId: 't', text: 'The tests are running.' })
  world.far.end(chat, 'The tests are running.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  expect(await report()).toMatch(/The tests are running\.$/u)
  wake('17 tests passed.')
  await vi.waitFor(async () => expect(await report()).toMatch(/17 tests passed\.$/u))
  // Kept while its machine is away, and what it says meanwhile is heard once this server is back.
  world.far.down()
  world.threads.close()
  await world.restart()
  expect(await report()).toMatch(/17 tests passed\.$/u)
  wake('The build passed too.')
  world.far.back()
  await vi.waitFor(async () => expect(await report()).toMatch(/The build passed too\.$/u))
  expect(ends(world.heard)).toBe(1)
})

test('a turn that its own server cut off and sends on again is the next round, and not an end', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.push(chat, 'turn_failed', { turnId: 't', message: 'Stopped.', reason: 'interrupted', interrupted: true })
  await vi.waitFor(() => expect(world.of('agent-a')?.subagentEnd).toBeDefined())
  world.far.push(chat, 'user_message', {
    text: 'Go on where you stopped.',
    origin: { kind: 'studio', reason: 'usage-resume' },
  })
  world.far.push(chat, 'turn_started', { turnId: 't2' })
  await vi.waitFor(() => expect(world.sentOn).toEqual(['agent-a']))
  expect(world.of('agent-a')).toMatchObject({ subagentRound: { n: 2 } })
  world.far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
})

test('a session that is over there without a word ends its thread, though not at once', async () => {
  const world = setUp(farMachine(), { lostMs: 40 })
  await world.begin()
  const chat = await world.started()
  world.far.stands(chat, { status: 'stopped' })
  await quiet(15)
  expect(world.of('agent-a')?.subagentEnd).toBeUndefined()
  await vi.waitFor(() => expect(world.of('agent-a')?.subagentEnd).toBeDefined())
})

test('a chat that never took its first message fails its thread', async () => {
  const world = setUp(farMachine(), { neverBeganMs: 30 })
  await world.begin()
  world.far.afterCreate = () => (world.far.only().events.splice(0), (world.far.only().session = null), undefined)
  expect(await world.threads.launch(world.list('agent-a'))).toEqual({ ok: true })
  await vi.waitFor(() => expect(world.failed).toEqual(['agent-a: The thread never started working. Start it again.']))
})

/** One that has ended its first task and is given another. */
async function secondTask(world: ReturnType<typeof setUp>) {
  await world.begin()
  const chat = await world.started()
  world.far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  return chat
}

test('its next task goes to the same chat, as the project’s words, and only what follows it is its answer', async () => {
  const world = setUp()
  const chat = await secondTask(world)
  world.far.turn(chat, 'Thanks', 'You are welcome.')
  const ref = world.ref('agent-a')
  expect(world.threads.lifecycle.beginRound(ref, 'Now the tests')).toMatchObject({ n: 2 })
  expect(await world.threads.send(ref, 'Now the tests')).toEqual({ ok: true })
  const [sent] = world.far.calls('conversation.send')
  expect(sent!.params).toMatchObject({ key: { workspaceId: 'far-1', agentId: 'agent-a' }, queue: true, limit: 'auto' })
  expect(readProjectThreadTask(sent!.params.message as string)).toMatchObject({
    project: 'Storefront',
    task: 'Now the tests',
  })
  await quiet()
  expect(world.of('agent-a')?.subagentEnd).toBeUndefined()
  world.far.turn(chat, 'Now the tests', 'They pass.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  expect(world.of('agent-a')?.subagentRound?.n).toBe(2)
})

test('a next task that was lost on its way goes out again under its id, also after a restart', async () => {
  const world = setUp()
  await secondTask(world)
  const ref = world.ref('agent-a')
  world.far.answers['conversation.send'] = () => {
    delete world.far.answers['conversation.send']
    world.far.down()
    throw new Error('The connection was lost.')
  }
  world.threads.lifecycle.beginRound(ref, 'Now the tests')
  expect(await world.threads.send(ref, 'Now the tests')).toEqual({ ok: true })
  expect(world.kept()[0]!.sending).toMatchObject({ marked: true })
  await world.restart()
  expect(world.threads.placeOf(ref)?.away).toBe(true)
  world.far.back()
  await vi.waitFor(() => expect(world.kept()[0]!.sending).toBeUndefined())
  const ids = world.far.calls('conversation.send').map((each) => each.params.commandId)
  expect(ids).toHaveLength(2)
  expect(ids[0]).toBe(ids[1])
})

test('a next task that is refused there is said as it is', async () => {
  const world = setUp()
  await secondTask(world)
  world.far.answers['conversation.send'] = () => {
    throw new StudioError('conflict', 'That chat is settled.')
  }
  world.threads.lifecycle.beginRound(world.ref('agent-a'), 'More')
  expect(await world.threads.send(world.ref('agent-a'), 'More')).toEqual({
    ok: false,
    message: 'build-box: That chat is settled.',
  })
})

test('a transcript that was begun again there is heard from its start', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  await vi.waitFor(() => expect(world.kept()[0]!.heard.generation).toBe('one'))
  world.far.down()
  world.far.generation = 'two'
  chat.events.splice(0)
  world.far.end(chat, 'Done.')
  world.far.back()
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  expect(world.kept()[0]!.heard).toMatchObject({ seq: 1, generation: 'two' })
})

test('a machine that was paired again is found by its id, and one that is another now stays away', async () => {
  const far = farMachine()
  const world = setUp(far)
  await world.begin()
  const chat = await world.started()
  far.down()
  far.route = 'tailnet:another-connection'
  far.back()
  await vi.waitFor(() => expect(world.threads.placeOf(world.ref('agent-a'))?.away).toBeUndefined())
  far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))

  await world.started('agent-b')
  far.down()
  far.environmentId = 'env-installed-again'
  far.back()
  await quiet()
  const ref = world.ref('agent-b')
  expect(world.threads.placeOf(ref)?.away).toBe(true)
  // It can still be ended here.
  expect(await world.threads.unreachable(ref, true)).toBeNull()
  await world.threads.lifecycle.stop(ref)
  await vi.waitFor(() => expect(world.status('agent-b')).toBe('stopped'))
})

test('stopping one stops its turn there', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.answers['conversation.interrupt'] = () => {
    world.far.push(chat, 'turn_completed', { turnId: 't', stopReason: 'cancelled' })
    return {}
  }
  await world.threads.lifecycle.stop(world.ref('agent-a'))
  expect(world.far.calls('conversation.interrupt')).toHaveLength(1)
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('stopped'))
})

test('a project that is deleted takes its chats there, and does not wait for a machine that is away', async () => {
  const world = setUp()
  await world.begin()
  await world.started()
  await world.threads.remove(CHAT, world.kept())
  expect(world.far.calls('conversation.settle')).toHaveLength(1)
  expect(world.far.chats.size).toBe(0)

  await world.started('agent-b')
  world.far.down()
  await world.threads.remove(CHAT, world.kept())
  expect(world.far.chats.size).toBe(1)
})

test('a chat that was left there because its machine did not answer in time stays when it answers later', async () => {
  const world = setUp()
  await world.begin()
  await world.started()
  let answer = (_: object) => {}
  world.far.answers['conversation.stop'] = () => new Promise<object>((resolve) => (answer = resolve))
  await world.threads.remove(CHAT, world.kept())
  answer({})
  await quiet()
  expect(world.far.calls('conversation.settle')).toHaveLength(0)
  expect(world.far.chats.size).toBe(1)

  // One that was put away just then is brought back, so that it stands in that machine's list.
  delete world.far.answers['conversation.stop']
  world.far.answers['conversation.settle'] = ({ settled }) =>
    settled ? new Promise<object>((resolve) => (answer = resolve)) : {}
  await world.threads.remove(CHAT, world.kept())
  answer({})
  await quiet()
  expect(world.far.calls('conversation.settle').map(({ params }) => params.settled)).toEqual([true, false])
  expect(world.far.chats.size).toBe(1)
})

test('a thread in a new container is made once, and one that a restart cut short says so', async () => {
  const world = setUp()
  const inContainer = {
    elsewhere: { container: { kind: 'local' as const }, machine: 'New container' },
  }
  let answer = (_: unknown): void => undefined
  world.reach.createInContainer = vi.fn(() => new Promise<never>((resolve) => (answer = resolve as typeof answer)))
  await world.begin()
  const ref = world.list('agent-a', inContainer)
  // Until there is a container it is on this machine, and not away.
  expect(world.threads.placeOf(ref)).toEqual({ environmentId: 'env-mac-mini', chatId: '', machine: 'New container' })
  const made = world.threads.launch(ref)
  await vi.waitFor(() => expect(world.reach.createInContainer).toHaveBeenCalledOnce())
  const chat = { ...(await world.started('agent-c')), id: 'in-container', agentId: 'agent-a' }
  world.far.chats.set(chat.id, chat)
  answer({
    ok: true,
    conversation: {
      workspaceId: 'in-container',
      agentId: 'agent-a',
      providerId: 'claude-agent',
      modelId: 'opus',
      container: { environmentId: 'env-build-box' },
    },
  })
  expect(await made).toEqual({ ok: true })
  expect(world.kept()[0]!.place).toMatchObject({ environmentId: 'env-build-box', chatId: 'in-container' })

  world.list('agent-b', inContainer)
  void world.threads.launch(world.ref('agent-b'))
  await vi.waitFor(() => expect(world.reach.createInContainer).toHaveBeenCalledTimes(2))
  await world.restart()
  expect(world.failed).toEqual([
    'agent-b: BuildDog restarted while the container was being made. Start the thread again.',
  ])
  expect(world.reach.createInContainer).toHaveBeenCalledTimes(2)
})

test('a machine that is there and does not make a chat is asked less and less often, and the thread fails in its words', async () => {
  const world = setUp()
  await world.begin()
  world.far.answers.launch = () => ({ ok: false, code: 'internal_error', message: 'It broke.', lost: true })
  world.list('agent-a')
  expect(await world.threads.launch(world.ref('agent-a'))).toEqual({ ok: true })
  await vi.waitFor(() => expect(world.failed).toEqual(['agent-a: It broke.']))
  expect(world.far.calls('launch')).toHaveLength(6)
  expect(world.of('agent-a')?.subagentEnd).toMatchObject({ status: 'failed', error: 'It broke.' })
  await quiet()
  expect(world.far.calls('launch')).toHaveLength(6)
})

test('the same for its next task, and one that is taken in the end goes out once more only', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  let busy = 2
  world.far.answers['conversation.send'] = () => {
    if (busy-- > 0) throw new StudioError('busy', 'Busy.')
    return {}
  }
  world.threads.lifecycle.beginRound(world.ref('agent-a'), 'More')
  expect(await world.threads.send(world.ref('agent-a'), 'More')).toEqual({ ok: true })
  await vi.waitFor(() => expect(world.kept()[0]!.sending).toBeUndefined())
  await quiet()
  expect(world.far.calls('conversation.send')).toHaveLength(3)
  expect(new Set(world.far.calls('conversation.send').map(({ params }) => params.commandId)).size).toBe(1)
  expect(world.failed).toEqual([])

  busy = Number.POSITIVE_INFINITY
  world.far.end(chat, 'Done again.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  world.threads.lifecycle.beginRound(world.ref('agent-a'), 'Still more')
  await world.threads.send(world.ref('agent-a'), 'Still more')
  await vi.waitFor(() => expect(world.failed).toHaveLength(1))
  expect(world.status('agent-a')).toBe('failed')
})

test('a task that is stopped before it went out goes nowhere, and is not looked at again', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  world.threads.lifecycle.beginRound(world.ref('agent-a'), 'More')
  const sent = world.threads.send(world.ref('agent-a'), 'More')
  await world.threads.lifecycle.stop(world.ref('agent-a'))
  await sent
  await quiet()
  expect(world.far.calls('conversation.send')).toEqual([])
  expect(world.kept()[0]!.sending).toBeUndefined()
  expect(world.status('agent-a')).toBe('stopped')
})

test('one that was stopped while the answer to its start was lost is stopped there too, once its machine is back', async () => {
  const world = setUp()
  await world.begin()
  world.far.afterCreate = () => world.far.down()
  world.list('agent-a')
  await world.threads.launch(world.ref('agent-a'))
  world.far.afterCreate = null
  await world.threads.lifecycle.stop(world.ref('agent-a')).catch(() => undefined)
  world.far.back()
  await vi.waitFor(() => expect(world.far.calls('conversation.stop')).toHaveLength(1))
  await quiet()
  expect(world.kept()[0]).toMatchObject({ place: { chatId: 'far-1' }, agent: { subagentEnd: { status: 'stopped' } } })
  expect(world.kept()[0]!.asked).toBeUndefined()
  expect(world.far.calls('conversation.stop')).toHaveLength(1)
  expect(world.failed).toEqual([])
})

test('a connection that goes while the repository is cloned there is no failure: the thread waits for its machine', async () => {
  const world = setUp()
  await world.begin()
  world.far.answers['github.clone'] = () => {
    world.far.down()
    throw new StudioError('disconnected', 'The connection was lost.')
  }
  const ref = world.list('agent-a')
  expect(await world.threads.launch(ref)).toMatchObject({ ok: false, away: true })
  expect(world.threads.away(ref)).toBe(true)
  expect(world.of('agent-a')?.subagentQueued).toBeDefined()
  delete world.far.answers['github.clone']
  world.far.back()
  await vi.waitFor(() => expect(world.threads.away(ref)).toBe(false))
  expect(await world.threads.launch(ref)).toEqual({ ok: true })
})

test('a transcript that a machine stops sending is followed again', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  world.far.breakStream(chat)
  await quiet()
  world.far.end(chat, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  expect(ends(world.heard)).toBe(1)
})

test('a container that a restart cut short is told of once', async () => {
  const world = setUp()
  await world.begin()
  world.reach.createInContainer = () => new Promise(() => undefined)
  const ref = world.list('agent-a', { elsewhere: { container: { kind: 'local' }, machine: 'New container' } })
  void world.threads.launch(ref)
  await vi.waitFor(() => expect(world.kept()[0]!.asked).toBe(true))
  await world.restart()
  expect(world.failed).toHaveLength(1)
  await world.restart()
  expect(world.failed).toHaveLength(1)
})

test('a thread that a usage limit ended starts no machine that rests, and is still sent on by its own', async () => {
  const world = setUp()
  let woken = 0
  world.reach.wake = async () => ((woken += 1), { ok: true })
  await world.begin()
  const chat = await world.started()
  world.far.down()
  await vi.waitFor(() => expect(world.threads.away(world.ref('agent-a'))).toBe(true))
  await quiet()
  expect(woken).toBeGreaterThan(1)
  world.far.back()
  await vi.waitFor(() => expect(world.threads.away(world.ref('agent-a'))).toBe(false))
  world.far.push(chat, 'turn_failed', { turnId: 't', message: 'Used up.', failure: { kind: 'usage_limit' } })
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('failed'))
  await quiet()
  woken = 0
  world.far.down()
  await quiet(60)
  expect(woken).toBe(0)

  world.far.push(chat, 'user_message', { text: 'Go on.', origin: { kind: 'studio', reason: 'usage-resume' } })
  world.far.back()
  await vi.waitFor(() => expect(world.sentOn).toEqual(['agent-a']))
})

test('after a reboot a thread that waits for its usage limit goes on, as connecting starts its container', async () => {
  const world = setUp()
  // As a chat's container is: connecting starts one that Docker stopped, and never one that was put to rest.
  let atRest = false
  let woken = 0
  world.reach.wake = async () => ((woken += 1), { ok: true })
  world.reach.clients = {
    ...world.far.reach.clients,
    async clientFor(route: string) {
      if (!atRest) world.far.up = true
      return world.far.reach.clients.clientFor(route)
    },
  } as typeof world.reach.clients
  await world.begin()
  const chat = await world.started()
  world.far.push(chat, 'turn_failed', { turnId: 't', message: 'Used up.', failure: { kind: 'usage_limit' } })
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('failed'))
  await quiet()
  // The computer is off for two days of a week's limit, and its containers with it.
  world.threads.close()
  world.far.down()
  world.kept()[0]!.agent.subagentEnd!.at -= 48 * HOUR
  woken = 0
  await world.restart()
  await vi.waitFor(() => expect(world.far.up).toBe(true))
  world.far.push(chat, 'user_message', { text: 'Go on.', origin: { kind: 'studio', reason: 'usage-resume' } })
  await vi.waitFor(() => expect(world.sentOn).toEqual(['agent-a']))
  expect(woken).toBe(0)

  // One with no resume to wait for was put to rest, and a restart leaves it so.
  world.far.push(chat, 'turn_failed', { turnId: 't2', message: 'Used up.', failure: { kind: 'usage_limit' } })
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('failed'))
  await quiet()
  world.threads.close()
  atRest = true
  world.far.down()
  woken = 0
  await world.restart()
  await quiet(60)
  expect([world.far.up, woken]).toEqual([false, 0])
})

test('a change on its machine reads the list that it names, and looks at no thread that is over and stood still', async () => {
  const world = setUp()
  await world.begin()
  const over = await world.started('agent-a')
  world.far.end(over, 'Done.')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('completed'))
  await world.started('agent-b')
  await quiet()
  const requests = async (work: () => void) => {
    const before = world.far.asked.length
    work()
    await quiet()
    return world.far.asked
      .slice(before)
      .map(({ method, params }) => (method === 'session.list' ? `look ${String(params.agentId)}` : method))
      .sort()
  }
  // Another chat there began a turn. The thread at work is looked at, and the one that is over is not.
  expect(await requests(() => world.far.changed('conversations'))).toEqual(['conversation.list', 'look agent-b'])
  expect(await requests(() => world.far.changed('workspaces'))).toEqual(['look agent-b', 'workspaces.list'])
  expect(await requests(() => world.far.changed())).toEqual(['conversation.list', 'look agent-b', 'workspaces.list'])
  // Both named in one moment are one read of each.
  expect(
    await requests(() => {
      world.far.changed('workspaces')
      world.far.changed('conversations')
    }),
  ).toEqual(['conversation.list', 'look agent-b', 'workspaces.list'])
  // Its own row moved: it is looked at once.
  world.far.answers['conversation.list'] = () => ({
    conversations: [{ workspaceId: over.id, agentId: 'agent-a', branch: 'agent/renamed' }],
  })
  const looks = ['conversation.list', 'look agent-a', 'look agent-b']
  expect(await requests(() => world.far.changed('conversations'))).toEqual(looks)
  expect(world.kept()[0]!.branch).toBe('agent/renamed')
  expect(await requests(() => world.far.changed('conversations'))).toEqual(['conversation.list', 'look agent-b'])
})

test('a list that could not be read is read with the next change, and takes nothing off its threads', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  await vi.waitFor(() => expect(world.kept()[0]!.branch).toBe('agent/far-1'))
  await quiet()
  world.far.answers['workspaces.list'] = () => {
    throw new Error('Busy.')
  }
  chat.name = 'New name'
  world.far.changed('workspaces')
  await quiet()
  expect(world.kept()[0]).toMatchObject({ branch: 'agent/far-1', agent: { name: 'Thread agent-a' } })
  delete world.far.answers['workspaces.list']
  world.far.changed('conversations')
  await vi.waitFor(() => expect(world.of('agent-a')?.name).toBe('New name'))
  expect(world.of('agent-a')?.subagentEnd).toBeUndefined()
})

test('a chat that was deleted there is seen from the workspaces alone, which are read twice', async () => {
  const world = setUp()
  await world.begin()
  const chat = await world.started()
  await quiet()
  const before = world.far.calls('conversation.list').length
  const read = world.far.calls('workspaces.list').length
  world.far.chats.delete(chat.id)
  world.far.changed('workspaces')
  await vi.waitFor(() => expect(world.status('agent-a')).toBe('failed'))
  expect(world.far.calls('workspaces.list').length - read).toBe(2)
  expect(world.far.calls('conversation.list').length - before).toBe(0)
})
