import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import { ownChatKey, ownChatView } from '../shared/chat-views.test-helper'
import type { AgentWorktreeCleanupInput, AgentWorktreeCleanupReport } from '../shared/ipc/git'
import type { WorkspaceSyncEvent } from '../shared/workspace-sync'
import {
  AFTER_CHANGE_DELAY_MS,
  AFTER_SETTLE_FOLLOW_UP_MS,
  createAgentWorktreeSweeps,
  FIRST_SWEEP_DELAY_MS,
  PROJECT_TIME_LIMIT_MS,
  SWEEP_INTERVAL_MS,
} from './agent-worktree-sweeps'

afterEach(() => {
  vi.useRealTimers()
})

const CONTAINER = '/Users/dev/.builddog-worktrees/app'

function chat(id: string, folderPath: string, settledAt: number | null = null) {
  return {
    id,
    folderPath,
    worktree: folderPath.startsWith(CONTAINER) ? { branch: `agent/${id}` } : null,
    settledAt,
    agents: {},
    worktreeState: null,
  }
}

function harness(cleanup: (input: AgentWorktreeCleanupInput) => Promise<AgentWorktreeCleanupReport>) {
  const records = {
    workspaces: [chat('a', '/Users/dev/app'), chat('b', '/Users/dev/site')] as ReturnType<typeof chat>[],
    activeChat: null,
    workspaceWindows: [],
    chatViews: [],
  }
  const lines: string[] = []
  const reclaimed: string[] = []
  const sweeps = createAgentWorktreeSweeps({
    records: () => records as never,
    cleanup,
    markReclaimed: (ids) => reclaimed.push(...ids),
    log: (line) => lines.push(line),
  })
  return { records, lines, reclaimed, sweeps }
}

const empty = (input: AgentWorktreeCleanupInput): AgentWorktreeCleanupReport => ({
  repoRoot: input.repoRoot,
  defaultRef: 'origin/main',
  entries: [],
  dryRun: false,
})

/** Let the sweep's awaits run under fake timers. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

test('the server sweeps every project on its own schedule, with no window open, and logs each sweep', async () => {
  vi.useFakeTimers()
  const asked: string[] = []
  const { lines, sweeps } = harness(async (input) => {
    asked.push(input.repoRoot)
    assert.equal(input.ownedOnly, true, 'unattended, only what this profile locked')
    return empty(input)
  })
  sweeps.start()
  await vi.advanceTimersByTimeAsync(FIRST_SWEEP_DELAY_MS)
  assert.deepEqual(asked, ['/Users/dev/app', '/Users/dev/site'])
  assert.match(lines[0], /^sweep started \(after start\): 2 project\(s\)$/)
  assert.ok(lines.some((line) => line === '/Users/dev/app: nothing to do'))
  assert.match(lines.at(-1) ?? '', /^sweep finished in \d+ s$/)

  await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL_MS)
  assert.equal(asked.length, 4, 'and again every six hours')
  sweeps.stop()
  await vi.advanceTimersByTimeAsync(SWEEP_INTERVAL_MS)
  assert.equal(asked.length, 4, 'nothing runs once stopped')
})

test('a failing sweep is logged, the other projects are still swept, and the next sweep still runs', async () => {
  vi.useFakeTimers()
  let fail = true
  const asked: string[] = []
  const { lines, sweeps } = harness(async (input) => {
    asked.push(input.repoRoot)
    if (fail && input.repoRoot === '/Users/dev/app') throw new Error('git worktree list failed')
    return empty(input)
  })
  await sweeps.sweep('test')
  assert.deepEqual(asked, ['/Users/dev/app', '/Users/dev/site'])
  assert.ok(lines.includes('/Users/dev/app: the sweep failed: git worktree list failed'))
  assert.match(lines.at(-1) ?? '', /; 1 project\(s\) failed$/)

  fail = false
  lines.length = 0
  await sweeps.sweep('test')
  assert.deepEqual(asked.slice(2), ['/Users/dev/app', '/Users/dev/site'])
  assert.ok(lines.includes('/Users/dev/app: nothing to do'))
})

test('a project whose cleanup never comes back times out, the others are swept, and the next sweep runs', async () => {
  vi.useFakeTimers()
  const asked: string[] = []
  const abandoned: string[] = []
  const lines: string[] = []
  const sweeps = createAgentWorktreeSweeps({
    records: () =>
      ({
        workspaces: [chat('a', '/Users/dev/app'), chat('b', '/Users/dev/site')],
        activeChat: null,
        workspaceWindows: [],
        chatViews: [],
      }) as never,
    cleanup: (input) => {
      asked.push(input.repoRoot)
      return input.repoRoot === '/Users/dev/app' ? new Promise(() => {}) : Promise.resolve(empty(input))
    },
    abandon: (input) => abandoned.push(input.repoRoot),
    markReclaimed: () => {},
    log: (line) => lines.push(line),
  })
  const first = sweeps.sweep('first')
  await vi.advanceTimersByTimeAsync(PROJECT_TIME_LIMIT_MS)
  await first
  assert.deepEqual(asked, ['/Users/dev/app', '/Users/dev/site'])
  assert.deepEqual(abandoned, ['/Users/dev/app'], 'the hung cleanup is not joined again')
  assert.ok(lines.includes('/Users/dev/app: the sweep failed: it timed out after 10 minutes'))
  assert.match(lines.at(-1) ?? '', /; 1 project\(s\) failed$/)

  const second = sweeps.sweep('second')
  await vi.advanceTimersByTimeAsync(PROJECT_TIME_LIMIT_MS)
  await second
  assert.equal(asked.length, 4, 'the next sweep runs, the hung project asked afresh')
  assert.ok(lines.includes('sweep started (second): 2 project(s)'))
  sweeps.stop()
})

test('a sweep due while the last one runs says so, and runs once that one ends', async () => {
  let finish!: () => void
  let calls = 0
  const { lines, sweeps } = harness(async (input) => {
    calls += 1
    if (calls === 1) await new Promise<void>((resolve) => (finish = resolve))
    return empty(input)
  })
  const first = sweeps.sweep('first')
  await settle()
  await sweeps.sweep('second')
  assert.ok(lines.some((line) => /^sweep \(second\) waits: the one that started .* is still running$/.test(line)))
  finish()
  await first
  await settle()
  assert.ok(lines.includes('sweep started (asked for while the last one ran): 2 project(s)'))
})

test('a settle asks for a sweep in a minute and again after the idle hour; a removed agent in a minute', async () => {
  vi.useFakeTimers()
  let sweeps_ = 0
  const { sweeps } = harness(async (input) => {
    sweeps_ += 1
    return empty(input)
  })
  const settled = {
    type: 'workspace.fields_updated',
    payload: { workspaceId: 'a', patch: { settledAt: 1 } },
  } as unknown as WorkspaceSyncEvent
  sweeps.onEvent(settled)
  await vi.advanceTimersByTimeAsync(AFTER_CHANGE_DELAY_MS)
  assert.equal(sweeps_, 2, 'one sweep, over both projects')
  await vi.advanceTimersByTimeAsync(AFTER_SETTLE_FOLLOW_UP_MS - AFTER_CHANGE_DELAY_MS)
  assert.equal(sweeps_, 4, 'and again once the idle hour is up')

  sweeps.onEvent({
    type: 'workspace.agents_updated',
    payload: { workspaceId: 'a', agentId: 'x', patch: null },
  } as unknown as WorkspaceSyncEvent)
  await vi.advanceTimersByTimeAsync(AFTER_CHANGE_DELAY_MS)
  assert.equal(sweeps_, 6)
  // Waking a chat is not a reason to sweep.
  sweeps.onEvent({
    type: 'workspace.fields_updated',
    payload: { workspaceId: 'a', patch: { settledAt: null } },
  } as unknown as WorkspaceSyncEvent)
  await vi.advanceTimersByTimeAsync(2 * AFTER_SETTLE_FOLLOW_UP_MS)
  assert.equal(sweeps_, 6)
  sweeps.stop()
})

test('a settled chat whose folder a sweep gave back is marked; one a window shows is never offered', async () => {
  const offered: AgentWorktreeCleanupInput[] = []
  const { records, reclaimed, sweeps } = harness(async (input) => {
    offered.push(input)
    return {
      ...empty(input),
      entries: [{ path: `${CONTAINER}/rested`, branch: 'agent/rested', verdict: 'returned' }],
    }
  })
  records.workspaces = [chat('rested', `${CONTAINER}/rested`, 1), chat('reading', `${CONTAINER}/reading`, 1)]
  Object.assign(records, { chatViews: [ownChatView('reading')], activeChat: ownChatKey('reading') })
  await sweeps.sweep('test')
  assert.equal(offered.length, 1)
  assert.equal(offered[0].protectedPaths.includes(`${CONTAINER}/rested`), false)
  assert.deepEqual(reclaimed, ['rested'])
})

test('a cleanup an agent asks for skips the idle period, leaves other worktrees alone, and answers per project', async () => {
  const asked: Array<Parameters<Parameters<typeof createAgentWorktreeSweeps>[0]['cleanup']>[0]> = []
  const { lines, sweeps } = harness(async (input) => {
    asked.push(input)
    if (input.repoRoot === '/Users/dev/site') throw new Error('git worktree list failed')
    return { ...empty(input), dryRun: input.dryRun === true }
  })

  const all = await sweeps.cleanUp({ dryRun: true })
  assert.deepEqual(all.projects, ['/Users/dev/app', '/Users/dev/site'])
  assert.deepEqual(
    asked.map((input) => [
      input.repoRoot,
      input.dryRun,
      input.nothingInProgress,
      input.agentWorktreesOnly,
      input.ownedOnly,
    ]),
    [
      ['/Users/dev/app', true, true, true, true],
      ['/Users/dev/site', true, true, true, true],
    ],
  )
  assert.deepEqual(all.results, [
    {
      repoRoot: '/Users/dev/app',
      report: { ...empty({ repoRoot: '/Users/dev/app', protectedPaths: [] }), dryRun: true },
    },
    { repoRoot: '/Users/dev/site', error: 'git worktree list failed' },
  ])
  assert.ok(lines.includes('cleanup asked for by an agent (dry run): 2 project(s)'))

  // Scoped to one project, named however its path is spelled.
  asked.length = 0
  const one = await sweeps.cleanUp({ repoRoot: '/Users/dev/app/', dryRun: false })
  assert.deepEqual(
    asked.map((input) => [input.repoRoot, input.dryRun]),
    [['/Users/dev/app', false]],
  )
  assert.equal(one.results.length, 1)

  // A project that neither a chat nor a pool names is not swept, and the answer says which are.
  asked.length = 0
  const none = await sweeps.cleanUp({ repoRoot: '/Users/dev/elsewhere', dryRun: false })
  assert.deepEqual(asked, [])
  assert.deepEqual(none, { projects: ['/Users/dev/app', '/Users/dev/site'], results: [] })
})

test('a cleanup an agent asks for covers the pools of projects that no chat mentions any more', async () => {
  const asked: string[] = []
  const sweeps = createAgentWorktreeSweeps({
    records: () =>
      ({ workspaces: [chat('a', '/Users/dev/app')], activeChat: null, workspaceWindows: [], chatViews: [] }) as never,
    cleanup: async (input) => {
      asked.push(input.repoRoot)
      return empty(input)
    },
    poolProjects: async () => ['/Users/dev/app/', '/Users/dev/old'],
    markReclaimed: () => {},
    log: () => {},
  })
  const answer = await sweeps.cleanUp({ dryRun: false })
  assert.deepEqual(answer.projects, ['/Users/dev/app', '/Users/dev/old'], 'each project once')
  assert.deepEqual(asked, ['/Users/dev/app', '/Users/dev/old'])
  asked.length = 0
  await sweeps.cleanUp({ repoRoot: '/Users/dev/old', dryRun: true })
  assert.deepEqual(asked, ['/Users/dev/old'])
  // The scheduled sweep stays with the projects on record.
  asked.length = 0
  await sweeps.sweep('test')
  assert.deepEqual(asked, ['/Users/dev/app'])
})

test('a settled chat keeps its worktree while what is on screen is not known, and while a desktop shows it', async () => {
  const folder = `${CONTAINER}/rested`
  let shown: ReadonlySet<string> | null = null
  const kept: boolean[] = []
  const sweeps = createAgentWorktreeSweeps({
    records: () =>
      ({
        workspaces: [chat('a', '/Users/dev/app'), chat('rested', folder, 5)],
        activeChat: null,
        workspaceWindows: [],
        chatViews: [],
      }) as never,
    shown: () => shown,
    cleanup: async (input) => {
      kept.push(input.protectedPaths.includes(folder))
      return empty(input)
    },
    markReclaimed: () => {},
    log: () => {},
  })
  await sweeps.sweep('not known')
  shown = new Set(['rested'])
  await sweeps.sweep('shown on a desktop')
  shown = new Set()
  await sweeps.sweep('on no screen')
  assert.deepEqual(kept, [true, true, false])
})
