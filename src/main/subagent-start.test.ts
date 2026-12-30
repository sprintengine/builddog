import { expect, test, vi } from 'vitest'

import type { AgentState } from '../shared/agent-state'
import type { ConversationSessionSummary } from '../shared/conversation-runtime'
import type { ConversationLaunchRequest } from './conversation-launch-service'
import { createSubagentStarter, taskLineOf, type SubagentStarterDeps, type SubagentsElsewhere } from './subagent-start'

const parent = { workspaceId: 'ws', agentId: 'lead' }
const start = (prompt: string) => ({ cli: 'codex', prompt, startedBy: { kind: 'nobody' as const } })
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A project's agent that may run two at once, over a record that a restart would find again. */
function setUp(
  options: {
    agents?: Record<string, AgentState>
    launch?: (request: ConversationLaunchRequest) => unknown
    elsewhere?: Pick<SubagentsElsewhere, 'launch' | 'away'>
    sendTask?: SubagentStarterDeps['sendTask']
  } = {},
) {
  const agents = options.agents ?? { lead: { name: 'Lead' } as AgentState }
  const launched: ConversationLaunchRequest[] = []
  const told: string[] = []
  const sent: string[] = []
  const linked: string[] = []
  const rested: string[] = []
  let clock = 0
  const end = (agentId: string, status: 'completed' | 'failed' | 'stopped', error?: string) => {
    const { subagentQueued: _waited, ...agent } = agents[agentId]!
    agents[agentId] = { ...agent, subagentEnd: { at: clock, status, ...(error ? { error } : {}) } } as AgentState
  }
  const deps: SubagentStarterDeps = {
    launch: (async (request: ConversationLaunchRequest) => {
      launched.push(request)
      const refused = await options.launch?.(request)
      if (refused) return refused
      const agentId = request.agentId ?? `agent-${launched.length}`
      const { subagentQueued: _waited, ...was } = agents[agentId] ?? ({} as AgentState)
      agents[agentId] = { ...was, name: request.name, subagentOf: request.subagentOf } as AgentState
      return { ok: true, agentId, sessionId: `s-${agentId}`, name: request.name }
    }) as unknown as SubagentStarterDeps['launch'],
    agentsOf: () => agents,
    workspaceIds: () => ['ws'],
    session: () => ({ status: 'active', phase: 'running', turnStartedAt: 1 }) as ConversationSessionSummary,
    writeAgent: ({ agentId }, change) => {
      const next = { ...agents[agentId], ...change } as AgentState
      if (!next.subagentQueued) delete next.subagentQueued
      agents[agentId] = next
      return { ok: true }
    },
    maxRunning: () => 2,
    linkLaunchedAgent: ({ child }) => (linked.push(child.agentId), { linked: true }),
    subagents: {
      fail: ({ agentId }, error) => end(agentId, 'failed', error),
      beginRound: ({ agentId }, task) => {
        const { subagentEnd, subagentQueued: _waited, ...agent } = agents[agentId]!
        if (!subagentEnd) return null
        const round = { n: 2, startedAt: clock, ...(task ? { task } : {}) }
        agents[agentId] = { ...agent, subagentRound: round } as AgentState
        return round
      },
    },
    reportFailed: ({ agentId }, message) => told.push(`${agentId}: ${message}`),
    sendTask: options.sendTask ?? (async (_chat, message) => (sent.push(message), { ok: true })),
    rest: async (sessionId) => rested.push(sessionId),
    ...(options.elsewhere
      ? {
          elsewhere: {
            ...options.elsewhere,
            has: ({ agentId }) => agentId in agents,
            launch: async (chat) => {
              const made = await options.elsewhere!.launch(chat)
              if (made.ok) delete agents[chat.agentId]?.subagentQueued
              return made
            },
            fail: ({ agentId }, message) => (end(agentId, 'failed', message), told.push(`${agentId}: ${message}`)),
            drop: ({ agentId }) => void delete agents[agentId],
          } satisfies SubagentsElsewhere,
        }
      : {}),
    now: () => (clock += 1),
  }
  const starter = createSubagentStarter(deps)
  const add = (name: string) => {
    const one = { parent, name, taskLine: `Do ${name}`, start: start(`Do ${name}`) }
    return starter.mustWait(parent) ? Promise.resolve(starter.wait(one)) : starter.start(one)
  }
  const there = (name: string) => ({
    parent,
    name,
    taskLine: `Do ${name}`,
    start: { ...start(`Do ${name}`), elsewhere: { environmentId: 'env-build', machine: 'build-box' } },
  })
  return { agents, launched, told, sent, linked, rested, starter, add, end, there }
}

test('the ones past the limit wait on the record, and start in turn under the id they were listed by', async () => {
  const { agents, launched, linked, starter, add, end } = setUp()
  await add('one')
  await add('two')
  const three = await add('three')
  const four = await add('four')
  if (!three.ok || !four.ok) throw new Error('A place in the queue was refused.')
  expect(agents[three.agentId]).toMatchObject({
    name: 'three',
    subagentOf: { agentId: 'lead', task: 'Do three' },
    subagentQueued: { start: { prompt: 'Do three' } },
  })
  expect(linked).toContain(three.agentId)

  starter.pump('ws')
  await settled()
  expect(launched).toHaveLength(2)

  end('agent-1', 'completed')
  starter.pump('ws')
  // Asked again while the first of them still starts, as each change of the record does.
  starter.pump('ws')
  await settled()
  expect(launched.map((request) => request.name)).toEqual(['one', 'two', 'three'])
  expect(launched[2]!.agentId).toBe(three.agentId)
  expect(agents[three.agentId]?.subagentQueued).toBeUndefined()
  expect(agents[four.agentId]?.subagentQueued).toBeDefined()
})

test('the ones that waited when the app quit start in the next run', async () => {
  const first = setUp()
  await first.add('one')
  await first.add('two')
  await first.add('three')
  first.end('agent-1', 'completed')
  const next = setUp({ agents: first.agents })
  next.starter.pumpAll()
  await settled()
  expect(next.launched.map((request) => request.name)).toEqual(['three'])
})

test('one that cannot start is failed and its parent told, and the next one takes its place', async () => {
  const { agents, launched, told, starter, add, end } = setUp({
    launch: (request) => request.name === 'three' && { ok: false, code: 'launch_failed', message: 'No such model.' },
  })
  await add('one')
  await add('two')
  const three = await add('three')
  await add('four')
  end('agent-1', 'completed')
  starter.pump('ws')
  await settled()
  await settled()
  const id = three.ok ? three.agentId : ''
  expect(agents[id]?.subagentEnd).toMatchObject({ status: 'failed', error: 'No such model.' })
  expect(told).toEqual([`${id}: No such model.`])
  expect(launched.map((request) => request.name)).toEqual(['one', 'two', 'three', 'four'])
})

test('the next task of one that has ended waits its turn too, and goes to the same chat', async () => {
  const { agents, launched, sent, starter, add, end } = setUp()
  await add('one')
  end('agent-1', 'completed')
  await add('two')
  await add('three')
  expect(starter.waitToResume({ workspaceId: 'ws', agentId: 'agent-1' }, 'Now the refunds')).toBe(true)
  starter.pump('ws')
  await settled()
  expect(sent).toEqual([])
  end('agent-2', 'completed')
  starter.pump('ws')
  await settled()
  expect(sent).toEqual(['Now the refunds'])
  expect(launched).toHaveLength(3)
  expect(agents['agent-1']).toMatchObject({ subagentRound: { n: 2, task: 'Now the refunds' } })
  expect(agents['agent-1']?.subagentQueued).toBeUndefined()
})

test('a worktree that nobody asked for falls back to the folder, and one asked for by name is refused', async () => {
  let nothingToCut = true
  const launch = vi.fn((request: ConversationLaunchRequest) =>
    request.newWorktree
      ? { ok: false, code: 'worktree_unavailable', message: 'No worktree.', ...(nothingToCut ? { nothingToCut } : {}) }
      : null,
  )
  const { starter } = setUp({ launch })
  const one = { parent, name: 'one', taskLine: 'x', start: { ...start('x'), folder: '/w/api', worktree: true } }
  expect(await starter.start(one)).toMatchObject({ ok: false, code: 'worktree_unavailable' })
  expect(await starter.start({ ...one, start: { ...one.start, worktreeOptional: true } })).toMatchObject({ ok: true })
  expect(launch.mock.lastCall![0]).toMatchObject({ worktreePath: '/w/api' })
  expect(launch.mock.calls[1]![0]).toMatchObject({ newWorktree: true, worktreeOf: '/w/api' })
  // With a repository there, sharing the folder would put threads in each other's way.
  nothingToCut = false
  expect(await starter.start({ ...one, start: { ...one.start, worktreeOptional: true } })).toMatchObject({
    ok: false,
    message: 'No worktree.',
  })
})

test('a task is called by its first line that says anything', () => {
  expect(taskLineOf('\n\n  Fix the tax\nand more')).toBe('Fix the tax')
})

test('a new one does not go before the ones that wait, though a place has just come free', async () => {
  const { starter, add, end } = setUp()
  await add('one')
  await add('two')
  await add('three')
  expect(starter.mustWait(parent)).toBe(true)
  end('agent-1', 'completed')
  expect(starter.running(parent)).toBe(1)
  expect(starter.mustWait(parent)).toBe(true)
  starter.pump('ws')
  await settled()
  end('agent-2', 'completed')
  expect(starter.mustWait(parent)).toBe(false)
})

test('one that waited behind starts that failed without a trace starts by itself', async () => {
  let refuse: () => void = () => undefined
  const refused = new Promise<void>((resolve) => (refuse = resolve))
  const { launched, starter, add } = setUp({
    launch: (request) =>
      request.name === 'three'
        ? null
        : refused.then(() => ({ ok: false, code: 'worktree_unavailable', message: 'The disk is full.' })),
  })
  const first = [add('one'), add('two')]
  const three = await add('three')
  expect(three.ok && starter.mustWait(parent)).toBe(true)
  refuse()
  await Promise.all(first)
  await settled()
  expect(launched.map((request) => request.name)).toEqual(['one', 'two', 'three'])
})

test('one that is stopped while it is being started is not failed, told of or left running', async () => {
  let go: () => void = () => undefined
  const { agents, told, rested, starter, add, end } = setUp({
    launch: (request) =>
      request.name === 'three' &&
      new Promise(
        (resolve) => (go = () => resolve({ ok: true, agentId: request.agentId, sessionId: 's3', name: 'three' })),
      ),
  })
  await add('one')
  await add('two')
  const three = await add('three')
  const id = three.ok ? three.agentId : ''
  end('agent-1', 'completed')
  starter.pump('ws')
  await settled()
  end(id, 'stopped')
  go()
  await settled()
  expect(agents[id]?.subagentEnd).toMatchObject({ status: 'stopped' })
  expect(told).toEqual([])
  expect(rested).toEqual(['s3'])
})

test('one on another machine is listed before its chat is made there, under the id that its call answers', async () => {
  const made: string[] = []
  const h = setUp({
    elsewhere: { away: () => false, launch: async ({ agentId }) => (made.push(agentId), { ok: true }) },
  })
  const one = await h.starter.start(h.there('one'))
  if (!one.ok) throw new Error(one.message)
  expect(made).toEqual([one.agentId])
  expect(h.agents[one.agentId]).toMatchObject({ name: 'one', subagentOf: { agentId: 'lead' } })
  expect(h.linked).toEqual([one.agentId])
  expect(h.launched).toEqual([])
})

test('one that its machine refuses was never there, and the next one takes its place', async () => {
  const refusal = { ok: false as const, code: 'unknown_cli', message: 'build-box: Codex is not there.' }
  const h = setUp({ elsewhere: { away: () => false, launch: async () => refusal } })
  expect(await h.starter.start(h.there('one'))).toEqual(refusal)
  expect(Object.keys(h.agents)).toEqual(['lead'])
  expect(h.told).toEqual([])
})

test('a start that takes long there answers, and what it comes to is told later', async () => {
  vi.useFakeTimers()
  try {
    let answer = (_: Awaited<ReturnType<SubagentsElsewhere['launch']>>): void => undefined
    const h = setUp({ elsewhere: { away: () => false, launch: () => new Promise((resolve) => (answer = resolve)) } })
    const starting = h.starter.start(h.there('one'))
    await vi.advanceTimersByTimeAsync(20_000)
    const one = await starting
    if (!one.ok) throw new Error(one.message)
    answer({ ok: false, code: 'repository_missing', message: "Couldn't clone storefront on build-box." })
    await vi.advanceTimersByTimeAsync(0)
    expect(h.told).toEqual([`${one.agentId}: Couldn't clone storefront on build-box.`])
  } finally {
    vi.useRealTimers()
  }
})

test('one whose machine is away holds no place, and one that waits for it is passed over', async () => {
  const away = new Set<string>()
  const made: string[] = []
  const h = setUp({
    elsewhere: {
      away: ({ agentId }) => away.has(agentId),
      launch: async ({ agentId }) => {
        if (away.has(agentId)) return { ok: false, code: 'unavailable', message: 'It is away.', away: true }
        made.push(agentId)
        return { ok: true }
      },
    },
  })
  const one = await h.starter.start(h.there('one'))
  if (!one.ok) throw new Error(one.message)
  await h.add('two')
  const far = h.starter.wait(h.there('three'))
  const near = await h.add('four')
  if (!far.ok || !near.ok) throw new Error('A place in the queue was refused.')
  // The first one's machine goes, and with it the machine that the third waits for.
  away.add(one.agentId)
  away.add(far.agentId)
  h.starter.pump('ws')
  await settled()
  expect(h.agents[far.agentId]!.subagentQueued).toBeDefined()
  expect(h.agents[near.agentId]!.subagentQueued).toBeUndefined()
  // It is back, and the third goes as soon as there is a place.
  away.clear()
  h.end(near.agentId, 'completed')
  h.end(one.agentId, 'completed')
  h.starter.pump('ws')
  await settled()
  expect(made).toEqual([one.agentId, far.agentId])
  expect(h.told).toEqual([])
})

test('a next task that is refused is told to the parent once, whether it waited or not', async () => {
  let ranFirst = false
  const h = setUp({
    sendTask: async ({ agentId }) => {
      // A turn that ran says itself how it ended.
      if (ranFirst) h.end(agentId, 'failed', 'The turn failed.')
      return { ok: false, message: 'This chat runs looser than that.' }
    },
  })
  const one = await h.add('one')
  if (!one.ok) throw new Error(one.message)
  h.end(one.agentId, 'completed')
  expect(h.starter.resume({ workspaceId: 'ws', agentId: one.agentId }, 'More', { kind: 'nobody' })).not.toBeNull()
  await settled()
  expect(h.told).toEqual([`${one.agentId}: This chat runs looser than that.`])

  h.end(one.agentId, 'completed')
  h.starter.waitToResume({ workspaceId: 'ws', agentId: one.agentId }, 'More')
  h.starter.pump('ws')
  await settled()
  expect(h.told).toHaveLength(2)

  ranFirst = true
  h.end(one.agentId, 'completed')
  h.starter.resume({ workspaceId: 'ws', agentId: one.agentId }, 'More', { kind: 'nobody' })
  await settled()
  expect(h.told).toHaveLength(2)
})
