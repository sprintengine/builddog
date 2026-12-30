import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { defaultAgent } from '../../shared/agent-state'
import type { McpToolResult } from '../../shared/modules/mcp-tools'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import { createProjectRoutineTools } from './project-routines'
import { createProjects, type ProjectsDeps } from './projects'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** A Friday, 8:00 in UTC. */
const FRIDAY = Date.UTC(2026, 0, 9, 8)

const scratch: string[] = []
const opened: { dispose(): Promise<void> }[] = []
afterEach(async () => {
  for (const projects of opened.splice(0)) await projects.dispose()
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true })
})
const settle = async () => {
  for (let n = 0; n < 40; n += 1) await new Promise((resolve) => setImmediate(resolve))
}

async function setUp(root = join(mkdtempSync(join(tmpdir(), 'routines-')), 'projects'), from = FRIDAY) {
  scratch.push(join(root, '..'))
  let now = from
  const timers = new Map<object, { at: number; run: () => void }>()
  const sent: { message: string; commandId: string }[] = []
  let busy = false
  let refusal: { code?: string; message: string } | null = null
  let kept = false
  const chats = new Map([
    ['ws', { id: 'ws', createdAt: 1, agents: { lead: defaultAgent('lead'), helper: defaultAgent('helper') } }],
  ])
  const deleted = new Set<string>()
  const projects = createProjects({
    root,
    chats: {
      record: (id) => (chats.get(id) as ReturnType<ProjectsDeps['chats']['record']>) ?? null,
      records: () => [],
      deleted: (id) => deleted.has(id),
      sessions: () => [],
      rename: () => undefined,
      delete: async () => {
        if (!kept) return { ok: true }
        await pass(HOUR)
        return { ok: false, message: 'It is still working' }
      },
    },
    routines: {
      busy: () => busy,
      send: async (_chat, message, commandId) => {
        if (refusal) {
          const answer = { ok: false as const, ...refusal }
          refusal = null
          return answer
        }
        sent.push({ message, commandId })
        return { ok: true }
      },
      clock: {
        now: () => now,
        setTimer: (run, ms) => {
          const handle = {}
          timers.set(handle, { at: now + ms, run })
          return handle
        },
        clearTimer: (handle) => void timers.delete(handle as object),
      },
    },
    log: () => undefined,
    gatherMs: 0,
  })
  opened.push(projects)
  /** Let time pass, timer by timer. */
  const pass = async (ms: number) => {
    const until = now + ms
    for (;;) {
      const next = [...timers].filter(([, timer]) => timer.at <= until).sort(([, a], [, b]) => a.at - b.at)[0]
      if (!next) break
      timers.delete(next[0])
      now = Math.max(now, next[1].at)
      next[1].run()
      await settle()
    }
    now = until
  }
  const project = async () => {
    const made = await projects.create({ name: 'Shop', glyph: 'cube', hue: 1, repositories: [] })
    assert.ok(made.ok)
    const { id } = made.result.project
    await projects.startChat(id, async () => ({
      ok: true,
      conversation: { workspaceId: 'ws', agentId: 'lead' } as never,
    }))
    return id
  }
  const routine = async (projectId: string, cron = '0 9 * * *', title = 'Review') => {
    const saved = await projects.routines.saveRoutine(projectId, {
      title,
      prompt: 'Check the open pull requests',
      schedule: { cron, timezone: 'UTC' },
    })
    assert.ok(saved.ok, JSON.stringify(saved))
    return saved.result.routine.id
  }
  const listed = () => projects.list().projects[0]!.routines ?? []
  return {
    root,
    projects,
    sent,
    pass,
    project,
    routine,
    listed,
    deleted,
    keepChat: () => (kept = true),
    setBusy: (value: boolean) => (busy = value),
    refuse: (value: { code?: string; message: string }) => (refusal = value),
    sleep: (ms: number) => (now += ms),
  }
}

test('a routine that is due is said in the chat with its name, at its time and no other', async () => {
  const it = await setUp()
  it.projects.routines.start()
  await it.routine(await it.project(), '0 9 * * 1-5')
  await it.pass(59 * MINUTE)
  assert.deepEqual(it.sent, [])
  await it.pass(MINUTE)
  assert.deepEqual(
    it.sent.map(({ message }) => message),
    ['[Routine: Review]\n\nCheck the open pull requests'],
  )
  const [now] = it.listed()
  assert.deepEqual([now!.lastRun, now!.nextAt], [{ at: FRIDAY + HOUR, ok: true }, FRIDAY + 73 * HOUR])
  assert.equal(now!.about, 'Check the open pull requests')
  await it.pass(2 * 24 * HOUR)
  assert.equal(it.sent.length, 1, 'a weekend is no weekday')
})

test('while the agent is busy it waits, and the times that pass meanwhile are one run', async () => {
  const it = await setUp()
  it.projects.routines.start()
  await it.routine(await it.project(), '0 * * * *')
  it.setBusy(true)
  await it.pass(3 * HOUR + 10 * MINUTE)
  assert.deepEqual(it.sent, [])
  assert.deepEqual([it.listed()[0]!.waiting, it.listed()[0]!.nextAt], [true, FRIDAY + 4 * HOUR])
  it.setBusy(false)
  it.projects.chatMoved('ws')
  await it.pass(2_000)
  assert.equal(it.sent.length, 1)
  assert.deepEqual([it.listed()[0]!.waiting, it.listed()[0]!.nextAt], [undefined, FRIDAY + 4 * HOUR])
  // The chat took a message of the person's between the look and the send.
  it.refuse({ code: 'busy', message: 'A turn runs' })
  await it.pass(HOUR)
  assert.equal(it.sent.length, 2)
  assert.equal(it.listed()[0]!.lastRun?.ok, true)
})

test('two that are due at once go one after the other', async () => {
  const it = await setUp()
  it.projects.routines.start()
  const id = await it.project()
  await it.routine(id, '0 9 * * *', 'First')
  await it.routine(id, '0 9 * * *', 'Second')
  await it.pass(HOUR)
  assert.deepEqual(
    it.sent.map(({ message }) => message.split('\n')[0]),
    ['[Routine: First]', '[Routine: Second]'],
  )
})

test('after days asleep it runs once on waking, and after days off once at the start, under the same id', async () => {
  const it = await setUp()
  it.projects.routines.start()
  const routineId = await it.routine(await it.project())
  it.sleep(3 * 24 * HOUR)
  it.projects.routines.wokeUp()
  await settle()
  assert.equal(it.sent.length, 1)
  assert.equal(it.listed()[0]!.nextAt, FRIDAY + 3 * 24 * HOUR + HOUR)
  // It comes due, and the app quits before the chat is free.
  it.setBusy(true)
  await it.pass(2 * HOUR)
  await it.projects.dispose()

  const again = await setUp(it.root, FRIDAY + 10 * 24 * HOUR)
  assert.deepEqual(again.sent, [])
  again.projects.routines.start()
  await settle()
  assert.deepEqual(
    again.sent.map(({ commandId }) => commandId),
    [`routine:${routineId}:${FRIDAY + 3 * 24 * HOUR + HOUR}`],
  )
  assert.equal(again.listed()[0]!.nextAt, FRIDAY + 10 * 24 * HOUR + HOUR)
})

test('across a time change it keeps to the clock on the wall', async () => {
  // Berlin goes from UTC+1 to UTC+2 on Sunday 29 March 2026.
  const it = await setUp(undefined, Date.UTC(2026, 2, 28, 0))
  it.projects.routines.start()
  await it.projects.routines.saveRoutine(await it.project(), {
    title: 'Review',
    prompt: 'Look',
    schedule: { cron: '0 9 * * *', timezone: 'Europe/Berlin' },
  })
  await it.pass(8 * HOUR)
  assert.equal(it.sent.length, 1)
  assert.equal(it.listed()[0]!.nextAt, Date.UTC(2026, 2, 29, 7))
})

test('a pause and a delete hold back even one that waits, and a pause makes nothing up', async () => {
  const it = await setUp()
  it.projects.routines.start()
  const id = await it.project()
  const routineId = await it.routine(id)
  it.setBusy(true)
  await it.pass(HOUR)
  assert.equal((await it.projects.routines.pauseRoutine(id, routineId, true)).ok, true)
  it.setBusy(false)
  await it.pass(48 * HOUR)
  assert.deepEqual([it.sent.length, it.listed()[0]!.nextAt], [0, null])
  await it.projects.routines.pauseRoutine(id, routineId, false)
  assert.equal(it.listed()[0]!.nextAt, FRIDAY + 73 * HOUR)
  it.setBusy(true)
  await it.pass(HOUR)
  assert.equal((await it.projects.routines.deleteRoutine(id, routineId)).ok, true)
  it.setBusy(false)
  await it.pass(48 * HOUR)
  assert.deepEqual([it.sent, it.listed()], [[], []])
  assert.equal((await it.projects.routines.deleteRoutine(id, routineId)).ok, false)
})

test('a pause takes back the time that was due, though it is resumed before the chat is free', async () => {
  const it = await setUp()
  it.projects.routines.start()
  const id = await it.project()
  await it.routine(id, '0 9 * * *', 'First')
  const second = await it.routine(id, '0 9 * * *', 'Second')
  it.setBusy(true)
  await it.pass(HOUR)
  await it.projects.routines.pauseRoutine(id, second, true)
  await it.projects.routines.pauseRoutine(id, second, false)
  it.setBusy(false)
  await it.pass(2 * MINUTE)
  assert.deepEqual(
    it.sent.map(({ message }) => message.split('\n')[0]),
    ['[Routine: First]'],
  )
  assert.deepEqual([it.listed()[1]!.lastRun, it.listed()[1]!.nextAt], [null, FRIDAY + 25 * HOUR])
})

test('one that is moved to a later time while it waits runs at that time only', async () => {
  const it = await setUp()
  it.projects.routines.start()
  const id = await it.project()
  const routineId = await it.routine(id)
  it.setBusy(true)
  await it.pass(HOUR)
  const schedule = { cron: '30 9 * * *', timezone: 'UTC' }
  await it.projects.routines.saveRoutine(id, { id: routineId, title: 'Review', prompt: 'Look', schedule })
  // The new time comes while the chat is still busy, and is not lost with the old one.
  await it.pass(HOUR)
  assert.deepEqual(it.sent, [])
  it.setBusy(false)
  await it.pass(2 * MINUTE)
  assert.deepEqual(
    it.sent.map(({ commandId }) => commandId),
    [`routine:${routineId}:${FRIDAY + 90 * MINUTE}`],
  )
})

test('one that comes due while its project could not be deleted still runs', async () => {
  const it = await setUp()
  it.projects.routines.start()
  const id = await it.project()
  await it.routine(id)
  it.keepChat()
  assert.equal((await it.projects.delete(id)).ok, false)
  await settle()
  assert.equal(it.sent.length, 1)
})

test('one that cannot be said keeps why, and one of a project that lost its chat says so', async () => {
  const it = await setUp()
  it.projects.routines.start()
  await it.routine(await it.project())
  it.refuse({ message: 'The agent did not start' })
  await it.pass(HOUR)
  assert.deepEqual(it.listed()[0]!.lastRun, { at: FRIDAY + HOUR, ok: false, message: 'The agent did not start' })
  it.deleted.add('ws')
  await it.pass(24 * HOUR)
  assert.match(it.listed()[0]!.lastRun?.message ?? '', /no chat/u)
})

test('its agent keeps them with tools, within the limits of every routine, and no thread may', async () => {
  const it = await setUp()
  const id = await it.project()
  const tools = createProjectRoutineTools({ routines: it.projects.routines, projectOf: it.projects.ofChat })
  const call = async (name: string, input: Record<string, unknown>, agentId = 'lead') => {
    const context = { metadata: { kind: 'studio-agent', workspaceId: 'ws', agentId } }
    const answer = (await tools.find((tool) => tool.name === name)!.handler(input, context as never)) as McpToolResult
    return answer.structuredContent as Record<string, any>
  }
  const review = { title: 'Review', prompt: 'Look', cron: '0 9 * * 1-5', timezone: 'Europe/Berlin' }
  const made = await call('routine.save', review)
  assert.equal(made.routine.title, 'Review')
  assert.equal((await call('routine.save', { ...review, cron: '*/2 * * * *' })).error.code, 'invalid_params')
  assert.equal((await call('routine.save', review, 'helper')).error.code, 'not_allowed')
  const later = await call('routine.save', { ...review, id: made.routine.id, cron: '30 10 * * *' })
  assert.deepEqual([later.routine.id, later.routine.cron], [made.routine.id, '30 10 * * *'])
  assert.equal((await call('routine.pause', { id: made.routine.id, paused: true })).routine.paused, true)
  assert.equal((await call('routine.list', {})).routines.length, 1)
  assert.equal((await call('routine.delete', { id: made.routine.id })).deleted, made.routine.id)
  assert.deepEqual(it.listed(), [])
  for (let n = 0; n < 20; n += 1) await it.routine(id, '0 9 * * *', `R${n}`)
  assert.equal((await call('routine.save', review)).error.code, 'invalid_params')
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

test('under a policy that lets nothing run at a set time, a routine is kept and does not run, and none is made up after', async () => {
  const it = await setUp()
  it.projects.routines.start()
  const id = await it.project()
  const due = await it.routine(id, '0 9 * * *')
  await it.projects.dispose()

  schedulesOff(true)
  const held = await setUp(it.root, FRIDAY + 2 * HOUR)
  held.projects.routines.start()
  await held.pass(3 * 24 * HOUR)
  held.projects.routines.wokeUp()
  await settle()
  assert.deepEqual(held.sent, [])
  assert.deepEqual([held.listed()[0]!.id, held.listed()[0]!.nextAt], [due, null])
  const refusal = {
    ok: false,
    error: { code: 'unavailable', message: 'On this machine, Acme doesn’t let agents start work at a set time.' },
  }
  const { routines } = held.projects
  const draft = { title: 'New', prompt: 'x', schedule: { cron: '0 9 * * *', timezone: 'UTC' } }
  assert.deepEqual(await routines.saveRoutine(id, draft), refusal)
  assert.equal((await routines.pauseRoutine(id, due, true)).ok, true)
  assert.deepEqual(await routines.pauseRoutine(id, due, false), refusal)
  await held.projects.dispose()

  schedulesOff(false)
  const after = await setUp(it.root, FRIDAY + 4 * 24 * HOUR + 2 * HOUR)
  after.projects.routines.start()
  assert.equal((await after.projects.routines.pauseRoutine(id, due, false)).ok, true)
  await after.pass(MINUTE)
  assert.deepEqual(after.sent, [], 'the days that passed are not made up')
  await after.pass(24 * HOUR)
  assert.equal(after.sent.length, 1)
})

test('a routine that was not paused runs at its next time once the policy allows it again', async () => {
  const it = await setUp()
  it.projects.routines.start()
  await it.routine(await it.project(), '0 9 * * *')
  await it.projects.dispose()
  schedulesOff(true)
  const held = await setUp(it.root, FRIDAY + 2 * HOUR)
  held.projects.routines.start()
  await settle()
  await held.projects.dispose()
  schedulesOff(false)
  const after = await setUp(it.root, FRIDAY + 2 * 24 * HOUR + 2 * HOUR)
  after.projects.routines.start()
  await after.pass(MINUTE)
  assert.deepEqual(after.sent, [])
  assert.equal(after.listed()[0]!.nextAt, FRIDAY + 3 * 24 * HOUR + HOUR)
})
