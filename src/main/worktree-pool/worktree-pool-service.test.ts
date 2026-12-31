import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { access, appendFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, beforeEach, test } from 'vitest'

import { cleanupAgentWorktrees } from '../agent-worktree-cleanup'
import { createAgentWorktreeSweeps } from '../agent-worktree-sweeps'
import { lockAgentWorktree, setAgentWorktreeLockProfile } from '../agent-worktree-lock'
import { createGitWorktree, removeGitWorktree, restoreGitWorktree } from '../git'
import { listGitWorktrees } from '../git-worktree-list'
import { installWorktreePool } from './active-pool'
import { createChatFolderGuard } from './chat-folder-guard'
import { createDependencyInstaller, DEPENDENCY_INSTALL_RECORD, installDependencyInstaller } from './dependency-install'
import { databaseWith, testDatabaseAt } from '../../../tests/studio-database'
import { acquireInstanceLock, createPoolStore, POOL_RECORD_VERSION, poolIdFor, type PoolRecord } from './pool-store'
import { agentLeaseKey } from '../../shared/ipc/worktree-pool'
import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import { packWork, unpackWork } from '../../server/chat-transfer/transfer-git'
import { bindGatewayConversation } from '../../server/tools/client-tool-gateway'
import { defaultSlotGitRunner, parseSlotStatus, type SlotGitRunner } from './slot-git'
import type { MeasureDiskUsage } from './disk-usage'
import { createWorktreeInventory } from './worktree-inventory'
import { createWorktreePoolService, type PoolChat } from './worktree-pool-service'
import { createWorktreePoolTools } from './worktree-pool-tools'
import {
  createWorktreeLeases,
  worktreeLeases,
  type WorktreeBlocked,
  type WorktreeBusy,
  type WorktreeHold,
  type WorktreeLeases,
} from '../worktree-leases'

const execFileAsync = promisify(execFile)
const identity = {
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'dev@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
}
const saved: Record<string, string | undefined> = {}

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...identity },
  })
  return stdout.trim()
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

let scratch = ''
let caseDir = ''
let origin = ''
let repo = ''
let container = ''
/** The pool store of the data folder `dataDir`: its records in that folder's test database. */
const poolStoreAt = (dataDir: string) => createPoolStore({ dataDir, database: testDatabaseAt(dataDir) })

/** A pool's record as `dataDir`'s database holds it. */
async function storedPoolRecord(dataDir: string, poolId: string): Promise<PoolRecord> {
  const row = await testDatabaseAt(dataDir).get<{ body: string }>('SELECT body FROM pool_records WHERE pool_id = ?', [
    poolId,
  ])
  assert.ok(row, `pool ${poolId} has a record`)
  return JSON.parse(row.body) as PoolRecord
}

/** Put a pool's record in `dataDir`'s database, as a crash would have left it. */
async function storePoolRecord(dataDir: string, record: PoolRecord): Promise<void> {
  await testDatabaseAt(dataDir).run('UPDATE pool_records SET body = ? WHERE pool_id = ?', [
    JSON.stringify(record),
    record.poolId,
  ])
}

let userData = ''
let caseNumber = 0

const HOUR = 60 * 60_000

const GB = 1024 ** 3

/** A stand-in for `du`: every tree measures `bytes`, or what `sizes` says for its path. */
function fakeMeasure(bytes: number, sizes: Map<string, number> = new Map()) {
  return async (path: string) => ({
    bytes: sizes.get(path) ?? bytes,
    measuredAt: Date.now(),
    parts: [{ name: 'node_modules', bytes: sizes.get(path) ?? bytes }],
  })
}

function makeService(
  options: {
    live?: string[]
    now?: () => number
    instanceId?: string
    measure?: MeasureDiskUsage
    git?: SlotGitRunner
    fetchBackoffMs?: number
    userData?: string
    branchPrefix?: string
    recorded?: Array<[string, string]>
    /** The chats on record, as server/core/studio-worktree-pool.ts reads them off the registry; left out, unknown. */
    chats?: PoolChat[]
    /** The holds on worktree paths; a fresh set unless given, so no case meets another's. */
    leases?: WorktreeLeases
    /** Fails the next record write while it answers true, as a full disk would. */
    failWrite?: () => boolean
    /** Holds every record write while it answers true, as a stalled volume would. */
    stallWrite?: () => boolean
  } = {},
) {
  const live = options.live ?? []
  /** Where a chat's session works now (a turn, a live child); also live, as `liveWorkPaths` has them. */
  const sessions: string[] = []
  /** The agents whose own terminal is open. */
  const terminalAgents: Array<{ workspaceId: string; agentId: string }> = []
  /** Paths the pool said it gave back while their chat or agent still exists. */
  const givenBack: string[] = []
  /** The same, with the branch each is kept on and the branch its lease was on. */
  const givenBackOn: Array<{ path: string; branch: string; leaseBranch: string }> = []
  const chats = options.chats
  const clock = { offset: 0 }
  const prefix = options.branchPrefix
  const store = poolStoreAt(options.userData ?? userData)
  const failWrite = options.failWrite
  const stallWrite = options.stallWrite
  const service = createWorktreePoolService({
    store:
      failWrite || stallWrite
        ? {
            ...store,
            write: async (record) => {
              if (failWrite?.()) throw new Error('ENOSPC: no space left on device')
              if (stallWrite?.()) await new Promise(() => {})
              return store.write(record)
            },
          }
        : store,
    ...(options.git ? { git: options.git } : {}),
    ...(options.fetchBackoffMs !== undefined ? { fetchBackoffMs: options.fetchBackoffMs } : {}),
    livePaths: () => [...live, ...sessions],
    liveSessionPaths: () => sessions,
    liveTerminalAgents: () => terminalAgents,
    leases: options.leases ?? createWorktreeLeases(),
    ...(chats ? { chats: () => chats } : {}),
    onGivenBack: ({ path, branch, leaseBranch }) => {
      givenBack.push(path)
      givenBackOn.push({ path, branch, leaseBranch })
    },
    log: process.env.POOL_TEST_LOG ? (line) => console.log(line) : () => {},
    timers: false,
    fetchFreshMs: 0,
    now: options.now ?? (() => Date.now() + clock.offset),
    instanceId: options.instanceId,
    measure: options.measure ?? fakeMeasure(GB),
    ...(prefix !== undefined ? { branchPrefix: () => prefix } : {}),
    branchLedger: {
      record: async (repoRoot: string, branch: string) => {
        options.recorded?.push([repoRoot, branch])
      },
    },
  })
  return { service, live, sessions, terminalAgents, givenBack, givenBackOn, chats, clock }
}

type Harness = ReturnType<typeof makeService>

async function snapshot(harness: Harness) {
  const value = await harness.service.snapshot(repo)
  assert.ok(value, 'the repository has a pool')
  return value
}

async function slotAt(harness: Harness, slotId: string) {
  const found = (await snapshot(harness)).slots.find((slot) => slot.id === slotId)
  assert.ok(found, `slot ${slotId} exists`)
  return found
}

async function lease(harness: Harness, name: string, extra: { agentId?: string } = {}) {
  const result = await harness.service.lease({ repoRoot: repo, name, owner: `agent-${name}`, ...extra })
  assert.equal(result.ok, true, result.ok ? '' : `${result.reason}: ${result.message}`)
  return result as Extract<typeof result, { ok: true }>
}

/** Return every slot nothing protects, with the clock past the unclaimed-lease window. */
async function returnAll(harness: Harness, protectedPaths: string[] = []) {
  harness.clock.offset += 2 * HOUR
  return harness.service.returnUnused({ repoRoot: repo, protectedPaths, agentIds: new Set() })
}

async function pushToOrigin(file: string, content: string): Promise<string> {
  const seed = join(caseDir, 'pusher')
  if (!(await exists(seed))) await git(caseDir, 'clone', '-q', origin, seed)
  await git(seed, 'pull', '-q', 'origin', 'main')
  await mkdir(dirname(join(seed, file)), { recursive: true })
  await writeFile(join(seed, file), content)
  await git(seed, 'add', '.')
  await git(seed, 'commit', '-q', '-m', `edit ${file}`)
  await git(seed, 'push', '-q', 'origin', 'HEAD:main')
  return git(seed, 'rev-parse', 'HEAD')
}

async function lockReason(path: string): Promise<string | null> {
  const listed = await git(repo, 'worktree', 'list', '--porcelain')
  let current: string | null = null
  for (const line of listed.split('\n')) {
    if (line.startsWith('worktree ')) current = line.slice('worktree '.length)
    else if (current && (await realpath(current).catch(() => current)) === (await realpath(path).catch(() => path))) {
      if (line === 'locked' || line.startsWith('locked ')) return line.slice('locked'.length).trim()
    }
  }
  return null
}

beforeAll(async () => {
  for (const [key, value] of Object.entries(identity)) {
    saved[key] = process.env[key]
    process.env[key] = value
  }
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'builddog-worktree-pool-')))
})

afterAll(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  installWorktreePool(null)
  setAgentWorktreeLockProfile(null)
  if (scratch) await rm(scratch, { recursive: true, force: true })
})

// Every case gets its own repository, origin and profile, so no case can lean
// on another's slots.
beforeEach(async () => {
  caseNumber += 1
  caseDir = join(scratch, `case-${caseNumber}`)
  await mkdir(caseDir, { recursive: true })
  origin = join(caseDir, 'origin.git')
  const seed = join(caseDir, 'seed')
  await mkdir(seed, { recursive: true })
  await git(seed, 'init', '-q', '-b', 'main')
  await writeFile(join(seed, 'README.md'), '# app\n')
  await writeFile(join(seed, '.gitignore'), 'node_modules/\n.env\n')
  await git(seed, 'add', '.')
  await git(seed, 'commit', '-q', '-m', 'init')
  await git(caseDir, 'clone', '-q', '--bare', seed, origin)
  repo = join(caseDir, 'app')
  await git(caseDir, 'clone', '-q', origin, repo)
  container = join(caseDir, '.builddog-worktrees', 'app')
  userData = join(caseDir, 'user-data')
  setAgentWorktreeLockProfile(userData)
  installWorktreePool(null)
})

test('a first lease makes a slot on the freshly fetched default branch, whatever the checkout is on', async () => {
  // The person's checkout is on a feature branch with a commit of its own.
  await git(repo, 'switch', '-q', '-c', 'feature/local')
  await writeFile(join(repo, 'local.txt'), 'local\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-q', '-m', 'local work')
  // Origin moved since the clone; only a fetch at lease time sees it.
  const pushed = await pushToOrigin('upstream.txt', 'new\n')

  const harness = makeService()
  const leased = await lease(harness, 'fix-login')
  assert.equal(leased.created, true)
  assert.equal(leased.branch, 'agent/fix-login')
  assert.equal(leased.baseRef, 'origin/main')
  assert.equal(leased.baseSha, pushed)
  assert.match(leased.path, /\.builddog-worktrees[\\/]app[\\/]app-01$/)
  assert.equal(await git(leased.path, 'rev-parse', 'HEAD'), pushed)
  assert.equal(await git(leased.path, 'branch', '--show-current'), 'agent/fix-login')
  assert.equal(await exists(join(leased.path, 'local.txt')), false, 'nothing of the checkout’s branch')
  assert.match((await lockReason(leased.path)) ?? '', /^agent agent-fix-login \(BuildDog profile /)
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased')
})

test('a branch named agent refuses the lease up front, saying so, and makes no slot', async () => {
  await git(repo, 'branch', 'agent')
  const harness = makeService()
  const leased = await harness.service.lease({ repoRoot: repo, name: 'fix-login', owner: 'agent-fix-login' })
  assert.equal(leased.ok, false)
  assert.equal(leased.ok ? null : leased.reason, 'branch-exists')
  assert.match(leased.ok ? '' : leased.message, /A branch named “agent” in this repository blocks/)
  assert.equal(await exists(join(container, 'app-01')), false, 'no slot was made for a lease that cannot finish')
})

test('a lease by name goes on the person’s branch prefix', async () => {
  const harness = makeService({ branchPrefix: 'jane/wip' })
  const leased = await lease(harness, 'fix-login')
  assert.equal(leased.branch, 'jane/wip/fix-login')
  assert.equal(await git(leased.path, 'branch', '--show-current'), 'jane/wip/fix-login')
})

test('a lease writes its branch down as one Studio made', async () => {
  const recorded: Array<[string, string]> = []
  const harness = makeService({ branchPrefix: 'feat', recorded })
  const leased = await lease(harness, 'fix-login')
  assert.deepEqual(recorded, [[leased.repoRoot, 'feat/fix-login']])
})

test('with no prefix, a lease by name goes on the name alone', async () => {
  const harness = makeService({ branchPrefix: '' })
  const leased = await lease(harness, 'fix-login')
  assert.equal(leased.branch, 'fix-login')
})

test('a lease that names its branch is put on that branch, whatever the prefix', async () => {
  const harness = makeService({ branchPrefix: 'feat' })
  const leased = await harness.service.lease({ repoRoot: repo, name: 'agent/fix-login', branch: 'agent/fix-login' })
  assert.ok(leased.ok, leased.ok ? '' : leased.message)
  assert.equal(leased.branch, 'agent/fix-login')
})

test('a branch named like the first part of the prefix refuses the lease up front, naming it', async () => {
  await git(repo, 'branch', 'jane')
  const harness = makeService({ branchPrefix: 'jane/wip' })
  const leased = await harness.service.lease({ repoRoot: repo, name: 'fix-login', owner: 'agent-fix-login' })
  assert.equal(leased.ok ? null : leased.reason, 'branch-exists')
  assert.match(
    leased.ok ? '' : leased.message,
    /A branch named “jane” in this repository blocks BuildDog’s jane\/… branches/,
  )
  assert.equal(await exists(join(container, 'app-01')), false, 'no slot was made for a lease that cannot finish')
})

test('a prefix named after the repository’s remote refuses the lease up front, and makes no slot', async () => {
  const harness = makeService({ branchPrefix: 'Origin' })
  const leased = await harness.service.lease({ repoRoot: repo, name: 'main', owner: 'agent-main' })
  assert.equal(leased.ok ? null : leased.reason, 'invalid-name')
  assert.match(leased.ok ? '' : leased.message, /would clash with this repository’s remote “origin”/u)
  assert.equal(await exists(join(container, 'app-01')), false, 'no slot was made for a lease that cannot finish')
})

/** A runner whose fetch and `worktree add` each take `delayMs` longer, logging when each starts and ends. */
function slowRunner(delayMs: number, events: string[]): SlotGitRunner {
  const slow = (name: string) => (cwd: string, args: string[], options?: Parameters<SlotGitRunner>[2]) =>
    (async () => {
      events.push(`${name} start`)
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
      const result = await defaultSlotGitRunner(cwd, args, options)
      events.push(`${name} end`)
      return result
    })()
  return (cwd, args, options) => {
    if (args[0] === 'fetch') return slow('fetch')(cwd, args, options)
    if (args.includes('worktree') && args.includes('add')) return slow('add')(cwd, args, options)
    return defaultSlotGitRunner(cwd, args, options)
  }
}

test('a lease makes its slot while the base is fetched, not after', async () => {
  const pushed = await pushToOrigin('upstream.txt', 'new\n')
  const events: string[] = []
  const harness = makeService({ git: slowRunner(400, events) })
  const leased = await lease(harness, 'overlapped')
  // The add began before the fetch ended: the two ran side by side.
  assert.ok(events.indexOf('add start') < events.indexOf('fetch end'), events.join(', '))
  // And the fork is still the freshly fetched default branch: the slot made at
  // the stale local ref was moved on to it.
  assert.equal(leased.baseSha, pushed)
  assert.equal(await git(leased.path, 'rev-parse', 'HEAD'), pushed)
  assert.equal(await git(leased.path, 'status', '--porcelain'), '')
  if (process.env.POOL_TEST_LOG) console.log(`overlapped lease: ${leased.elapsedMs} ms (each step +400 ms)`)
})

test('a reused slot is reset while the base is fetched, then moved on when the fetch moved the ref', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await returnAll(harness)
  const pushed = await pushToOrigin('later.txt', 'later\n')
  const second = await lease(harness, 'second')
  assert.equal(second.created, false)
  assert.equal(second.path, first.path)
  assert.equal(second.baseSha, pushed)
  assert.equal(await git(second.path, 'rev-parse', 'HEAD'), pushed)
  assert.equal(await readFile(join(second.path, 'later.txt'), 'utf8'), 'later\n')
  assert.equal(await git(second.path, 'status', '--porcelain'), '')
})

test('a slot is made and reset with parallel checkout, at the repository’s own checkout.workers', async () => {
  await git(repo, 'config', 'checkout.workers', '3')
  const checkouts: string[][] = []
  const recording: SlotGitRunner = (cwd, args, options) => {
    if (args.includes('read-tree') || (args.includes('worktree') && args.includes('add'))) checkouts.push(args)
    return defaultSlotGitRunner(cwd, args, options)
  }
  const harness = makeService({ git: recording })
  await lease(harness, 'first')
  await returnAll(harness)
  await pushToOrigin('later.txt', 'later\n')
  await lease(harness, 'second')
  assert.deepEqual(
    checkouts.map((args) => args.slice(0, 3)),
    [
      ['-c', 'checkout.workers=3', 'worktree'],
      ['-c', 'checkout.workers=3', 'read-tree'],
    ],
  )
})

test('two leases at once get two different slots', async () => {
  const harness = makeService()
  const [a, b] = await Promise.all([lease(harness, 'one'), lease(harness, 'two')])
  assert.notEqual(a.path, b.path)
  assert.deepEqual(
    (await snapshot(harness)).slots.map((slot) => slot.state),
    ['leased', 'leased'],
  )
})

test('a clean return detaches and unlocks, keeps the branch and the ignored files, and the next lease reuses it', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  // The agent installs, commits, and the launch writes its MCP config in.
  await mkdir(join(first.path, 'node_modules', 'left-pad'), { recursive: true })
  await writeFile(join(first.path, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1\n')
  await writeFile(join(first.path, 'work.txt'), 'done\n')
  await git(first.path, 'add', 'work.txt')
  await git(first.path, 'commit', '-q', '-m', 'work')
  await writeFile(join(first.path, '.mcp.json'), '{"mcpServers":{}}\n')

  const swept = await returnAll(harness)
  assert.deepEqual(
    swept.map((entry) => entry.verdict),
    ['returned'],
  )
  const slot = await slotAt(harness, 'app-01')
  assert.equal(slot.state, 'idle')
  assert.equal(await git(first.path, 'branch', '--show-current'), '', 'detached')
  assert.equal(await lockReason(first.path), null, 'unlocked')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/first'), 'the agent’s branch is kept')
  assert.equal(await exists(join(first.path, '.mcp.json')), false, 'the last agent’s MCP config is gone')

  const moved = await pushToOrigin('later.txt', 'later\n')
  const second = await lease(harness, 'second')
  assert.equal(second.created, false, 'reused')
  assert.equal(second.path, first.path)
  assert.equal(await git(second.path, 'rev-parse', 'HEAD'), moved, 'reset to the new origin/main')
  assert.equal(await exists(join(second.path, 'work.txt')), false, 'the last agent’s tracked work is not here')
  assert.equal(
    await readFile(join(second.path, 'node_modules', 'left-pad', 'index.js'), 'utf8'),
    'module.exports = 1\n',
    'installed dependencies survive',
  )
})

test('a lease nobody has been seen using is left alone for an hour; one seen in use is returned once it is not', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'chat')
  // Not recorded yet (a new chat makes its worktree before its workspace).
  let swept = await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds: new Set() })
  assert.deepEqual(
    swept.map((entry) => entry.verdict),
    ['unclaimed'],
  )
  // Recorded: the chat's folder is the slot.
  swept = await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [leased.path], agentIds: new Set() })
  assert.deepEqual(
    swept.map((entry) => entry.verdict),
    ['in-use'],
  )
  // The chat is deleted: returned at once, no hour to wait.
  swept = await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds: new Set() })
  assert.deepEqual(
    swept.map((entry) => entry.verdict),
    ['returned'],
  )
})

test('the server’s own sweep gives back stale leases nobody uses, with no window open', async () => {
  const harness = makeService()
  // Two chats leased a slot each, then went without ever being recorded in it.
  const first = await lease(harness, 'first')
  const second = await lease(harness, 'second')
  harness.clock.offset += 2 * HOUR
  const lines: string[] = []
  const sweeps = createAgentWorktreeSweeps({
    // The registry: one chat on the project's own checkout, and no window.
    records: () => ({
      workspaces: [
        {
          id: 'main',
          folderPath: repo,
          worktree: null,
          agents: {},
          worktreeState: { containerPath: null, entries: {}, updatedAt: null },
          settledAt: null,
        },
      ],
      activeChat: null,
      workspaceWindows: [],
      chatViews: [],
    }),
    cleanup: (input) =>
      cleanupAgentWorktrees(input, {
        pool: harness.service,
        livePaths: () => [],
        now: () => Date.now() + harness.clock.offset,
        log: () => {},
      }),
    markReclaimed: () => {},
    log: (line) => lines.push(line),
  })
  await sweeps.sweep('test')
  const slots = (await snapshot(harness)).slots
  assert.deepEqual(
    slots.filter((slot) => slot.state === 'leased').map((slot) => slot.path),
    [],
    'no lease is left',
  )
  assert.ok(slots.some((slot) => slot.path === first.path && slot.state === 'idle'))
  assert.ok(slots.some((slot) => slot.path === second.path && slot.state === 'idle'))
  assert.ok(
    lines.some((line) => line.startsWith(`${repo}: 2 returned`)),
    lines.join('\n'),
  )
})

test('a lease given back by the window that took it is returned at once, with no hour to wait', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'closed-chat')
  const released = await harness.service.action({ kind: 'release', leaseId: leased.leaseId })
  assert.deepEqual(released, { ok: true, message: 'Done. BuildDog can use this worktree again.' })
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
  assert.equal(await lockReason(leased.path), null, 'unlocked')
  // A plain release keeps the branch: a chat brought back later needs it.
  assert.notEqual(await git(repo, 'branch', '--list', leased.branch), '', 'its branch is kept')
  assert.deepEqual(await harness.service.action({ kind: 'release', leaseId: leased.leaseId }), {
    ok: false,
    message: 'BuildDog can’t find that worktree.',
  })
})

test('a lease given back as unused takes its empty branch with it', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'worktree-off')
  const released = await harness.service.action({ kind: 'release', leaseId: leased.leaseId, unused: true })
  assert.deepEqual(released, { ok: true, message: 'Done. BuildDog can use this worktree again.' })
  assert.equal(await git(repo, 'branch', '--list', leased.branch), '', 'its unused branch is deleted')
})

test('a lease nobody has worked in catches up to origin/main as it is now', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'typing')
  const pushed = await pushToOrigin('later.txt', 'pushed while the person typed\n')
  const caught = await harness.service.action({ kind: 'catch-up', leaseId: leased.leaseId })
  assert.equal(caught.ok, true, caught.message ?? '')
  assert.equal(await git(leased.path, 'rev-parse', 'HEAD'), pushed, 'on the commit origin has now')
  assert.equal(await git(leased.path, 'branch', '--show-current'), leased.branch, 'still on its own branch')
  assert.equal(await git(leased.path, 'status', '--porcelain'), '', 'and clean')
  assert.equal((await slotAt(harness, leased.slotId)).baseSha, pushed, 'the slot records its new base')

  const again = await harness.service.action({ kind: 'catch-up', leaseId: leased.leaseId })
  assert.deepEqual(again, { ok: true, message: null }, 'already current: nothing moves')
})

test('a lease someone has worked in is never moved by a catch-up', async () => {
  const harness = makeService()
  const edited = await lease(harness, 'edited')
  const committed = await lease(harness, 'committed')
  await writeFile(join(edited.path, 'README.md'), '# edited\n')
  await writeFile(join(committed.path, 'mine.txt'), 'work\n')
  await git(committed.path, 'add', '.')
  await git(committed.path, 'commit', '-q', '-m', 'work of its own')
  const own = await git(committed.path, 'rev-parse', 'HEAD')
  await pushToOrigin('later.txt', 'pushed meanwhile\n')

  for (const leased of [edited, committed]) {
    const caught = await harness.service.action({ kind: 'catch-up', leaseId: leased.leaseId })
    assert.deepEqual(caught, { ok: true, message: 'Left as it is, because work has started in it.' })
  }
  assert.equal(await git(edited.path, 'rev-parse', 'HEAD'), edited.baseSha, 'the edited one stays at its base')
  assert.equal(await readFile(join(edited.path, 'README.md'), 'utf8'), '# edited\n', 'with its edit')
  assert.equal(await git(committed.path, 'rev-parse', 'HEAD'), own, 'the committed one keeps its commit')
  assert.deepEqual(await harness.service.action({ kind: 'catch-up', leaseId: 'no-such-lease' }), {
    ok: false,
    message: 'BuildDog can’t find that worktree.',
  })
})

test('a dirty return is held and locked, untouched until a person stashes', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'dirty')
  await writeFile(join(leased.path, 'README.md'), '# edited\n')
  await writeFile(join(leased.path, 'notes.txt'), 'untracked\n')

  const swept = await returnAll(harness)
  assert.equal(swept[0]?.verdict, 'held')
  const held = await slotAt(harness, 'app-01')
  assert.equal(held.state, 'held')
  assert.equal(held.held?.reason, 'dirty')
  assert.equal(held.held?.branch, 'agent/dirty')
  assert.equal(await lockReason(leased.path), 'held: dirty')
  assert.equal(await readFile(join(leased.path, 'README.md'), 'utf8'), '# edited\n')

  // A held slot is never leased.
  const next = await lease(harness, 'next')
  assert.notEqual(next.path, leased.path)

  const stashed = await harness.service.action({ kind: 'held', repoRoot: repo, slotId: 'app-01', action: 'stash' })
  assert.equal(stashed.ok, true)
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
  assert.match(await git(repo, 'stash', 'list'), /worktree pool app-01/)
})

test('discard aborts and cleans a held slot; keep takes it out of the pool for good', async () => {
  const harness = makeService()
  const a = await lease(harness, 'a')
  const b = await lease(harness, 'b')
  await writeFile(join(a.path, 'README.md'), '# a\n')
  await writeFile(join(b.path, 'README.md'), '# b\n')
  await returnAll(harness)

  const discarded = await harness.service.action({ kind: 'held', repoRoot: repo, slotId: 'app-01', action: 'discard' })
  assert.equal(discarded.ok, true)
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
  assert.equal(await readFile(join(a.path, 'README.md'), 'utf8'), '# app\n')

  const kept = await harness.service.action({ kind: 'held', repoRoot: repo, slotId: 'app-02', action: 'keep' })
  assert.equal(kept.ok, true)
  assert.equal(
    (await snapshot(harness)).slots.some((slot) => slot.id === 'app-02'),
    false,
  )
  assert.equal(await readFile(join(b.path, 'README.md'), 'utf8'), '# b\n', 'kept as it is')
  // A new pool over the same records never adopts it back.
  await harness.service.shutdown()
  const restarted = makeService()
  const third = await lease(restarted, 'c')
  assert.notEqual(third.path, b.path)
})

test('a return waits while a terminal is inside, and a merge in progress holds the slot', async () => {
  const live: string[] = []
  const harness = makeService({ live })
  const leased = await lease(harness, 'busy')
  live.push(join(leased.path, 'src'))
  let swept = await returnAll(harness)
  assert.equal(swept[0]?.verdict, 'in-use')
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased')
  // A terminal that opens in it between the sweep's look and the return itself.
  live.push(leased.path)
  assert.equal(await harness.service.release(leased.leaseId), 'postponed')
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased')

  live.length = 0
  await writeFile(join(leased.path, '.git-merge-marker'), '')
  const gitDir = await git(leased.path, 'rev-parse', '--absolute-git-dir')
  await writeFile(join(gitDir, 'MERGE_HEAD'), `${await git(leased.path, 'rev-parse', 'HEAD')}\n`)
  await rm(join(leased.path, '.git-merge-marker'))
  swept = await returnAll(harness)
  assert.equal(swept[0]?.verdict, 'held')
  assert.equal((await slotAt(harness, 'app-01')).held?.reason, 'operation')
})

function exclusive(result: WorktreeHold | WorktreeBlocked): WorktreeHold {
  assert.ok('release' in result, 'blockedBy' in result ? `blocked by ${result.blockedBy[0]?.reason}` : '')
  return result
}

function held(result: WorktreeHold | WorktreeBusy): WorktreeHold {
  assert.ok(!('busy' in result), 'busy' in result ? result.busy : '')
  return result
}

/** Whether `pending` has settled once everything already queued has run. */
/**
 * Resolves once an acquire with `reason` is waiting at `path`. An acquire
 * first resolves the path on disk, so it is not waiting the moment it is
 * asked: under load that took longer than any fixed pause, and a test that
 * looked after one found nothing waiting yet. This waits for the state itself,
 * yielding to I/O between looks, with no clock.
 */
async function waitingAt(leases: WorktreeLeases, path: string, reason: string): Promise<void> {
  while (!(await leases.holders(path)).some((holder) => holder.waiting && holder.reason === reason)) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

async function settled(pending: Promise<unknown>): Promise<boolean> {
  let done = false
  void pending.then(() => (done = true))
  await new Promise((resolve) => setTimeout(resolve, 20))
  return done
}

test('a turn starting in a slot when its return begins postpones the return before anything is read or written', async () => {
  const leases = createWorktreeLeases()
  const calls: Array<{ cwd: string; args: string[] }> = []
  const runner: SlotGitRunner = async (cwd, args, options) => {
    calls.push({ cwd, args })
    return defaultSlotGitRunner(cwd, args, options)
  }
  const writes = { count: 0 }
  const harness = makeService({ git: runner, leases, failWrite: () => (writes.count++, false) })
  const leased = await lease(harness, 'starting')
  // Between its hold and its activeTurnId: on no live list yet.
  const turn = held(await leases.acquireShared(leased.path, { reason: 'an agent is starting work in it' }))
  calls.length = 0
  writes.count = 0
  assert.equal(await harness.service.release(leased.leaseId), 'postponed')
  assert.deepEqual(
    calls.filter((call) => call.cwd === leased.path),
    [],
    'no git ran in the slot',
  )
  assert.equal(writes.count, 0, 'the record was not touched')
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased')
  assert.equal(await git(leased.path, 'branch', '--show-current'), 'agent/starting')
  turn.release()
  assert.equal(await harness.service.release(leased.leaseId), 'returned', 'once the turn is live elsewhere or gone')
})

test('a return is held up only by holds it conflicts with, and skips a slot the pool’s own step holds', async () => {
  const leases = createWorktreeLeases()
  const harness = makeService({ leases })
  const first = await lease(harness, 'first')
  // A terminal starting in the container is not in the slot.
  const around = held(await leases.acquireShared(container, { reason: 'a terminal is starting in it' }))
  assert.equal(await harness.service.release(first.leaseId), 'returned')
  around.release()

  const second = await lease(harness, 'second')
  const pools = exclusive(
    await leases.tryExclusive(second.path, 'BuildDog is removing this worktree', { owner: 'worktree-pool' }),
  )
  assert.equal(await harness.service.release(second.leaseId), 'busy', 'the pool’s own step decides')
  pools.release()
  const removing = exclusive(await leases.tryExclusive(second.path, 'this worktree is being removed'))
  assert.equal(await harness.service.release(second.leaseId), 'postponed', 'anyone else’s: asked again later')
  removing.release()
})

test('a record that cannot be written while a step marks its slot leaves neither the path held nor the slot busy', async () => {
  const leases = createWorktreeLeases()
  let failing = false
  const harness = makeService({ leases, failWrite: () => failing })
  const leased = await lease(harness, 'disk')
  await writeFile(join(leased.path, 'README.md'), '# edited\n')
  assert.equal((await returnAll(harness))[0]?.verdict, 'held')
  failing = true
  await assert.rejects(
    harness.service.action({ kind: 'held', repoRoot: repo, slotId: 'app-01', action: 'stash' }),
    /ENOSPC/,
  )
  failing = false
  assert.deepEqual(await leases.holders(leased.path), [], 'the held action gave its hold up')
  const stashed = await harness.service.action({ kind: 'held', repoRoot: repo, slotId: 'app-01', action: 'stash' })
  assert.equal(stashed.ok, true, stashed.message ?? 'and its busy mark')

  failing = true
  await assert.rejects(harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' }), /ENOSPC/)
  failing = false
  assert.deepEqual(await leases.holders(leased.path), [], 'the eviction gave its hold up')
  // Recovery reads an `evicting` slot as a removal to finish; asked again, it is.
  const evicted = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  assert.equal(evicted.ok, true, evicted.message ?? 'and its busy mark')
})

test('removing a slot that is not ready to reuse says so, whatever holds its path', async () => {
  const leases = createWorktreeLeases()
  const harness = makeService({ leases })
  const leased = await lease(harness, 'leased')
  const turn = held(await leases.acquireShared(leased.path, { reason: 'an agent is starting work in it' }))
  const refused = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  assert.deepEqual(refused, { ok: false, message: 'Only a worktree that is ready to reuse can be removed.' })
  turn.release()
})

test('a catch-up waits for a removal under way, then runs', async () => {
  const leases = createWorktreeLeases()
  const harness = makeService({ leases })
  const leased = await lease(harness, 'catching')
  const removing = exclusive(await leases.tryExclusive(leased.path, 'this worktree is being removed'))
  const catching = harness.service.catchUp(leased.leaseId)
  await waitingAt(leases, leased.path, 'updating this worktree')
  assert.equal(await settled(catching), false, 'waits')
  assert.deepEqual(
    (await leases.holders(leased.path)).map(({ reason, waiting }) => ({ reason, waiting })),
    [
      { reason: 'this worktree is being removed', waiting: false },
      { reason: 'updating this worktree', waiting: true },
    ],
  )
  removing.release()
  assert.equal((await catching).kind, 'current')
  assert.deepEqual(await leases.holders(leased.path), [])
})

test('the Worktree manager’s removal is refused while a chat or terminal starts in the worktree, naming it', async () => {
  const byHand = join(caseDir, 'by-hand-starting')
  await git(repo, 'worktree', 'add', '-q', '-b', 'feature/by-hand-starting', byHand, 'origin/main')
  const starting = held(
    await worktreeLeases.acquireShared(join(byHand, 'src'), { reason: 'a terminal is starting in it' }),
  )
  const refused = await removeGitWorktree({ repoRoot: repo, path: byHand })
  assert.deepEqual(refused, {
    ok: false,
    message: 'This worktree is busy (a terminal is starting in it). Try again in a moment.',
  })
  assert.equal(await exists(byHand), true)
  starting.release()
  assert.equal((await removeGitWorktree({ repoRoot: repo, path: byHand })).ok, true)
  assert.equal(await exists(byHand), false)
})

test('a turn that goes live while its slot is being returned postpones the return: no detach, its branch stays', async () => {
  const calls: string[][] = []
  let goesLiveAt: string | null = null
  const sessions: string[] = []
  // The turn's session shows up among the live folders between the return's
  // first look and its git steps, as one that started without a send does.
  const runner: SlotGitRunner = async (cwd, args, options) => {
    calls.push(args)
    if (goesLiveAt !== null && cwd === goesLiveAt && args[0] === 'status') {
      sessions.push(goesLiveAt)
      goesLiveAt = null
    }
    return defaultSlotGitRunner(cwd, args, options)
  }
  const harness = makeService({ git: runner, live: sessions })
  const leased = await lease(harness, 'racing')
  goesLiveAt = leased.path
  calls.length = 0
  assert.equal(await harness.service.release(leased.leaseId), 'postponed')
  assert.equal(goesLiveAt, null, 'the session went live during the return')
  const after = await slotAt(harness, 'app-01')
  assert.equal(after.state, 'leased', 'still the chat’s')
  assert.equal(after.lease?.leaseId, leased.leaseId)
  assert.equal(await git(leased.path, 'branch', '--show-current'), 'agent/racing', 'not detached')
  assert.equal(
    calls.some((args) => args[0] === 'switch'),
    false,
    'no switch --detach ran',
  )
  assert.match((await lockReason(leased.path)) ?? '', /agent/, 'still locked for its agent')
})

test('a turn or terminal starting in a slot keeps every step that would change it off until it is live', async () => {
  const leases = createWorktreeLeases()
  const harness = makeService({ leases })
  const leased = await lease(harness, 'starting')
  const starting = held(
    await leases.acquireShared(join(leased.path, 'src'), { reason: 'a terminal is starting in it' }),
  )
  assert.equal(await harness.service.release(leased.leaseId), 'postponed', 'release')
  const swept = await returnAll(harness)
  assert.equal(swept[0]?.verdict, 'postponed', 'the sweep')
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased', 'nothing was written')
  starting.release()
  assert.equal((await returnAll(harness))[0]?.verdict, 'returned')

  const opening = held(await leases.acquireShared(leased.path, { reason: 'a terminal is starting in it' }))
  const evicted = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  assert.equal(evicted.ok, false, 'eviction')
  assert.match(evicted.message ?? '', /busy \(a terminal is starting in it\)/, 'names what holds it')
  const cleared = await harness.service.action({ kind: 'clear-ignored', repoRoot: repo, slotId: 'app-01' })
  assert.equal(cleared.ok, false, 'clearing')
  assert.match(cleared.message ?? '', /busy \(a terminal is starting in it\)/)
  const next = await lease(harness, 'next')
  assert.notEqual(next.path, leased.path, 'reuse passes it over')
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
  opening.release()

  await writeFile(join(next.path, 'README.md'), '# edited\n')
  assert.equal((await returnAll(harness)).find((entry) => entry.path === next.path)?.verdict, 'held')
  const stashing = held(await leases.acquireShared(next.path, { reason: 'an agent is starting work in it' }))
  const stashed = await harness.service.action({ kind: 'held', repoRoot: repo, slotId: 'app-02', action: 'stash' })
  assert.equal(stashed.ok, false, 'a held slot’s action')
  assert.match(stashed.message ?? '', /busy \(an agent is starting work in it\)/)
  assert.equal(await readFile(join(next.path, 'README.md'), 'utf8'), '# edited\n', 'its work is untouched')
  stashing.release()
  assert.deepEqual(await leases.holders(container), [], 'every hold given up')
})

test('a turn or terminal starting while its slot is returned or removed waits for that, then goes on', async () => {
  const leases = createWorktreeLeases()
  /** Stops the next `git status` in `path` until the returned function is called. */
  let pause: { path: string; reached: () => void; gate: Promise<void> } | null = null
  const pauseAtStatus = (path: string): { reached: Promise<void>; resume: () => void } => {
    let reached!: () => void
    let resume!: () => void
    const atStatus = new Promise<void>((resolve) => (reached = resolve))
    pause = { path, reached, gate: new Promise<void>((resolve) => (resume = resolve)) }
    return { reached: atStatus, resume }
  }
  const runner: SlotGitRunner = async (cwd, args, options) => {
    const paused = pause
    if (paused && cwd === paused.path && args[0] === 'status') {
      pause = null
      paused.reached()
      await paused.gate
    }
    return defaultSlotGitRunner(cwd, args, options)
  }
  const harness = makeService({ git: runner, leases })
  const leased = await lease(harness, 'waited')

  let paused = pauseAtStatus(leased.path)
  const returning = harness.service.release(leased.leaseId)
  await paused.reached
  const turn = leases.acquireShared(leased.path, { reason: 'an agent is starting work in it' })
  await waitingAt(leases, leased.path, 'an agent is starting work in it')
  assert.equal(await settled(turn), false, 'the turn waits while the return is in git')
  assert.ok('blockedBy' in (await leases.tryExclusive(leased.path, 'BuildDog is cleaning up this worktree')))
  paused.resume()
  assert.equal(await returning, 'returned')
  const started = held(await turn)
  // The chat-folder guard asks next, and brings the chat's branch back.
  assert.equal(harness.service.awaitsChat(leased.path, 'agent/waited'), true)
  started.release()

  paused = pauseAtStatus(leased.path)
  const evicting = harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  await paused.reached
  const terminal = leases.acquireShared(join(leased.path, 'src'), { reason: 'a terminal is starting in it' })
  await waitingAt(leases, join(leased.path, 'src'), 'a terminal is starting in it')
  assert.equal(await settled(terminal), false, 'the terminal waits while the slot is removed')
  paused.resume()
  assert.equal((await evicting).ok, true)
  held(await terminal).release()
  assert.equal(await exists(leased.path), false, 'removed before the terminal started')
})

test('a lease passes over an idle slot a terminal sits in and makes a new one', async () => {
  const live: string[] = []
  const harness = makeService({ live })
  const first = await lease(harness, 'first')
  await returnAll(harness)
  live.push(first.path)
  const second = await lease(harness, 'second')
  assert.notEqual(second.path, first.path)
  assert.equal(second.created, true)
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle', 'left as it was')
})

test('a chat or terminal reached through a symlink still keeps its idle slot from being reset', async () => {
  const live: string[] = []
  const harness = makeService({ live })
  const first = await lease(harness, 'first')
  await returnAll(harness)
  // The container opened through a link, as a chat that recorded `~/code/…` would.
  const link = join(caseDir, 'linked-worktrees')
  await symlink(container, link)
  live.push(join(link, basename(first.path), 'src'))
  const second = await lease(harness, 'second')
  assert.notEqual(second.path, first.path)
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle', 'left as it was')
})

test('a detached HEAD holding commits no ref reaches gets a branch before the slot is reused', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'detach')
  await git(leased.path, 'switch', '-q', '--detach')
  await writeFile(join(leased.path, 'orphan.txt'), 'orphan\n')
  await git(leased.path, 'add', '.')
  await git(leased.path, 'commit', '-q', '-m', 'orphan')
  const orphan = await git(leased.path, 'rev-parse', 'HEAD')
  await returnAll(harness)
  const rescued = await git(repo, 'branch', '--list', 'agent/detach-rescued-*', '--format=%(objectname)')
  assert.equal(rescued, orphan)
})

test('an idle slot someone edited is held at the next lease, which gets a new slot', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await returnAll(harness)
  await writeFile(join(first.path, 'README.md'), '# someone was here\n')
  const second = await lease(harness, 'second')
  assert.notEqual(second.path, first.path)
  const slot = await slotAt(harness, 'app-01')
  assert.equal(slot.state, 'held')
  assert.equal(slot.held?.reason, 'dirty')
  assert.equal(await readFile(join(first.path, 'README.md'), 'utf8'), '# someone was here\n')
})

test('removing an idle slot holding commits no branch has holds it instead', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await returnAll(harness)
  // Someone commits on the idle slot's detached HEAD.
  await writeFile(join(first.path, 'stray.txt'), 'stray\n')
  await git(first.path, 'add', '.')
  await git(first.path, 'commit', '-q', '-m', 'stray')
  const evicted = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  assert.equal(evicted.ok, false)
  assert.equal(await exists(first.path), true, 'the commit’s worktree is still on disk')
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')
})

/**
 * Gives origin a submodule from a local `file://` remote, which git refuses to
 * clone unless allowed: allowed until the returned function puts the
 * environment back.
 */
async function addSubmoduleToOrigin(): Promise<() => void> {
  const keys = ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0'] as const
  const before = keys.map((key) => process.env[key])
  process.env.GIT_CONFIG_COUNT = '1'
  process.env.GIT_CONFIG_KEY_0 = 'protocol.file.allow'
  process.env.GIT_CONFIG_VALUE_0 = 'always'
  const restore = () =>
    keys.forEach((key, index) => {
      if (before[index] === undefined) delete process.env[key]
      else process.env[key] = before[index]
    })
  const libSeed = join(caseDir, 'lib-seed')
  await mkdir(libSeed, { recursive: true })
  await git(libSeed, 'init', '-q', '-b', 'main')
  await writeFile(join(libSeed, 'lib.txt'), 'lib\n')
  await git(libSeed, 'add', '.')
  await git(libSeed, 'commit', '-q', '-m', 'lib')
  const libOrigin = join(caseDir, 'lib.git')
  await git(caseDir, 'clone', '-q', '--bare', libSeed, libOrigin)
  const pusher = join(caseDir, 'pusher')
  if (!(await exists(pusher))) await git(caseDir, 'clone', '-q', origin, pusher)
  await git(pusher, 'pull', '-q', 'origin', 'main')
  await git(pusher, 'submodule', 'add', '-q', `file://${libOrigin}`, 'lib')
  await git(pusher, 'commit', '-q', '-m', 'add lib')
  await git(pusher, 'push', '-q', 'origin', 'HEAD:main')
  return restore
}

test('removing an idle slot with a checked-out submodule removes it', async () => {
  const restore = await addSubmoduleToOrigin()
  try {
    const harness = makeService()
    const first = await lease(harness, 'first')
    assert.equal(await exists(join(first.path, 'lib', 'lib.txt')), true, 'the lease checked the submodule out')
    await returnAll(harness)
    const removed = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
    assert.equal(removed.ok, true, removed.message ?? '')
    assert.equal(await exists(first.path), false)
  } finally {
    restore()
  }
})

test('removing an idle slot whose submodule holds a branch no remote has holds it instead', async () => {
  const restore = await addSubmoduleToOrigin()
  try {
    const harness = makeService()
    const first = await lease(harness, 'first')
    await returnAll(harness)
    // Someone commits on a branch in the idle slot's submodule and switches
    // back, so the slot's own status reads clean.
    const lib = join(first.path, 'lib')
    await git(lib, 'switch', '-q', '-c', 'local-only')
    await writeFile(join(lib, 'lib.txt'), 'work\n')
    await git(lib, 'commit', '-q', '-am', 'local work')
    await git(lib, 'switch', '-q', '--detach', 'origin/main')
    assert.equal(await git(first.path, 'status', '--porcelain'), '')

    const evicted = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
    assert.equal(evicted.ok, false)
    assert.match(evicted.message ?? '', /submodules have work that isn’t saved anywhere else/)
    assert.equal(await git(lib, 'show', 'local-only:lib.txt'), 'work', 'the commit is still there')
    const slot = await slotAt(harness, 'app-01')
    assert.equal(slot.state, 'held')
    assert.equal(slot.held?.reason, 'dirty')
  } finally {
    restore()
  }
})

test('removing an idle slot with edits hidden from git status holds it instead', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await returnAll(harness)
  // Someone marks a tracked file skip-worktree in the idle slot and edits it.
  await git(first.path, 'update-index', '--skip-worktree', 'README.md')
  await writeFile(join(first.path, 'README.md'), 'local only\n')
  const evicted = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  assert.equal(evicted.ok, false)
  assert.equal(await readFile(join(first.path, 'README.md'), 'utf8'), 'local only\n', 'the edit is still on disk')
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')
})

test('an idle slot’s ignored files are the pool’s: they never keep it from being removed', async () => {
  // Test and build output no rule knows, and an `.env` the agent wrote: a
  // lease would hand every one of them to the next agent as it is.
  await appendFile(join(repo, '.git', 'info', 'exclude'), '.e2e/\npublic/weather/\n')
  const harness = makeService()
  const first = await lease(harness, 'first')
  const second = await lease(harness, 'second')
  for (const leased of [first, second]) {
    await mkdir(join(leased.path, '.e2e', 'run-1'), { recursive: true })
    await writeFile(join(leased.path, '.e2e', 'run-1', 'trace.zip'), 'x\n')
    await mkdir(join(leased.path, 'public', 'weather'), { recursive: true })
    await writeFile(join(leased.path, 'public', 'weather', 'tiles.json'), '{}\n')
    await writeFile(join(leased.path, '.env'), 'TOKEN=edited\n')
  }
  await returnAll(harness)

  const removed = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  assert.equal(removed.ok, true, removed.ok ? '' : removed.message)
  assert.equal(await exists(first.path), false)
  // The idle limit takes them too: the pool shrinks to what it keeps.
  await harness.service.updateSettings({ keepIdle: 0 })
  assert.equal(await exists(second.path), false)
  assert.deepEqual((await snapshot(harness)).slots, [])
})

test('an idle slot holding only what tools rebuild (a virtualenv, logs, caches) is removed', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await writeFile(join(repo, '.git', 'info', 'exclude'), 'venv/\n*.log\n.eslintcache\n__pycache__/\n')
  await mkdir(join(first.path, 'venv', 'bin'), { recursive: true })
  await writeFile(join(first.path, 'venv', 'bin', 'python'), 'x\n')
  await writeFile(join(first.path, 'npm-debug.log'), 'x\n')
  await writeFile(join(first.path, '.eslintcache'), '{}\n')
  await mkdir(join(first.path, '__pycache__'), { recursive: true })
  await writeFile(join(first.path, '__pycache__', 'app.cpython-312.pyc'), 'x')
  await returnAll(harness)
  const removed = await harness.service.action({ kind: 'evict', repoRoot: repo, slotId: 'app-01' })
  assert.equal(removed.ok, true, removed.message ?? '')
  assert.equal(await exists(first.path), false)
})

test('what the app and the agent CLIs wrote, and a linked node_modules, do not keep an idle slot', async () => {
  await appendFile(join(repo, '.git', 'info', 'exclude'), '.agents/\n.claude/\n.opencode/\nnode_modules\n')
  const harness = makeService()
  const first = await lease(harness, 'first')
  // A skill the app installed, what OpenCode installs for itself, an empty
  // folder a CLI made, and dependencies linked in.
  const skill = join(first.path, '.agents', 'skills', 'design-system')
  await mkdir(skill, { recursive: true })
  await writeFile(join(skill, 'SKILL.md'), '# design system\n')
  await writeFile(join(skill, '.builddog-skill.json'), '{}\n')
  await mkdir(join(first.path, '.opencode', 'node_modules', 'plugin'), { recursive: true })
  await writeFile(join(first.path, '.opencode', 'package.json'), '{}\n')
  await mkdir(join(first.path, '.claude'), { recursive: true })
  const shared = join(caseDir, 'shared-node-modules')
  await mkdir(join(shared, 'left-pad'), { recursive: true })
  await symlink(shared, join(first.path, 'node_modules'))
  await returnAll(harness)
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')

  await harness.service.updateSettings({ keepIdle: 0 })
  assert.equal(await exists(first.path), false)
  assert.equal(await exists(join(shared, 'left-pad')), true, 'the linked folder itself is untouched')
})

test('a skill folder the app did not install goes with its idle slot, as every ignored file does', async () => {
  await appendFile(join(repo, '.git', 'info', 'exclude'), '.claude/\n')
  const harness = makeService()
  const first = await lease(harness, 'first')
  await mkdir(join(first.path, '.claude', 'skills', 'mine'), { recursive: true })
  await writeFile(join(first.path, '.claude', 'skills', 'mine', 'SKILL.md'), '# my own skill\n')
  await returnAll(harness)
  await harness.service.updateSettings({ keepIdle: 0 })
  assert.equal(await exists(first.path), false)
})

test('an ignored file where the new base adds a tracked one holds the slot rather than being overwritten', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await returnAll(harness)
  await writeFile(join(first.path, '.env'), 'SECRET=mine\n')
  // The default branch now tracks `.env` (and stops ignoring it).
  const seed = join(caseDir, 'pusher')
  await git(caseDir, 'clone', '-q', origin, seed)
  await writeFile(join(seed, '.gitignore'), 'node_modules/\n')
  await writeFile(join(seed, '.env'), 'SECRET=example\n')
  await git(seed, 'add', '.')
  await git(seed, 'commit', '-q', '-m', 'track .env')
  await git(seed, 'push', '-q', 'origin', 'HEAD:main')

  const second = await lease(harness, 'second')
  assert.notEqual(second.path, first.path)
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')
  assert.equal(await readFile(join(first.path, '.env'), 'utf8'), 'SECRET=mine\n')
})

test('a file the new base stops ignoring holds the slot instead of being cleaned away', async () => {
  await pushToOrigin('.gitignore', 'node_modules/\n.env\npkg/.env.local\n')
  const harness = makeService()
  const first = await lease(harness, 'first')
  await mkdir(join(first.path, 'pkg'), { recursive: true })
  await writeFile(join(first.path, 'pkg', '.env.local'), 'TOKEN=mine\n')
  await returnAll(harness)
  assert.equal((await slotAt(harness, first.slotId)).state, 'idle', 'ignored, so the return was clean')
  // The default branch drops the rule: after a reset the file is untracked.
  await pushToOrigin('.gitignore', 'node_modules/\n.env\n')
  const second = await lease(harness, 'second')
  assert.notEqual(second.path, first.path)
  const held = await slotAt(harness, first.slotId)
  assert.equal(held.state, 'held')
  assert.match(held.held?.detail ?? '', /pkg\//)
  assert.equal(await readFile(join(first.path, 'pkg', '.env.local'), 'utf8'), 'TOKEN=mine\n')
})

test('returns beyond the idle limit remove the least recently used idle slot', async () => {
  const harness = makeService()
  await harness.service.updateSettings({ keepIdle: 1 })
  const a = await lease(harness, 'a')
  const b = await lease(harness, 'b')
  await returnAll(harness)
  const slots = (await snapshot(harness)).slots
  assert.equal(slots.length, 1)
  assert.equal(slots[0].state, 'idle')
  const gone = [a.path, b.path].filter((path) => path !== slots[0].path)
  assert.equal(await exists(gone[0]), false)
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/a'))
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/b'))
})

test('a branch that exists is the caller’s error; a bad name is too', async () => {
  const harness = makeService()
  await git(repo, 'branch', 'agent/taken')
  const taken = await harness.service.lease({ repoRoot: repo, name: 'taken' })
  assert.equal(taken.ok, false)
  assert.equal(taken.ok ? null : taken.reason, 'branch-exists')
  const bad = await harness.service.lease({ repoRoot: repo, name: '///' })
  assert.equal(bad.ok ? null : bad.reason, 'invalid-name')
  // Neither left a slot behind.
  assert.equal((await harness.service.snapshot(repo))?.slots.length ?? 0, 0)
})

test('a slot an agent leased for itself is kept while that agent exists, wherever it works', async () => {
  const harness = makeService()
  await lease(harness, 'mcp', { agentId: 'agent-7' })
  harness.clock.offset += 2 * HOUR
  let swept = await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds: new Set(['agent-7']) })
  assert.equal(swept[0]?.verdict, 'in-use')
  swept = await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds: null })
  assert.equal(swept[0]?.verdict, 'in-use', 'agents unknown: kept')
  swept = await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds: new Set() })
  assert.equal(swept[0]?.verdict, 'returned')
})

test('a slot an agent leased is kept by that agent in its own chat, not by a namesake in another', async () => {
  const harness = makeService()
  await harness.service.lease({
    repoRoot: repo,
    name: 'mcp',
    owner: 'agent-1',
    agentId: 'agent-1',
    workspaceId: 'ws-1',
  })
  harness.clock.offset += 2 * HOUR
  const ids = new Set(['agent-1'])
  let swept = await harness.service.returnUnused({
    repoRoot: repo,
    protectedPaths: [],
    agentIds: ids,
    agentKeys: new Set([agentLeaseKey('ws-1', 'agent-1')]),
  })
  assert.equal(swept[0]?.verdict, 'in-use')
  // Its chat is gone; another chat still has an `agent-1`.
  swept = await harness.service.returnUnused({
    repoRoot: repo,
    protectedPaths: [],
    agentIds: ids,
    agentKeys: new Set([agentLeaseKey('ws-2', 'agent-1')]),
  })
  assert.equal(swept[0]?.verdict, 'returned')
})

test('quitting waits for a lease in flight before giving the pool’s lock up', async () => {
  const harness = makeService()
  let leased = false
  const pending = harness.service.lease({ repoRoot: repo, name: 'late', owner: 'agent-late' }).then((result) => {
    leased = result.ok
    return result
  })
  // Once the lease holds the lock, it is past the point quitting refuses.
  while (!(await exists(join(container, '.pool.lock')))) await new Promise((resolveTick) => setTimeout(resolveTick, 5))
  await harness.service.shutdown()
  assert.equal(leased, true, 'the lease finished before the lock went')
  assert.equal(await exists(join(container, '.pool.lock')), false)
  await pending
})

test('measuring takes no pool’s lock: a pool this run has not used keeps its stored sizes', async () => {
  const first = makeService({ measure: fakeMeasure(GB) })
  await lease(first, 'first')
  await first.service.measure()
  await first.service.shutdown()
  assert.equal(await exists(join(container, '.pool.lock')), false)

  // The next start opens Settings › Worktrees before any lease.
  let measured = 0
  const next = makeService({
    instanceId: 'next-start',
    measure: async (path) => {
      measured += 1
      return fakeMeasure(2 * GB)(path)
    },
  })
  await next.service.measure()
  assert.equal(measured, 0)
  assert.equal(await exists(join(container, '.pool.lock')), false, 'the container is left to whoever uses it')
  assert.equal((await slotAt(next, 'app-01')).size?.bytes, GB, 'the stored size is shown')
})

test('a measurement is not announced to the windows; a lease is', async () => {
  let changes = 0
  const service = createWorktreePoolService({
    store: poolStoreAt(userData),
    log: () => {},
    timers: false,
    fetchFreshMs: 0,
    measure: fakeMeasure(GB),
    onChange: () => (changes += 1),
  })
  const leased = await service.lease({ repoRoot: repo, name: 'announced' })
  assert.equal(leased.ok, true)
  assert.ok(changes > 0)
  const before = changes
  await service.measure()
  assert.equal(changes, before, 'sizes alone fire no change')
  assert.equal((await service.snapshot(repo))?.slots[0].size?.bytes, GB)
})

test('quitting stops a disk measurement part-way, and a short wait is not stretched by a step that hangs', async () => {
  let started = 0
  let aborted = false
  const abortable: MeasureDiskUsage = (_path, signal) => {
    started += 1
    return new Promise((resolveMeasure) => {
      signal?.addEventListener('abort', () => {
        aborted = true
        resolveMeasure(null)
      })
    })
  }
  const harness = makeService({ measure: abortable })
  await lease(harness, 'first')
  const measuring = harness.service.measure(repo)
  while (started === 0) await new Promise((resolveTick) => setTimeout(resolveTick, 5))
  await harness.service.shutdown()
  assert.equal(aborted, true)
  await measuring

  // One that never ends, quitting for an update: the lock goes at the cap.
  let hanging = 0
  const stuck = makeService({
    measure: () => {
      hanging += 1
      return new Promise(() => {})
    },
  })
  await lease(stuck, 'second')
  void stuck.service.measure(repo)
  while (hanging === 0) await new Promise((resolveTick) => setTimeout(resolveTick, 5))
  const before = Date.now()
  await stuck.service.shutdown({ waitMs: 50 })
  assert.ok(Date.now() - before < 2_000, 'the short wait is kept')
  assert.equal(await exists(join(container, '.pool.lock')), false)
})

test('quitting gives up on a pool step that hangs at the cap, keeping that pool’s lock for the next start to take over', async () => {
  let stall = false
  const harness = makeService({ stallWrite: () => stall })
  const leased = await lease(harness, 'stuck')
  // The return's record write sits on the pool's queue and never lands.
  stall = true
  void harness.service.release(leased.leaseId)
  await new Promise((resolveTick) => setTimeout(resolveTick, 50))
  const before = Date.now()
  await harness.service.shutdown({ waitMs: 50 })
  assert.ok(Date.now() - before < 2_000, 'the cap holds, the step on the pool’s queue included')
  assert.equal(await exists(join(container, '.pool.lock')), true, 'the lock stays with the step still running')
})

test('a Studio that lost the pool’s lock no longer returns a slot', async () => {
  const harness = makeService({ instanceId: 'this-one' })
  const leased = await lease(harness, 'mine')
  // Another Studio took the container over (it judged this one stale).
  await writeFile(
    join(container, '.pool.lock'),
    JSON.stringify({ pid: 1, host: 'build-box', instanceId: 'other', startedAt: Date.now() }),
  )
  assert.equal(await harness.service.release(leased.leaseId), 'busy')
  assert.equal(await git(leased.path, 'branch', '--show-current'), 'agent/mine', 'left as it was')
})

test('a second Studio holding the container gets no slot; a dead holder is taken over', async () => {
  await mkdir(container, { recursive: true })
  const held = await acquireInstanceLock(container, 'other-instance', { pidAlive: () => true, host: 'build-box' })
  assert.equal(held.ok, true)
  // Another machine's holder with a fresh heartbeat keeps it.
  const blocked = await makeService().service.lease({ repoRoot: repo, name: 'blocked' })
  assert.equal(blocked.ok ? null : blocked.reason, 'other-instance')

  // A holder on this machine whose process is gone is stale.
  await rm(join(container, '.pool.lock'))
  const { hostname } = await import('node:os')
  await writeFile(
    join(container, '.pool.lock'),
    JSON.stringify({ pid: 999_999_999, host: hostname(), instanceId: 'dead', startedAt: 0 }),
  )
  const taken = await makeService().service.lease({ repoRoot: repo, name: 'taken-over' })
  assert.equal(taken.ok, true)
})

test('a slot deleted from outside is forgotten and pruned, never leased', async () => {
  const harness = makeService()
  // A person's own worktree whose folder is missing (on a volume not mounted
  // now) is theirs: forgetting the slot must not prune it too.
  const own = join(caseDir, 'elsewhere', 'mine')
  await git(repo, 'worktree', 'add', '-q', '--detach', own)
  await rm(own, { recursive: true, force: true })
  const first = await lease(harness, 'first')
  await returnAll(harness)
  await rm(first.path, { recursive: true, force: true })
  const second = await lease(harness, 'second')
  assert.equal(second.created, true)
  assert.equal((await snapshot(harness)).slots.length, 1)
  const listed = await git(repo, 'worktree', 'list', '--porcelain')
  // The new slot took the old one's name; the old registration is gone.
  assert.equal(listed.split(`${basename(first.path)}\n`).length - 1, 1)
  assert.match(listed, /elsewhere\/mine\n/, 'the person’s missing worktree is still registered')
})

test('recovery removes a half-made slot, returns an interrupted lease, and resumes its own reset', async () => {
  const harness = makeService()
  const a = await lease(harness, 'a')
  const b = await lease(harness, 'b')
  const c = await lease(harness, 'c')
  await returnAll(harness, [a.path])
  // b and c are idle; a is still leased. Now forge what a crash leaves.
  const poolId = poolIdFor(join(repo, '.git'), 'local')
  const record = await storedPoolRecord(userData, poolId)
  assert.equal(record.version, POOL_RECORD_VERSION)
  const base = await git(repo, 'rev-parse', 'origin/main')
  const moved = await pushToOrigin('moved.txt', 'moved\n')
  await git(repo, 'fetch', '-q', 'origin')
  // c: a reset cut short after `update-ref`, before the tree caught up.
  await git(c.path, 'update-ref', '--no-deref', 'HEAD', moved, base)
  for (const slot of record.slots) {
    if (slot.path === a.path) slot.op = { kind: 'lease', startedAt: 0, pid: 1 }
    if (slot.path === b.path) {
      slot.state = 'creating'
      slot.op = { kind: 'create', startedAt: 0, pid: 1 }
    }
    if (slot.path === c.path) slot.op = { kind: 'reset', startedAt: 0, pid: 1, fromSha: base, toSha: moved }
  }
  await storePoolRecord(userData, record)
  await harness.service.shutdown()

  const restarted = makeService()
  restarted.clock.offset = 2 * HOUR
  // The first use recovers: b is removed, a's interrupted lease is finished as
  // a return (in the background), and c is left for the next lease to resume.
  const first = await lease(restarted, 'next')
  assert.equal(await exists(b.path), false, 'the interrupted create is removed')
  for (let tries = 0; tries < 100; tries += 1) {
    const states = (await snapshot(restarted)).slots.map((slot) => slot.state)
    if (!states.includes('returning')) break
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20))
  }
  const second = first.path === c.path ? null : await lease(restarted, 'after')
  assert.ok(first.path === c.path || second?.path === c.path, 'the half-reset slot is resumed and reused')
  assert.equal(await git(c.path, 'rev-parse', 'HEAD'), moved)
  assert.equal(await exists(join(c.path, 'moved.txt')), true)
  assert.equal(await git(c.path, 'status', '--porcelain'), '')
  assert.equal(
    (await snapshot(restarted)).slots.some((slot) => slot.path === a.path && slot.state !== 'held'),
    true,
    'the interrupted lease came back as a return, not a hold',
  )
})

test('a reset interrupted over a tree someone then edited is held, not re-run', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await returnAll(harness)
  const poolId = poolIdFor(join(repo, '.git'), 'local')
  const record = await storedPoolRecord(userData, poolId)
  const base = await git(repo, 'rev-parse', 'origin/main')
  const moved = await pushToOrigin('moved.txt', 'moved\n')
  await git(repo, 'fetch', '-q', 'origin')
  await git(first.path, 'update-ref', '--no-deref', 'HEAD', moved, base)
  await writeFile(join(first.path, 'theirs.txt'), 'written while the app was down\n')
  record.slots[0].op = { kind: 'reset', startedAt: 0, pid: 1, fromSha: base, toSha: moved }
  await storePoolRecord(userData, record)
  await harness.service.shutdown()

  const restarted = makeService()
  const next = await lease(restarted, 'next')
  assert.notEqual(next.path, first.path)
  assert.equal((await slotAt(restarted, 'app-01')).state, 'held')
  assert.equal(await readFile(join(first.path, 'theirs.txt'), 'utf8'), 'written while the app was down\n')
})

test('another profile’s leased slot in the shared container is never adopted, returned or unlocked', async () => {
  // Profile A leases, and quits: its pool's lock goes, its agent lock stays.
  const profileA = makeService({ instanceId: 'profile-a' })
  const theirs = await lease(profileA, 'theirs')
  await profileA.service.shutdown()
  const theirLock = await lockReason(theirs.path)
  assert.match(theirLock ?? '', /^agent /)

  // Profile B, with a record of its own that knows nothing of A's slot.
  const userDataB = join(caseDir, 'user-data-b')
  setAgentWorktreeLockProfile(userDataB)
  const profileB = makeService({ instanceId: 'profile-b', userData: userDataB })
  const ours = await lease(profileB, 'ours')
  assert.notEqual(ours.path, theirs.path)
  assert.deepEqual(
    (await snapshot(profileB)).slots.map((slot) => slot.id),
    [basename(ours.path)],
    'A’s slot is not B’s',
  )
  await returnAll(profileB)
  assert.equal(await git(theirs.path, 'branch', '--show-current'), 'agent/theirs')
  assert.equal(await lockReason(theirs.path), theirLock)
})

test('a slot this profile records but another profile has locked since is held, its lock left alone', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'contested')
  // Another profile's agent lock replaces ours.
  await git(repo, 'worktree', 'unlock', leased.path)
  setAgentWorktreeLockProfile(join(caseDir, 'user-data-other'))
  await lockAgentWorktree(repo, leased.path, 'their-agent')
  const theirLock = await lockReason(leased.path)
  setAgentWorktreeLockProfile(userData)

  await returnAll(harness)
  const slot = await slotAt(harness, leased.slotId)
  assert.equal(slot.state, 'held')
  assert.equal(await lockReason(leased.path), theirLock)
  assert.equal(await git(leased.path, 'branch', '--show-current'), 'agent/contested')
})

test('a chat whose leased slot its own agent moved off the branch still gets its slot', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const leased = await lease(harness, 'chat')
  // A reviewer checks out a commit to read it, and another branch after that.
  await git(leased.path, 'switch', '-q', '--detach', 'HEAD')
  const detached = await harness.service.reclaim({ path: leased.path, branch: 'agent/chat', owner: 'agent-chat' })
  assert.equal(detached?.ok, true)
  await git(leased.path, 'switch', '-q', '-c', 'agent/elsewhere')
  const elsewhere = await harness.service.reclaim({ path: leased.path, branch: 'agent/chat', owner: 'agent-chat' })
  assert.equal(elsewhere?.ok, true)
  assert.equal(await git(leased.path, 'branch', '--show-current'), 'agent/elsewhere', 'the checkout is left as it is')
})

test('a worktree merely named like a slot is never adopted', async () => {
  await mkdir(container, { recursive: true })
  await git(repo, 'worktree', 'add', '-q', '-b', 'mine', join(container, 'pool-01'))
  const harness = makeService()
  const leased = await lease(harness, 'agent')
  assert.notEqual(leased.path, join(container, 'pool-01'))
  assert.equal(
    (await snapshot(harness)).slots.some((slot) => slot.path.endsWith('pool-01')),
    false,
  )
})

test('a slot from before slots were named after their project is still adopted, and keeps its number', async () => {
  // A `pool-NN` slot made by an earlier version, whose record was lost.
  const harness = makeService()
  const first = await lease(harness, 'first')
  assert.match(first.path, /[\\/]app-01$/, 'a new slot is named after its project')
  await returnAll(harness)
  await harness.service.shutdown()
  const legacy = join(container, 'pool-01')
  await git(repo, 'worktree', 'move', first.path, legacy)
  const poolId = poolIdFor(join(repo, '.git'), 'local')
  await testDatabaseAt(userData).run('DELETE FROM pool_records WHERE pool_id = ?', [poolId])

  const restarted = makeService()
  const next = await lease(restarted, 'next')
  const slots = (await snapshot(restarted)).slots
  assert.equal(
    slots.some((slot) => slot.id === 'pool-01' && slot.path === legacy),
    true,
    'the marked pool-01 is adopted',
  )
  // The clean pool-01 is returned in the background: the lease takes it if it
  // is back by then, and otherwise makes a slot of its own, never number 1.
  assert.ok(
    next.path === legacy || /[\\/]app-02$/.test(next.path),
    `number 1 is taken by pool-01, so the new slot is the second (${next.path})`,
  )
})

test('a repository on a WSL machine gets no pool', async () => {
  const harness = makeService()
  const result = await harness.service.lease({ repoRoot: repo, name: 'wsl', hostId: 'wsl:Ubuntu' })
  assert.equal(result.ok ? null : result.reason, 'unsupported')
  // Declined before any git looks the folder up: under that machine's scope
  // the lookup would be its git, and its answer remembered for this one's.
  const unlooked = await harness.service.lease({
    repoRoot: join(caseDir, 'nowhere'),
    name: 'wsl',
    hostId: 'wsl:Ubuntu',
  })
  assert.equal(unlooked.ok ? null : unlooked.reason, 'unsupported')
})

test('the agent worktree cleanup hands pool slots back instead of removing them, and deletes merged agent branches', async () => {
  const harness = makeService()
  const pooled = await lease(harness, 'pooled')
  harness.clock.offset += 2 * HOUR
  // A plain agent branch whose work was squash-merged, one merged by ancestry,
  // and one with work the default branch lacks.
  await git(repo, 'switch', '-q', '-c', 'agent/squashed', 'origin/main')
  await writeFile(join(repo, 'squashed.txt'), 'squashed\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-q', '-m', 'squashed work')
  await git(repo, 'switch', '-q', 'main')
  await git(repo, 'merge', '-q', '--squash', 'agent/squashed')
  await git(repo, 'commit', '-q', '-m', 'squash merge')
  await git(repo, 'push', '-q', 'origin', 'main')
  await git(repo, 'fetch', '-q', 'origin')
  await git(repo, 'branch', 'agent/merged', 'origin/main')
  await git(repo, 'branch', 'agent/merged-chat', 'origin/main')
  await git(repo, 'switch', '-q', '-c', 'agent/unmerged')
  await writeFile(join(repo, 'unmerged.txt'), 'unmerged\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-q', '-m', 'unmerged work')
  await git(repo, 'switch', '-q', 'main')

  const report = await cleanupAgentWorktrees(
    // A chat still records `agent/squashed-chat`: restored from it, so kept.
    { repoRoot: repo, protectedPaths: [], agentIds: [], keepBranches: ['agent/merged-chat'], ownedOnly: true },
    { pool: harness.service, now: () => Date.now() + 2 * HOUR, log: () => {} },
  )
  assert.deepEqual(
    report.entries.map((entry) => [entry.verdict, entry.branch]),
    [['returned', 'agent/pooled']],
  )
  assert.equal(await exists(pooled.path), true, 'the slot stays on disk')
  assert.deepEqual(report.deletedBranches?.sort(), ['agent/merged', 'agent/pooled', 'agent/squashed'])
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/unmerged'), 'unmerged work keeps its branch')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/merged-chat'), 'a branch a chat records is kept')

  // A caller that names no records deletes nothing.
  await git(repo, 'branch', 'agent/unknown', 'origin/main')
  const blind = await cleanupAgentWorktrees({ repoRoot: repo, protectedPaths: [] }, { log: () => {} })
  assert.deepEqual(blind.deletedBranches, [])
})

test('the cleanup never deletes a branch a worktree has checked out', async () => {
  const harness = makeService()
  await lease(harness, 'live')
  const report = await cleanupAgentWorktrees(
    { repoRoot: repo, protectedPaths: [], agentIds: [], keepBranches: [] },
    { pool: harness.service, log: () => {} },
  )
  assert.deepEqual(report.deletedBranches, [])
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/live'))
})

test('createGitWorktree with fromPool leases from the installed pool, and without one forks the default branch', async () => {
  await git(repo, 'switch', '-q', '-c', 'feature/local')
  await writeFile(join(repo, 'local.txt'), 'local\n')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-q', '-m', 'local work')
  const originMain = await git(repo, 'rev-parse', 'origin/main')
  const input = (name: string) => ({
    repoRoot: repo,
    containerPath: container,
    destinationPath: join(container, name),
    branchName: `agent/${name}`,
    baseRef: 'HEAD',
    agentLockOwner: `agent/${name}`,
    fromPool: true,
  })

  // No pool in this process (the out-of-process server): fresh, at origin/main.
  const fresh = await createGitWorktree(input('fresh'))
  assert.equal(fresh.ok, true, fresh.ok ? '' : fresh.message)
  if (!fresh.ok) return
  assert.equal(fresh.data.path.endsWith('fresh'), true)
  assert.equal(fresh.data.baseRef, 'origin/main')
  assert.equal(fresh.data.leaseId, null)
  assert.equal(await git(fresh.data.path, 'rev-parse', 'HEAD'), originMain)

  const harness = makeService()
  installWorktreePool(harness.service)
  const pooled = await createGitWorktree(input('pooled'))
  assert.equal(pooled.ok, true, pooled.ok ? '' : pooled.message)
  if (!pooled.ok) return
  assert.match(pooled.data.path, /app-01$/)
  assert.equal(pooled.data.branch, 'agent/pooled')
  assert.equal(pooled.data.baseRef, 'origin/main')
  assert.ok(pooled.data.leaseId)
  // Built from the lease, with no listing read back, and as git would list it.
  const listed = await listGitWorktrees(repo)
  const asListed = listed.ok ? listed.data.worktrees.find((worktree) => worktree.path === pooled.data.path) : null
  assert.ok(asListed, 'git lists the slot at the path the lease gave')
  const { baseRef: _baseRef, leaseId: _leaseId, dependencyInstall: _install, ...entry } = pooled.data
  assert.deepEqual(entry, asListed)

  const taken = await createGitWorktree(input('pooled'))
  assert.equal(taken.ok, false, 'an existing branch is reported, not papered over with a fresh worktree')
})

test('a pool that throws on a lease is a pool declining: createGitWorktree makes a fresh worktree', async () => {
  const throwing = {
    lease: () => Promise.reject(new Error('record not writable')),
  } as unknown as Parameters<typeof installWorktreePool>[0]
  installWorktreePool(throwing)
  const created = await createGitWorktree({
    repoRoot: repo,
    containerPath: container,
    destinationPath: join(container, 'fallback'),
    branchName: 'agent/fallback',
    baseRef: 'HEAD',
    fromPool: true,
  })
  assert.equal(created.ok, true, created.ok ? '' : created.message)
  if (!created.ok) return
  assert.equal(created.data.path.endsWith('fallback'), true)
  assert.equal(created.data.leaseId, null)
})

test('after a failed fetch, leases fork from the ref as it stands without trying again until the backoff ends', async () => {
  // Offline: the remote is unreachable.
  await git(repo, 'remote', 'set-url', 'origin', join(caseDir, 'gone.git'))
  const before = await git(repo, 'rev-parse', 'origin/main')
  let fetches = 0
  const counting: SlotGitRunner = (cwd, args, options) => {
    if (args[0] === 'fetch') fetches += 1
    return defaultSlotGitRunner(cwd, args, options)
  }
  const harness = makeService({ git: counting, fetchBackoffMs: HOUR })
  const first = await lease(harness, 'offline-one')
  assert.equal(fetches, 1)
  assert.equal(first.baseSha, before)
  assert.match(first.baseNote ?? '', /\), so this starts from the last copy, which may be out of date/)
  const second = await lease(harness, 'offline-two')
  assert.equal(fetches, 1, 'no second wait on a remote that just failed')
  assert.match(second.baseNote ?? '', /failed, so this starts from the last copy, which may be out of date/)
  // Past the backoff it is tried again, and once it works the note goes.
  await git(repo, 'remote', 'set-url', 'origin', origin)
  harness.clock.offset += 2 * HOUR
  const third = await lease(harness, 'online-again')
  assert.equal(fetches, 2)
  assert.equal(third.baseNote, null)
})

test('a lease’s submodule update and LFS pull run under a deadline, and failing is a note, not a failed lease', async () => {
  await pushToOrigin('.gitmodules', '')
  await pushToOrigin('.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n')
  const deadlines = new Map<string, number | null | undefined>()
  const recording: SlotGitRunner = (cwd, args, options) => {
    if (args[0] === 'submodule' || args[0] === 'lfs') {
      deadlines.set(args[0], options?.timeoutMs)
      // As a run past its deadline answers.
      return Promise.resolve({ ok: false, stdout: '', stderr: '', message: `${args[0]} did not finish` })
    }
    return defaultSlotGitRunner(cwd, args, options)
  }
  const harness = makeService({ git: recording })
  const leased = await lease(harness, 'with-modules')
  assert.ok((deadlines.get('submodule') ?? 0) > 0, 'submodule update has a deadline')
  assert.ok((deadlines.get('lfs') ?? 0) > 0, 'lfs pull has a deadline')
  assert.match((await slotAt(harness, leased.slotId)).error ?? '', /submodules: .*; lfs: /)
})

test('a .worktreeinclude copy that fails is logged and the lease goes ahead', async () => {
  const lines: string[] = []
  const answers: Array<() => Promise<unknown>> = [
    () => Promise.reject(new Error('disk full')),
    () => Promise.resolve({ ok: false, message: 'source unreadable' }),
  ]
  const service = createWorktreePoolService({
    store: poolStoreAt(userData),
    log: (line) => lines.push(line),
    timers: false,
    fetchFreshMs: 0,
    seedIncludedFiles: () => answers.shift()!(),
  })
  for (const name of ['seed-throws', 'seed-fails']) {
    const leased = await service.lease({ repoRoot: repo, name, copyIncludedFiles: true })
    assert.equal(leased.ok, true)
  }
  assert.ok(lines.some((line) => /could not copy the \.worktreeinclude files \(disk full\)/.test(line)))
  assert.ok(lines.some((line) => /could not copy the \.worktreeinclude files \(source unreadable\)/.test(line)))
})

test('a recovery that failed is tried again at the next use, not remembered as done', async () => {
  let listings = 0
  const flaky: SlotGitRunner = (cwd, args, options) => {
    if (args[0] === 'worktree' && args[1] === 'list') {
      listings += 1
      if (listings === 1) return Promise.resolve({ ok: false, stdout: '', stderr: '', message: 'volume busy' })
    }
    return defaultSlotGitRunner(cwd, args, options)
  }
  const harness = makeService({ git: flaky })
  await lease(harness, 'first')
  assert.equal(listings, 1)
  await lease(harness, 'second')
  assert.equal(listings, 2, 'recovery ran again')
  await lease(harness, 'third')
  assert.equal(listings, 2, 'and, once it succeeded, not again')
})

test('a fresh worktree made because the pool declined forks from the base the pool already fetched', async () => {
  // A ref only the pool names: the fresh path's own lookup would say origin/main.
  await git(repo, 'update-ref', 'refs/remotes/origin/pool-base', 'HEAD')
  const declining = {
    lease: async () => ({
      ok: false,
      reason: 'full',
      message: 'full',
      base: { ref: 'origin/pool-base', sha: await git(repo, 'rev-parse', 'HEAD'), note: null },
    }),
  } as unknown as Parameters<typeof installWorktreePool>[0]
  installWorktreePool(declining)
  const created = await createGitWorktree({
    repoRoot: repo,
    containerPath: container,
    destinationPath: join(container, 'declined'),
    branchName: 'agent/declined',
    baseRef: 'HEAD',
    fromPool: true,
  })
  assert.equal(created.ok, true, created.ok ? '' : created.message)
  if (!created.ok) return
  assert.equal(created.data.baseRef, 'origin/pool-base')
})

test('a record that cannot be written fails its caller and nothing else (no unhandled rejection)', async () => {
  // A file where the settings' folder should be, and a database that refuses writes: every write fails.
  await writeFile(join(caseDir, 'not-a-folder'), '')
  const database = testDatabaseAt(join(caseDir, 'refusing'))
  const store = createPoolStore({
    dataDir: join(caseDir, 'not-a-folder'),
    database: databaseWith(database, { run: () => Promise.reject(new Error('disk full')) }),
  })
  const record = { poolId: '0123456789abcdef', slots: [] } as unknown as PoolRecord
  await assert.rejects(store.write(record))
  await assert.rejects(store.writeSettings({} as never))
  // Give a stray rejection the turn it needs to be reported.
  await new Promise((resolveWait) => setTimeout(resolveWait, 20))
})

test('a project that opted in installs in a leased slot once per lockfile, and records it in git’s admin directory', async () => {
  await pushToOrigin('package-lock.json', '{"lockfileVersion":3}\n')
  const input = (name: string) => ({
    repoRoot: repo,
    containerPath: container,
    destinationPath: join(container, name),
    branchName: `agent/${name}`,
    baseRef: 'HEAD',
    agentLockOwner: `agent/${name}`,
    fromPool: true,
  })
  const calls: string[] = []
  const harness = makeService()
  installWorktreePool(harness.service)
  installDependencyInstaller(
    createDependencyInstaller({
      env: async () => ({}),
      run: async ({ command, cwd }) => {
        calls.push(command)
        await mkdir(join(cwd, 'node_modules'), { recursive: true })
        return { code: 0, timedOut: false, cancelled: false }
      },
      log: () => {},
    }),
  )
  try {
    const off = await createGitWorktree(input('before-opting-in'))
    assert.equal(off.ok && off.data.dependencyInstall, null, 'off until the project opts in')
    await returnAll(harness)

    await harness.service.updateSettings({ dependencyInstall: { [repo]: { enabled: true, command: null } } })
    const first = await createGitWorktree(input('first'))
    assert.equal(first.ok, true, first.ok ? '' : first.message)
    if (!first.ok) return
    assert.match(first.data.path, /app-01$/)
    assert.equal(first.data.dependencyInstall?.state, 'succeeded')
    assert.equal(first.data.dependencyInstall?.command, 'npm ci')
    assert.ok(await exists(join(repo, '.git', 'worktrees', 'app-01', DEPENDENCY_INSTALL_RECORD)))
    assert.equal(await git(first.data.path, 'status', '--porcelain'), '', 'the worktree itself is untouched')
    await returnAll(harness)

    const second = await createGitWorktree(input('second'))
    assert.equal(second.ok && second.data.path, first.data.path, 'the same slot again')
    assert.equal(second.ok && second.data.dependencyInstall, null, 'same lockfile: no install')
    assert.deepEqual(calls, ['npm ci'])
  } finally {
    installDependencyInstaller(null)
  }
})

test('a fresh worktree made because the pool is full installs too, and a caller may only start the install', async () => {
  await pushToOrigin('package-lock.json', '{"lockfileVersion":3}\n')
  const input = (name: string, extra: Partial<Parameters<typeof createGitWorktree>[0]> = {}) => ({
    repoRoot: repo,
    containerPath: container,
    destinationPath: join(container, name),
    branchName: `agent/${name}`,
    baseRef: 'HEAD',
    agentLockOwner: `agent/${name}`,
    fromPool: true,
    ...extra,
  })
  const calls: string[] = []
  const harness = makeService()
  installWorktreePool(harness.service)
  installDependencyInstaller(
    createDependencyInstaller({
      env: async () => ({}),
      nodeVersion: async () => 'v22.12.0',
      run: async ({ command, cwd }) => {
        calls.push(`${command} in ${basename(cwd)}`)
        await mkdir(join(cwd, 'node_modules'), { recursive: true })
        return { code: 0, timedOut: false, cancelled: false }
      },
      log: () => {},
    }),
  )
  try {
    await harness.service.updateSettings({
      maxSlots: 2,
      dependencyInstall: { [repo]: { enabled: true, command: null } },
    })
    // Two slots held, so the third lease is declined and a plain worktree made.
    assert.equal((await createGitWorktree(input('one'))).ok, true)
    assert.equal((await createGitWorktree(input('two'))).ok, true)
    const fresh = await createGitWorktree(input('three'))
    assert.equal(fresh.ok, true, fresh.ok ? '' : fresh.message)
    if (!fresh.ok) return
    assert.equal(fresh.data.leaseId, null, 'not a pool slot')
    assert.equal(fresh.data.path, join(container, 'three'))
    assert.equal(fresh.data.dependencyInstall?.state, 'succeeded', 'the worktree with no node_modules at all installs')
    assert.equal(fresh.data.dependencyInstall?.reason, 'first')
    assert.ok(calls.includes('npm ci in three'))
  } finally {
    installDependencyInstaller(null)
  }
})

test('asked only to start it, the worktree comes back while its install runs, and how it ends is asked after', async () => {
  await pushToOrigin('package-lock.json', '{"lockfileVersion":3}\n')
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const harness = makeService()
  installWorktreePool(harness.service)
  const installer = createDependencyInstaller({
    env: async () => ({}),
    nodeVersion: async () => 'v22.12.0',
    run: async ({ cwd }) => {
      await gate
      await mkdir(join(cwd, 'node_modules'), { recursive: true })
      return { code: 0, timedOut: false, cancelled: false }
    },
    log: () => {},
  })
  installDependencyInstaller(installer)
  try {
    await harness.service.updateSettings({ dependencyInstall: { [repo]: { enabled: true, command: null } } })
    const made = await createGitWorktree({
      repoRoot: repo,
      containerPath: container,
      destinationPath: join(container, 'quick'),
      branchName: 'agent/quick',
      baseRef: 'HEAD',
      agentLockOwner: 'agent/quick',
      fromPool: true,
      dependencyInstall: 'start',
    })
    assert.equal(made.ok, true, made.ok ? '' : made.message)
    if (!made.ok) return
    const running = made.data.dependencyInstall
    assert.equal(running?.state, 'running', 'answered before the install ended')
    assert.deepEqual(
      installer.list().map((view) => view.id),
      [running!.id],
    )
    release()
    const ended = await installer.settled(running!.id)
    assert.equal(ended?.state, 'succeeded')
    assert.equal((await installer.settled(running!.id))?.state, 'succeeded', 'and still answers once it is over')
  } finally {
    installDependencyInstaller(null)
  }
})

/**
 * An agent's connection as the gateway leaves it once the agent's launch
 * token checked out: declared, and bound to its conversation.
 */
function provenAgent(workspaceId: string, agentId: string): McpConnectionContext {
  const context: McpConnectionContext = { metadata: { kind: 'studio-agent', workspaceId, agentId } }
  bindGatewayConversation(context, { workspaceId, agentId })
  return context
}

test('worktree.lease serves only an agent Studio started, and only that agent can release it', async () => {
  const harness = makeService()
  const tools = createWorktreePoolTools({
    pool: harness.service,
    findWorkspace: (workspaceId) => (workspaceId === 'ws-1' ? { folderPath: repo } : null),
  })
  const [leaseTool, releaseTool] = tools
  const agent = provenAgent('ws-1', 'agent-1')

  const refused = await leaseTool.handler({ name: 'x' }, { metadata: { kind: 'external-local' } })
  assert.equal(refused.isError, true)
  // An agent declared without a launch token proves nothing: anything that
  // can reach the socket can declare one.
  const declared = await leaseTool.handler(
    { name: 'declared' },
    { metadata: { kind: 'studio-agent', workspaceId: 'ws-1', agentId: 'agent-1' } },
  )
  assert.equal(declared.isError, true)

  const leased = await leaseTool.handler({ name: 'by-tool' }, agent)
  assert.equal(leased.isError ?? false, false)
  const path = (leased.structuredContent as { path: string }).path
  assert.match(path, /app-01$/)

  const stranger = await releaseTool.handler({ path }, provenAgent('ws-1', 'agent-2'))
  assert.equal(stranger.isError, true)
  // Another chat's agent with the same id (ids repeat across older chats).
  const namesake = await releaseTool.handler({ path }, provenAgent('ws-2', 'agent-1'))
  assert.equal(namesake.isError, true)
  // The right ids, declared but not proven, release nothing either.
  const unproven = await releaseTool.handler(
    { path },
    { metadata: { kind: 'studio-agent', workspaceId: 'ws-1', agentId: 'agent-1' } },
  )
  assert.equal(unproven.isError, true)

  const released = await releaseTool.handler({ path }, agent)
  assert.equal((released.structuredContent as { released: boolean }).released, true)
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
})

test('worktree.lease runs the project’s opted-in install before answering, and says how it went', async () => {
  const harness = makeService()
  const asked: Array<{ repoRoot: string; path: string; branch: string }> = []
  const tools = createWorktreePoolTools({
    pool: harness.service,
    findWorkspace: () => ({ folderPath: repo }),
    installDependencies: async (request) => {
      asked.push(request)
      return {
        id: 'i1',
        repoRoot: request.repoRoot,
        path: request.path,
        branch: request.branch,
        command: 'npm ci',
        reason: 'first',
        state: 'succeeded',
        startedAt: 0,
        endedAt: 1,
        lastLine: null,
        output: null,
        exitCode: 0,
      }
    },
  })
  const leased = await tools[0].handler({ name: 'with-install' }, provenAgent('ws-1', 'agent-1'))
  const answer = leased.structuredContent as { path: string; branch: string; dependencies: string }
  assert.deepEqual(asked, [{ repoRoot: await realpath(repo), path: answer.path, branch: 'agent/with-install' }])
  assert.match(answer.dependencies, /npm ci` succeeded/)
  assert.doesNotMatch(tools[0].description, /never installs/)
})

test('worktree.cleanup takes the leased worktrees that hold nothing at once, and keeps the rest with the reason', async () => {
  // The agent's chat is on record and was active a moment ago, so the
  // scheduled sweep waits out the idle period; the person says nothing is in
  // progress, and the cleanup does not wait.
  const chats: PoolChat[] = [
    {
      workspaceId: 'ws-1',
      folderPath: repo,
      branch: null,
      otherPaths: [],
      open: false,
      lastActiveAt: Date.now() + 2 * HOUR,
      agentIds: ['agent-1'],
    },
  ]
  const harness = makeService({ chats })
  const records = {
    workspaces: [
      {
        id: 'ws-1',
        folderPath: repo,
        worktree: null,
        agents: { 'agent-1': {} },
        worktreeState: { containerPath: null, entries: {}, updatedAt: null },
        settledAt: null,
      },
    ],
    activeChat: null,
    workspaceWindows: [],
    chatViews: [],
  }
  const sweeps = createAgentWorktreeSweeps({
    records: () => records as never,
    cleanup: (input) =>
      cleanupAgentWorktrees(input, {
        pool: harness.service,
        livePaths: () => [],
        now: () => Date.now() + harness.clock.offset,
        log: () => {},
      }),
    markReclaimed: () => {},
    log: () => {},
  })
  const tools = createWorktreePoolTools({
    pool: harness.service,
    findWorkspace: () => ({ folderPath: repo }),
    cleanUp: (options) => sweeps.cleanUp(options),
  })
  const tool = (name: string) => tools.find((each) => each.name === name)!
  const agent = provenAgent('ws-1', 'agent-1')
  const leasedPath = async (name: string) =>
    ((await tool('worktree.lease').handler({ name }, agent)).structuredContent as { path: string }).path
  const done = await leasedPath('done')
  const unfinished = await leasedPath('unfinished')
  await writeFile(join(unfinished, 'draft.txt'), 'not committed\n')
  // An agent no record holds any more left work behind: the pool holds it for the person.
  const abandoned = await harness.service.lease({
    repoRoot: repo,
    name: 'abandoned',
    owner: 'agent-gone',
    agentId: 'agent-gone',
    workspaceId: 'ws-1',
  })
  assert.ok(abandoned.ok)
  await writeFile(join(abandoned.path, 'notes.txt'), 'left behind\n')
  // A worktree made by hand, which the cleanup is not about.
  const byHand = join(caseDir, 'by-hand')
  await git(repo, 'worktree', 'add', '-q', '-b', 'by-hand', byHand)
  harness.clock.offset += 2 * HOUR

  // Only an agent BuildDog started may ask.
  const refused = await tool('worktree.cleanup').handler({}, { metadata: { kind: 'external-local' } })
  assert.equal(refused.isError, true)

  // The scheduled sweep keeps the agent's two: its chat was active within the
  // idle period. It holds the abandoned one, which has work in it.
  await sweeps.sweep('test')
  assert.deepEqual(
    (await snapshot(harness)).slots.map((slot) => slot.state),
    ['leased', 'leased', 'held'],
  )

  type Answer = {
    dryRun: boolean
    projects: Array<{
      project: string
      removed: Array<{ path: string; branch: string; how: string }>
      kept: Array<{ path: string; branch: string | null; reason: string }>
      deletedBranches: string[]
    }>
  }
  const preview = (await tool('worktree.cleanup').handler({ dryRun: true }, agent)).structuredContent as Answer
  assert.equal(preview.dryRun, true)
  assert.equal(preview.projects.length, 1)
  assert.deepEqual(
    preview.projects[0].removed.map((entry) => entry.path),
    [done],
  )
  assert.deepEqual(
    (await snapshot(harness)).slots.map((slot) => slot.state),
    ['leased', 'leased', 'held'],
    'a dry run changes nothing',
  )

  const answer = (await tool('worktree.cleanup').handler({ project: repo }, agent)).structuredContent as Answer
  const [project] = answer.projects
  assert.equal(answer.dryRun, false)
  assert.deepEqual(
    project.removed.map((entry) => [entry.path, entry.branch]),
    [[done, 'agent/done']],
  )
  assert.match(project.removed[0].how, /ready to reuse: clean, pushed and not in use/)
  const kept = new Map(project.kept.map((entry) => [entry.path, entry.reason]))
  assert.match(kept.get(unfinished) ?? '', /1 uncommitted change/)
  assert.equal(kept.get(await realpath(byHand)) ?? kept.get(byHand), 'BuildDog did not make it')
  assert.equal(
    kept.get(abandoned.path),
    'the worktree pool holds it for the person to look at: it has 1 uncommitted or untracked change',
  )
  assert.deepEqual(project.deletedBranches, ['agent/done'], 'its branch held nothing the default branch lacks')

  // The agent's own lease is removed outright; the one with work stays its own.
  assert.equal(await exists(done), false)
  assert.deepEqual(
    (await snapshot(harness)).slots.map((slot) => [slot.path, slot.state]),
    [
      [unfinished, 'leased'],
      [abandoned.path, 'held'],
    ],
  )
  assert.equal(await exists(join(byHand, 'README.md')), true, 'the worktree made by hand is left alone')

  const unknown = await tool('worktree.cleanup').handler({ project: join(caseDir, 'elsewhere') }, agent)
  assert.equal(unknown.isError, true)
  assert.match((unknown.content[0] as { text: string }).text, /The projects here are: /)
})

test('slot status parsing reads branch, commit and every kind of change', () => {
  const oid = 'a'.repeat(40)
  const status = parseSlotStatus(
    [
      `# branch.oid ${oid}`,
      '# branch.head agent/x',
      `1 .M N... 100644 100644 100644 ${oid} ${oid} README.md`,
      `2 R. N... 100644 100644 100644 ${oid} ${oid} R100 new.txt`,
      'old.txt',
      '? untracked.txt',
      '',
    ].join('\0'),
  )
  assert.equal(status.oid, oid)
  assert.equal(status.branch, 'agent/x')
  assert.equal(status.changedPaths, 3)
  assert.deepEqual(status.trackedPaths, ['README.md', 'new.txt', 'old.txt'])
  assert.deepEqual(status.untrackedPaths, ['untracked.txt'])
  assert.equal(parseSlotStatus('# branch.oid (initial)\0# branch.head (detached)\0').branch, null)
})

test('leases reuse the least recently returned slot, keeping a just-settled chat’s worktree free longest', async () => {
  const harness = makeService()
  const older = await lease(harness, 'older')
  const newer = await lease(harness, 'newer')
  await returnAll(harness, [newer.path])
  await returnAll(harness)
  const next = await lease(harness, 'next')
  assert.equal(next.path, older.path)
})

test('a settled chat’s returned slot is given back to it on its branch when the chat is restored', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  await mkdir(join(chat.path, 'node_modules', 'dep'), { recursive: true })
  await writeFile(join(chat.path, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')
  await writeFile(join(chat.path, 'feature.txt'), 'feature\n')
  await git(chat.path, 'add', 'feature.txt')
  await git(chat.path, 'commit', '-q', '-m', 'feature')
  await returnAll(harness)
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')

  const restored = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(restored.ok, true, restored.ok ? '' : restored.message)
  assert.equal(await git(chat.path, 'branch', '--show-current'), 'agent/chat')
  assert.equal(await readFile(join(chat.path, 'feature.txt'), 'utf8'), 'feature\n')
  assert.equal(await exists(join(chat.path, 'node_modules', 'dep', 'index.js')), true)
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased')
  // Asking again (a second window) is answered as done.
  const again = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(again.ok, true)
})

test('a returned slot given to another agent since is refused to its old chat, with the reason', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  await returnAll(harness)
  const other = await lease(harness, 'other')
  assert.equal(other.path, chat.path)
  const restored = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(restored.ok, false)
  assert.match(restored.ok ? '' : restored.message, /now belongs to another agent/)
  assert.equal(await git(chat.path, 'branch', '--show-current'), 'agent/other', 'the other agent is untouched')

  // The branch deleted meanwhile is a refusal for good.
  await returnAll(harness)
  await git(repo, 'branch', '-D', 'agent/chat')
  const gone = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(gone.ok, false)
  assert.equal('definitive' in gone && gone.definitive, true)
})

test('a slot is not given back to its chat over commits no branch has, made on it while idle', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  await returnAll(harness)
  // Someone commits on the idle slot's detached HEAD.
  await writeFile(join(chat.path, 'stray.txt'), 'stray\n')
  await git(chat.path, 'add', '.')
  await git(chat.path, 'commit', '-q', '-m', 'stray')
  const stray = await git(chat.path, 'rev-parse', 'HEAD')
  const restored = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(restored.ok, false)
  assert.equal(await git(chat.path, 'rev-parse', 'HEAD'), stray, 'HEAD still reaches the commit')
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')
})

test('a slot held with its chat’s uncommitted work opens for that chat, and for no other', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  await writeFile(join(chat.path, 'wip.txt'), 'unsaved\n')
  await returnAll(harness)
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')

  const restored = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(restored.ok, true, restored.ok ? '' : restored.message)
  assert.equal(await readFile(join(chat.path, 'wip.txt'), 'utf8'), 'unsaved\n', 'the work is where it was left')
  // Leased to the chat again: the Worktree manager offers no Discard on a
  // folder the open chat works in, and nothing else can be given it.
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased')
  assert.equal((await slotAt(harness, 'app-01')).lease?.branch, 'agent/chat')

  const stranger = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/stranger' })
  assert.equal(stranger.ok, false)
  assert.match(stranger.ok ? '' : stranger.message, /now belongs to another agent/)

  // Returned again with the work still uncommitted, it is held again.
  await returnAll(harness)
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')
  assert.equal(await readFile(join(chat.path, 'wip.txt'), 'utf8'), 'unsaved\n')
})

/** The last word before a turn, for a chat whose record names `path` and `branch`. */
function guardFor(harness: Harness, path: string, branch: string) {
  const guard = createChatFolderGuard({
    pool: () => harness.service,
    chat: () => ({ folderPath: path, worktree: { branch, repoRoot: repo } }),
    restore: restoreGitWorktree,
  })
  return () => guard({ workspaceId: 'ws-1', workspaceRoot: path })
}

/** A settled chat's held slot: its agent switched from the lease's branch to `feat/x`, and left work uncommitted. */
async function heldOnAnotherBranch(harness: Harness) {
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  await git(chat.path, 'switch', '-q', '-c', 'feat/x')
  await writeFile(join(chat.path, 'wip.txt'), 'unsaved\n')
  await returnAll(harness)
  const slot = await slotAt(harness, 'app-01')
  assert.equal(slot.state, 'held')
  assert.equal(slot.held?.branch, 'feat/x')
  return chat
}

test('a settled chat whose agent switched branches is reopened on its uncommitted work, after a restart too', async () => {
  const first = makeService()
  const chat = await heldOnAnotherBranch(first)
  await first.service.shutdown()
  // What the slot remembers of its lease is in the record, not in memory.
  const harness = makeService()
  installWorktreePool(harness.service)
  // Looked at again while still dirty, it stays held for the same chat.
  await returnAll(harness)
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')

  assert.deepEqual(await guardFor(harness, chat.path, 'agent/chat')(), { ok: true })
  assert.equal(await readFile(join(chat.path, 'wip.txt'), 'utf8'), 'unsaved\n')
  assert.equal(await git(chat.path, 'symbolic-ref', '--short', 'HEAD'), 'feat/x', 'the tree stays as the chat left it')
  const slot = await slotAt(harness, 'app-01')
  assert.equal(slot.state, 'leased')
  assert.equal(slot.lease?.branch, 'agent/chat')
  await harness.service.shutdown()
})

test('a chat that was moved away and back opens in its held worktree when its agent had switched branches', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  await git(chat.path, 'switch', '-q', '-c', 'feat/x')
  await writeFile(join(chat.path, 'wip.txt'), 'unsaved\n')
  const bundle = join(caseDir, 'move.bundle')
  const { root, ...work } = await packWork({ folder: chat.path, id: 'move', outFile: bundle })
  // The chat that was left behind is settled, and a sweep finds its worktree unused.
  await returnAll(harness)
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')

  const back = await unpackWork({
    projectFolder: repo,
    id: 'move',
    bundle,
    work,
    worktreePath: join(caseDir, 'not-made'),
    left: [{ path: root, branch: work.branch, tip: work.tip, tree: work.tree }],
    owner: 'agent-back',
    holdFolder: async () => null,
  })
  assert.equal(back.reused, true)
  // The chat that arrives keeps the record of the one that left, which names the lease's branch.
  assert.deepEqual(await guardFor(harness, chat.path, 'agent/chat')(), { ok: true })
  assert.equal(await readFile(join(chat.path, 'wip.txt'), 'utf8'), 'unsaved\n')
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased')
})

test('a held worktree is never given to an earlier chat of the same slot, nor once its branch was changed', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const earlier = await lease(harness, 'earlier')
  await returnAll(harness)
  const chat = await heldOnAnotherBranch(harness)
  assert.equal(chat.path, earlier.path, 'the slot was reused')

  const refused = await guardFor(harness, chat.path, 'agent/earlier')()
  assert.equal(refused.ok, false)
  assert.match(refused.ok ? '' : refused.message, /still has unsaved changes/)
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')

  // Someone took the tree to another branch while it was held: it is no longer as the chat left it.
  await git(chat.path, 'switch', '-q', '-c', 'someone/else')
  assert.equal((await guardFor(harness, chat.path, 'agent/chat')()).ok, false)
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')
  assert.equal(await readFile(join(chat.path, 'wip.txt'), 'utf8'), 'unsaved\n')
})

test('a slot is not given back to its chat over ignored files a later agent left where the chat’s branch tracks one', async () => {
  const harness = makeService()
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  // The chat's branch tracks a file the default branch ignores.
  await writeFile(join(chat.path, '.env'), 'CHAT=1\n')
  await git(chat.path, 'add', '-f', '.env')
  await git(chat.path, 'commit', '-q', '-m', 'track env')
  await returnAll(harness)
  // A later agent in the same slot writes its own, ignored there.
  const other = await lease(harness, 'other')
  assert.equal(other.path, chat.path)
  await writeFile(join(other.path, '.env'), 'OTHER=1\n')
  await returnAll(harness)

  const restored = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(restored.ok, false)
  assert.match(restored.ok ? '' : restored.message, /ignored files that its branch would overwrite \(\.env\)/)
  assert.equal(await readFile(join(chat.path, '.env'), 'utf8'), 'OTHER=1\n', 'the later agent’s file is untouched')
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
})

test('a pool holds no more worktrees than its limit, and lowering the limit removes idle ones', async () => {
  const harness = makeService()
  await harness.service.updateSettings({ maxSlots: 2 })
  await lease(harness, 'one')
  await lease(harness, 'two')
  const third = await harness.service.lease({ repoRoot: repo, name: 'three' })
  assert.equal(third.ok, false)
  assert.equal(third.ok ? null : third.reason, 'full', 'the caller makes a plain worktree instead')

  await harness.service.updateSettings({ maxSlots: 12 })
  await lease(harness, 'three')
  await returnAll(harness)
  assert.equal((await snapshot(harness)).slots.length, 3, 'three idle, within keepIdle')
  await harness.service.updateSettings({ maxSlots: 2 })
  assert.equal((await snapshot(harness)).slots.length, 2, 'the limit applies at once')
})

test('past the disk limit the least recently used idle slots go first; one in use never does', async () => {
  const harness = makeService({ measure: fakeMeasure(GB) })
  const a = await lease(harness, 'a')
  const b = await lease(harness, 'b')
  const c = await lease(harness, 'c')
  harness.clock.offset += 2 * HOUR
  await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [b.path, c.path], agentIds: new Set() })
  harness.clock.offset += 60_000
  await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [c.path], agentIds: new Set() })
  // a went back before b, so a is the least recently used. 3 GB measured.
  await harness.service.measure()
  assert.equal((await snapshot(harness)).slots.length, 3, 'no limit, nothing removed')

  await harness.service.updateSettings({ diskLimitGb: 2.5 })
  const slots = (await snapshot(harness)).slots
  assert.deepEqual(slots.map((slot) => slot.path).sort(), [b.path, c.path].sort())
  assert.equal(await exists(a.path), false)

  await harness.service.updateSettings({ diskLimitGb: 0.5 })
  const left = (await snapshot(harness)).slots
  assert.deepEqual(
    left.map((slot) => [slot.path, slot.state]),
    [[c.path, 'leased']],
    'over the limit still, but a slot in use is never removed',
  )
})

test('clearing an idle slot deletes its ignored files and keeps it; a slot remembers its uses and last branch', async () => {
  const harness = makeService()
  const first = await lease(harness, 'first')
  await mkdir(join(first.path, 'node_modules', 'pkg'), { recursive: true })
  await writeFile(join(first.path, 'node_modules', 'pkg', 'index.js'), 'x\n')
  await returnAll(harness)
  const idle = await slotAt(harness, 'app-01')
  assert.equal(idle.uses, 1)
  assert.equal(idle.lastBranch, 'agent/first')
  assert.equal(idle.lease, null)

  const leasedSlot = await lease(harness, 'second', { agentId: 'agent-7' })
  const leasedView = await slotAt(harness, 'app-01')
  assert.equal(leasedView.uses, 2)
  assert.equal(leasedView.lease?.agentId, 'agent-7')
  const refused = await harness.service.action({ kind: 'clear-ignored', repoRoot: repo, slotId: 'app-01' })
  assert.equal(refused.ok, false, 'never while it is leased')
  assert.equal(await exists(join(leasedSlot.path, 'node_modules', 'pkg', 'index.js')), true)

  await harness.service.release(leasedSlot.leaseId)
  const cleared = await harness.service.action({ kind: 'clear-ignored', repoRoot: repo, slotId: 'app-01' })
  assert.equal(cleared.ok, true, cleared.message ?? '')
  assert.equal(await exists(join(first.path, 'node_modules')), false)
  assert.equal(await exists(join(first.path, 'README.md')), true, 'tracked files stay')
  const after = await slotAt(harness, 'app-01')
  assert.equal(after.state, 'idle')
  assert.equal(after.size?.bytes, GB, 'measured again')
})

test('removing a worktree outside the pool from Settings is checked as an eviction is', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'pooled')
  const live: string[] = []
  const inventory = createWorktreeInventory({
    pool: harness.service,
    livePaths: () => live,
    removeWorktree: removeGitWorktree,
  })
  const byHand = join(caseDir, 'by-hand')
  await git(repo, 'worktree', 'add', '-q', '-b', 'feature/by-hand', byHand, 'origin/main')

  const pooled = await inventory.removeOther({ repoRoot: repo, path: leased.path })
  assert.equal(pooled.ok, false, 'a pool slot is the pool’s to remove')

  live.push(join(byHand, 'src'))
  const working = await inventory.removeOther({ repoRoot: repo, path: byHand })
  assert.equal(working.ok, false)
  assert.match(working.message ?? '', /working in it/)
  live.length = 0

  // An edited `.env` is ignored, so git status never shows it.
  await writeFile(join(byHand, '.env'), 'TOKEN=mine\n')
  const kept = await inventory.removeOther({ repoRoot: repo, path: byHand })
  assert.equal(kept.ok, false)
  assert.match(kept.message ?? '', /\.env/)
  assert.equal(await exists(byHand), true)

  await rm(join(byHand, '.env'))
  const removed = await inventory.removeOther({ repoRoot: repo, path: byHand })
  assert.equal(removed.ok, true, removed.message ?? '')
  assert.equal(await exists(byHand), false)
  assert.equal(await git(repo, 'branch', '--list', 'feature/by-hand'), 'feature/by-hand', 'the branch is kept')
})

test('the inventory lists every worktree but the checkout, with pool slots, merge state, changes and sizes', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'pooled')
  // A worktree made by hand whose branch is merged (it adds nothing), and one
  // with a commit of its own and an uncommitted file.
  const merged = join(caseDir, 'by-hand-merged')
  await git(repo, 'worktree', 'add', '-q', '-b', 'feature/merged', merged, 'origin/main')
  const unmerged = join(caseDir, 'by-hand-unmerged')
  await git(repo, 'worktree', 'add', '-q', '-b', 'feature/unmerged', unmerged, 'origin/main')
  await writeFile(join(unmerged, 'new.txt'), 'new\n')
  await git(unmerged, 'add', 'new.txt')
  await git(unmerged, 'commit', '-q', '-m', 'new')
  await writeFile(join(unmerged, 'draft.txt'), 'draft\n')

  const sizes = new Map([[merged, 2 * GB]])
  const inventory = createWorktreeInventory({ pool: harness.service, measure: fakeMeasure(GB, sizes) })
  const before = await inventory.read({ repoRoots: [join(leased.path)] })
  assert.equal(before.measuredAt, null, 'nothing measured until asked')

  const read = await inventory.read({ repoRoots: [repo], measure: true })
  assert.equal(read.projects.length, 1, 'the slot and the checkout are one project')
  const project = read.projects[0]
  assert.equal(project.defaultRef, 'origin/main')
  assert.equal(project.pool?.slots.length, 1)
  const byPath = new Map(project.worktrees.map((entry) => [entry.path, entry]))
  assert.equal(byPath.has(repo), false, 'the main checkout is not listed')

  const slot = byPath.get(leased.path)
  assert.equal(slot?.slotId, 'app-01')
  assert.equal(slot?.size?.bytes, GB, 'the pool measured its slot')

  const mergedEntry = byPath.get(merged)
  assert.equal(mergedEntry?.slotId, null)
  assert.equal(mergedEntry?.merged, true)
  assert.equal(mergedEntry?.changedPaths, 0)
  assert.equal(mergedEntry?.size?.bytes, 2 * GB)

  const unmergedEntry = byPath.get(unmerged)
  assert.equal(unmergedEntry?.merged, false)
  assert.equal(unmergedEntry?.uniqueCommits, 1)
  assert.equal(unmergedEntry?.changedPaths, 1)
  assert.deepEqual(unmergedEntry?.changes, [{ code: '??', path: 'draft.txt' }])
  assert.ok(read.measuredAt !== null)

  // Sizes stay known after, without measuring again.
  const again = await inventory.read({ repoRoots: [repo] })
  assert.equal(again.projects[0].worktrees.find((entry) => entry.path === merged)?.size?.bytes, 2 * GB)
})

test('a ready slot unused for a day goes, kept number or not; one in use never does', async () => {
  const harness = makeService()
  const idle = await lease(harness, 'idle')
  const busy = await lease(harness, 'busy')
  harness.clock.offset += 2 * HOUR
  await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [busy.path], agentIds: new Set() })
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle', 'within keepIdle, it stays for now')

  harness.clock.offset += 23 * HOUR
  await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [busy.path], agentIds: new Set() })
  assert.equal((await snapshot(harness)).slots.length, 2, 'not a day yet')

  harness.clock.offset += 2 * HOUR
  await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [busy.path], agentIds: new Set() })
  const slots = (await snapshot(harness)).slots
  assert.deepEqual(
    slots.map((slot) => slot.path),
    [busy.path],
    'the sweep removes the one a day unused; the leased one stays',
  )
  assert.equal(await exists(idle.path), false)
})

// ── Giving back slots whose chat still exists ──────────────────────────────

/** A worktree chat whose folder is `leased`'s slot, on its branch: idle and off screen unless told otherwise. */
function chatOn(
  leased: { path: string; branch: string },
  workspaceId: string,
  patch: Partial<PoolChat> = {},
): PoolChat {
  return {
    workspaceId,
    folderPath: leased.path,
    branch: leased.branch,
    otherPaths: [],
    open: false,
    lastActiveAt: null,
    ...patch,
  }
}

/** The cleanup's sweep with `paths` still on record, the clock first moved on by `hours`. */
async function sweep(
  harness: Harness,
  paths: string[],
  hours = 0,
  agents: { agentIds?: ReadonlySet<string>; agentKeys?: ReadonlySet<string> } = {},
) {
  harness.clock.offset += hours * HOUR
  return harness.service.returnUnused({ repoRoot: repo, protectedPaths: paths, agentIds: new Set(), ...agents })
}

test('a full pool gives back a clean, idle chat’s slot to lease, keeping the chat’s branch and its path', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  const first = await lease(harness, 'first')
  const second = await lease(harness, 'second')
  harness.chats!.push(chatOn(first, 'ws-1'), chatOn(second, 'ws-2'))
  harness.clock.offset += 2 * HOUR

  const third = await lease(harness, 'third')
  assert.equal(third.created, true)
  assert.notEqual(third.path, first.path, 'the path stays its chat’s, not the next lease’s')
  assert.equal(await exists(first.path), false, 'the least recently used one was removed to make room')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/first'), 'its branch is kept')
  assert.deepEqual(harness.givenBack, [first.path], 'its chat is told, so opening it brings the worktree back')
  assert.equal(await git(second.path, 'branch', '--show-current'), 'agent/second', 'the other chat is untouched')
  assert.equal((await snapshot(harness)).slots.length, 2, 'the pool is still within its limit')
})

test('a full pool takes back slots an agent leased for itself and is done with, whatever build output they hold', async () => {
  // An agent fanning work out leased every slot, and each branch merged; the
  // agent's chat lives on. Their test and build output kept every one.
  await appendFile(join(repo, '.git', 'info', 'exclude'), '.e2e/\ntest-results/\n')
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  const leases = []
  for (const name of ['first', 'second']) {
    const leased = await harness.service.lease({
      repoRoot: repo,
      name,
      owner: 'agent-1',
      agentId: 'agent-1',
      workspaceId: 'ws-1',
    })
    assert.ok(leased.ok)
    await mkdir(join(leased.path, '.e2e'), { recursive: true })
    await writeFile(join(leased.path, '.e2e', 'report.html'), '<p>ok</p>\n')
    await mkdir(join(leased.path, 'test-results'), { recursive: true })
    await writeFile(join(leased.path, 'test-results', 'trace.zip'), 'x\n')
    leases.push(leased)
  }
  harness.chats!.push({
    workspaceId: 'ws-1',
    folderPath: repo,
    branch: null,
    otherPaths: [],
    open: false,
    lastActiveAt: null,
  })
  harness.clock.offset += 2 * HOUR

  const next = await harness.service.lease({ repoRoot: repo, name: 'next' })
  assert.equal(next.ok, true, next.ok ? '' : next.message)
  assert.equal((await snapshot(harness)).slots.length, 2, 'the pool is still within its limit')
  assert.equal(await exists(leases[0]!.path), false, 'the least recently used one went to make room')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/first'), 'its branch is kept')

  // The cleanup's sweep gives the other back once it has sat for the idle period.
  const agents = { agentIds: new Set(['agent-1']), agentKeys: new Set([agentLeaseKey('ws-1', 'agent-1')]) }
  const swept = await sweep(harness, [repo], 3, agents)
  assert.deepEqual(
    swept.filter((entry) => entry.branch === 'agent/second').map((entry) => entry.verdict),
    ['returned'],
  )
  assert.equal(await exists(leases[1]!.path), false)
})

test('a full pool refuses only when no slot can be given back, naming each slot and what holds it', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 5 })
  const dirty = await lease(harness, 'dirty')
  const unpushed = await lease(harness, 'unpushed')
  const working = await lease(harness, 'working')
  const terminal = await lease(harness, 'terminal')
  const onScreen = await lease(harness, 'on-screen')
  harness.chats!.push(
    chatOn(dirty, 'ws-1'),
    chatOn(unpushed, 'ws-2'),
    chatOn(working, 'ws-3'),
    chatOn(terminal, 'ws-4'),
    chatOn(onScreen, 'ws-5', { open: true }),
  )
  await writeFile(join(dirty.path, 'notes.txt'), 'wip\n')
  await writeFile(join(unpushed.path, 'feature.txt'), 'feature\n')
  await git(unpushed.path, 'add', 'feature.txt')
  await git(unpushed.path, 'commit', '-q', '-m', 'feature')
  harness.sessions.push(working.path)
  harness.live.push(terminal.path)
  harness.clock.offset += 2 * HOUR

  const refused = await harness.service.lease({ repoRoot: repo, name: 'sixth' })
  assert.equal(refused.ok ? null : refused.reason, 'full')
  const message = refused.ok ? '' : refused.message
  assert.match(message, /All 5 worktrees are in use/)
  assert.match(message, /app-01 \(agent\/dirty\): 1 uncommitted change;/)
  assert.match(message, /app-02 \(agent\/unpushed\): it has commits that aren’t pushed/)
  assert.match(message, /app-03 \(agent\/working\): an agent is working in it/)
  assert.match(message, /app-04 \(agent\/terminal\): a terminal is open in it/)
  assert.match(message, /app-05 \(agent\/on-screen\): its chat is open on screen/)
  for (const leased of [dirty, unpushed, working, terminal, onScreen]) {
    assert.equal(await git(leased.path, 'branch', '--show-current'), leased.branch, `${leased.branch} is untouched`)
  }
  assert.equal(await readFile(join(dirty.path, 'notes.txt'), 'utf8'), 'wip\n')
  assert.deepEqual(harness.givenBack, [])
})

test('the sweep gives back a clean, pushed slot whose chat still exists once it has sat unused for the idle period, not before', async () => {
  const harness = makeService({ chats: [] })
  const chat = await lease(harness, 'chat')
  harness.chats!.push(chatOn(chat, 'ws-1'))
  await mkdir(join(chat.path, 'node_modules', 'dep'), { recursive: true })
  await writeFile(join(chat.path, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')
  await writeFile(join(chat.path, 'feature.txt'), 'feature\n')
  await git(chat.path, 'add', 'feature.txt')
  await git(chat.path, 'commit', '-q', '-m', 'feature')
  await git(chat.path, 'push', '-q', 'origin', 'agent/chat')

  let swept = await sweep(harness, [chat.path], 1)
  assert.equal(swept[0]?.verdict, 'in-use')
  assert.match(swept[0]?.detail ?? '', /^used 60 minutes ago$/)
  await harness.service.updateSettings({ idleReturnMinutes: 240 })
  swept = await sweep(harness, [chat.path], 2)
  assert.equal(swept[0]?.verdict, 'in-use', 'three hours is within a four-hour period')

  await harness.service.updateSettings({ idleReturnMinutes: 120 })
  swept = await sweep(harness, [chat.path])
  assert.equal(swept[0]?.verdict, 'returned')
  const slot = await slotAt(harness, 'app-01')
  assert.equal(slot.state, 'idle')
  assert.equal(slot.parked?.branch, 'agent/chat', 'kept for its chat')
  assert.equal(await git(chat.path, 'branch', '--show-current'), '', 'detached')
  assert.equal(await lockReason(chat.path), null, 'unlocked')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/chat'), 'the branch is kept')
  assert.equal(await exists(join(chat.path, 'node_modules', 'dep', 'index.js')), true, 'nothing in it is removed')
  assert.deepEqual(harness.givenBack, [chat.path])
})

test('the sweep keeps a slot whose chat still exists while it is dirty, unpushed, running, on screen or recently used', async () => {
  const harness = makeService({ chats: [] })
  const dirty = await lease(harness, 'dirty')
  const hidden = await lease(harness, 'hidden')
  const unpushed = await lease(harness, 'unpushed')
  const working = await lease(harness, 'working')
  const terminal = await lease(harness, 'terminal')
  const onScreen = await lease(harness, 'on-screen')
  const recent = await lease(harness, 'recent')
  const all = [dirty, hidden, unpushed, working, terminal, onScreen, recent]
  harness.chats!.push(...all.map((leased, index) => chatOn(leased, `ws-${index}`, { open: leased === onScreen })))
  await writeFile(join(dirty.path, 'README.md'), '# changed\n')
  await git(hidden.path, 'update-index', '--assume-unchanged', 'README.md')
  await writeFile(join(hidden.path, 'README.md'), '# hidden edit\n')
  await writeFile(join(unpushed.path, 'feature.txt'), 'feature\n')
  await git(unpushed.path, 'add', 'feature.txt')
  await git(unpushed.path, 'commit', '-q', '-m', 'feature')
  harness.sessions.push(working.path)
  harness.live.push(terminal.path)
  harness.clock.offset += 3 * HOUR
  // Its chat said something half an hour ago.
  harness.chats!.find((chat) => chat.folderPath === recent.path)!.lastActiveAt =
    Date.now() + harness.clock.offset - HOUR / 2

  const swept = await sweep(
    harness,
    all.map((leased) => leased.path),
  )
  const why = (leased: { path: string }) => swept.find((entry) => entry.path === leased.path)
  for (const leased of all) assert.equal(why(leased)?.verdict, 'in-use', leased.path)
  assert.equal(why(dirty)?.detail, '1 uncommitted change')
  assert.match(why(hidden)?.detail ?? '', /^changes that git status doesn’t show: README\.md$/)
  assert.equal(why(unpushed)?.detail, 'it has commits that aren’t pushed')
  assert.equal(why(working)?.detail, 'an agent is working in it')
  assert.equal(why(terminal)?.detail, 'a terminal is open in it')
  assert.equal(why(onScreen)?.detail, 'its chat is open on screen')
  assert.equal(why(recent)?.detail, 'used 30 minutes ago')
  for (const leased of all) {
    assert.equal(await git(leased.path, 'branch', '--show-current'), leased.branch, `${leased.branch} is still leased`)
  }
  assert.deepEqual(harness.givenBack, [])
})

test('a squash-merged branch whose remote branch is gone holds nothing only it has, and its slot is given back', async () => {
  const harness = makeService({ chats: [] })
  const chat = await lease(harness, 'merged')
  harness.chats!.push(chatOn(chat, 'ws-1'))
  await writeFile(join(chat.path, 'feature.txt'), 'feature\n')
  await git(chat.path, 'add', 'feature.txt')
  await git(chat.path, 'commit', '-q', '-m', 'feature')
  // The pull request landed as one new commit on main; no remote branch has the chat's own commit.
  await pushToOrigin('feature.txt', 'feature\n')
  await git(repo, 'fetch', '-q', 'origin')
  const swept = await sweep(harness, [chat.path], 3)
  assert.equal(swept[0]?.verdict, 'returned', swept[0]?.detail ?? '')
})

test('a chat whose idle slot was given back gets it again on its branch, at the same path, when it comes back', async () => {
  const harness = makeService({ chats: [] })
  installWorktreePool(harness.service)
  const chat = await lease(harness, 'chat')
  harness.chats!.push(chatOn(chat, 'ws-1'))
  await mkdir(join(chat.path, 'node_modules', 'dep'), { recursive: true })
  await writeFile(join(chat.path, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')
  assert.equal((await sweep(harness, [chat.path], 3))[0]?.verdict, 'returned')
  assert.equal(harness.service.awaitsChat(chat.path, 'agent/chat'), true, 'a turn in it would bring it back first')

  // Kept for the chat: another lease makes a slot of its own rather than take it.
  const other = await lease(harness, 'other')
  assert.notEqual(other.path, chat.path)

  const restored = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: 'agent/chat' })
  assert.equal(restored.ok, true, restored.ok ? '' : restored.message)
  assert.equal(await git(chat.path, 'branch', '--show-current'), 'agent/chat')
  assert.equal(await exists(join(chat.path, 'node_modules', 'dep', 'index.js')), true, 'as warm as it was left')
  const slot = await slotAt(harness, 'app-01')
  assert.equal(slot.state, 'leased')
  assert.equal(slot.lease?.branch, 'agent/chat')
  assert.equal(slot.parked, null)
  assert.equal(harness.service.awaitsChat(chat.path, 'agent/chat'), false)
})

test('a chat whose given-back slot was removed for room comes back to the same path: in the pool, or outside it when off', async () => {
  const harness = makeService({ chats: [] })
  installWorktreePool(harness.service)
  await harness.service.updateSettings({ maxSlots: 2 })
  const first = await lease(harness, 'first')
  const second = await lease(harness, 'second')
  harness.chats!.push(chatOn(first, 'ws-1'), chatOn(second, 'ws-2', { open: true }))
  harness.clock.offset += 2 * HOUR
  await lease(harness, 'third')
  assert.equal(await exists(first.path), false, 'removed to make room')
  assert.equal(harness.service.reservesPath(first.path), true)

  // A new lease never takes the path kept for the chat.
  await harness.service.updateSettings({ maxSlots: 4 })
  const fourth = await lease(harness, 'fourth')
  assert.notEqual(fourth.path, first.path)

  const restored = await restoreGitWorktree({ repoRoot: repo, path: first.path, branchName: 'agent/first' })
  assert.equal(restored.ok, true, restored.ok ? '' : restored.message)
  assert.equal(await git(first.path, 'branch', '--show-current'), 'agent/first')
  assert.equal((await slotAt(harness, 'app-01')).state, 'leased', 'a pool slot again, at its old path')
  assert.notEqual(await lockReason(first.path), null, 'locked as in use')
  assert.equal(harness.service.reservesPath(first.path), false)

  // Given back and removed again, with the pool turned off meanwhile: a plain
  // worktree at the same path.
  const again = await sweep(harness, [first.path, second.path], 3)
  assert.equal(again.find((entry) => entry.path === first.path)?.verdict, 'returned')
  await harness.service.updateSettings({ enabled: false })
  assert.equal(await exists(first.path), false, 'turning the pool off removed it')
  const plain = await restoreGitWorktree({ repoRoot: repo, path: first.path, branchName: 'agent/first' })
  assert.equal(plain.ok, true, plain.ok ? '' : plain.message)
  assert.equal(await git(first.path, 'branch', '--show-current'), 'agent/first')
  assert.equal(harness.service.ownsPath(first.path), false, 'outside the pool')
})

test('a slot kept for a chat becomes anyone’s once the chat is gone', async () => {
  const harness = makeService({ chats: [] })
  const chat = await lease(harness, 'chat')
  harness.chats!.push(chatOn(chat, 'ws-1'))
  assert.equal((await sweep(harness, [chat.path], 3))[0]?.verdict, 'returned')
  assert.equal((await slotAt(harness, 'app-01')).parked?.branch, 'agent/chat')
  // The chat settled: nothing on record names the path now.
  harness.chats!.splice(0)
  await sweep(harness, [])
  assert.equal((await slotAt(harness, 'app-01')).parked, null)
  const next = await lease(harness, 'next')
  assert.equal(next.path, chat.path, 'reused')
})

test('a slot an agent leased for itself is taken back while its chat is idle, never while that chat runs a turn', async () => {
  const harness = makeService({ chats: [] })
  const leased = await harness.service.lease({
    repoRoot: repo,
    name: 'mcp',
    owner: 'agent-1',
    agentId: 'agent-1',
    workspaceId: 'ws-1',
  })
  assert.ok(leased.ok)
  // The agent's chat works in the project's own checkout.
  harness.chats!.push({
    workspaceId: 'ws-1',
    folderPath: repo,
    branch: null,
    otherPaths: [],
    open: false,
    lastActiveAt: null,
  })
  harness.sessions.push(repo)
  const agents = { agentIds: new Set(['agent-1']), agentKeys: new Set([agentLeaseKey('ws-1', 'agent-1')]) }
  let swept = await sweep(harness, [repo], 3, agents)
  assert.equal(swept[0]?.verdict, 'in-use')
  assert.equal(swept[0]?.detail, 'its chat’s agent is working')

  harness.sessions.splice(0)
  swept = await sweep(harness, [repo], 0, agents)
  assert.equal(swept[0]?.verdict, 'returned')
  assert.equal(await exists(leased.path), false, 'removed, so the agent finds it gone rather than detached')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/mcp'), 'its branch is kept')
  const next = await lease(harness, 'next')
  assert.notEqual(next.path, leased.path, 'its path is not handed to another agent while it exists')
})

// ── Slots whose owner is done with them ──────────────────────────────────

/** A scheduled run's worktree chat: leased on the run's branch, with the branch as its owner until an agent has one. */
async function scheduledRun(harness: Harness, branch: string) {
  const leased = await harness.service.lease({ repoRoot: repo, name: branch, branch, owner: branch })
  assert.equal(leased.ok, true, leased.ok ? '' : `${leased.reason}: ${leased.message}`)
  return leased as Extract<typeof leased, { ok: true }>
}

/**
 * Commit `content` to `file` in a slot. Its message is not the one
 * `pushToOrigin` writes: the same change, parent, author and second would be
 * the very same commit, an ancestor of main rather than a copy of one.
 */
async function commitIn(path: string, file: string, content: string): Promise<void> {
  await writeFile(join(path, file), content)
  await git(path, 'add', file)
  await git(path, 'commit', '-q', '-m', `${file}, in the slot`)
}

test('a finished scheduled run whose agent moved to a branch of its own gives its slot back on that branch, and its chat comes back there', async () => {
  const harness = makeService({ chats: [] })
  installWorktreePool(harness.service)
  const run = await scheduledRun(harness, 'agent/scheduled-20261017-012100')
  harness.chats!.push(chatOn(run, 'ws-run', { name: 'Nightly fixes' }))
  // The run named its pull request's branch, pushed it, and the pull request merged.
  await git(run.path, 'switch', '-q', '-c', 'agent/daily-low')
  await commitIn(run.path, 'fix.txt', 'fix\n')
  await git(run.path, 'push', '-q', 'origin', 'agent/daily-low')
  await git(run.path, 'push', '-q', 'origin', 'agent/daily-low:main')
  await git(repo, 'fetch', '-q', 'origin')

  const swept = await sweep(harness, [run.path], 3)
  assert.equal(swept[0]?.verdict, 'returned', swept[0]?.detail ?? '')
  const slot = await slotAt(harness, 'app-01')
  assert.equal(slot.parked?.branch, 'agent/daily-low', 'kept on the branch its work is on')
  assert.equal(slot.lastBranch, 'agent/daily-low')
  assert.deepEqual(harness.givenBackOn, [
    { path: run.path, branch: 'agent/daily-low', leaseBranch: 'agent/scheduled-20261017-012100' },
  ])
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/daily-low'), 'its branch is kept')

  // Its chat, moved to that branch (server/core/studio-worktree-pool.ts), brings it back there.
  assert.equal(harness.service.awaitsChat(run.path, 'agent/daily-low'), true)
  const restored = await restoreGitWorktree({ repoRoot: repo, path: run.path, branchName: 'agent/daily-low' })
  assert.equal(restored.ok, true, restored.ok ? '' : restored.message)
  assert.equal(await git(run.path, 'branch', '--show-current'), 'agent/daily-low')
  assert.equal((await slotAt(harness, 'app-01')).lease?.branch, 'agent/daily-low')
})

test('a slot whose agent moved to another branch is still kept while it is dirty, has a commit nowhere else, or is detached', async () => {
  const harness = makeService({ chats: [] })
  const dirty = await scheduledRun(harness, 'agent/scheduled-dirty')
  const unpushed = await scheduledRun(harness, 'agent/scheduled-unpushed')
  const detached = await scheduledRun(harness, 'agent/scheduled-detached')
  harness.chats!.push(chatOn(dirty, 'ws-1'), chatOn(unpushed, 'ws-2'), chatOn(detached, 'ws-3'))
  await git(dirty.path, 'switch', '-q', '-c', 'agent/dirty-work')
  await writeFile(join(dirty.path, 'README.md'), '# changed\n')
  await git(unpushed.path, 'switch', '-q', '-c', 'agent/unpushed-work')
  await commitIn(unpushed.path, 'feature.txt', 'feature\n')
  await git(detached.path, 'switch', '-q', '--detach')

  const swept = await sweep(harness, [dirty.path, unpushed.path, detached.path], 3)
  const why = (leased: { path: string }) => swept.find((entry) => entry.path === leased.path)
  assert.equal(why(dirty)?.verdict, 'in-use')
  assert.equal(why(dirty)?.detail, '1 uncommitted change')
  assert.equal(why(unpushed)?.detail, 'it has commits that aren’t pushed')
  assert.equal(why(detached)?.detail, 'it is on a detached HEAD, not agent/scheduled-detached')
  assert.equal(await readFile(join(dirty.path, 'README.md'), 'utf8'), '# changed\n')
  assert.equal(await git(unpushed.path, 'branch', '--show-current'), 'agent/unpushed-work')
  assert.deepEqual(harness.givenBack, [])
})

test('a commit cherry-picked onto the default branch and edited there since holds nothing only it has; a commit of its own does', async () => {
  const harness = makeService({ chats: [] })
  const picked = await lease(harness, 'picked')
  const own = await lease(harness, 'own')
  harness.chats!.push(chatOn(picked, 'ws-1'), chatOn(own, 'ws-2'))
  await commitIn(picked.path, 'README.md', '# app v2\n')
  await commitIn(own.path, 'own.txt', 'only here\n')
  // The same change landed on main under another commit, and main has edited
  // that line again since: merging the branch in would conflict, though
  // nothing on it is new.
  await pushToOrigin('README.md', '# app v2\n')
  await pushToOrigin('README.md', '# app v3\n')
  await git(repo, 'fetch', '-q', 'origin')

  const swept = await sweep(harness, [picked.path, own.path], 3)
  const why = (leased: { path: string }) => swept.find((entry) => entry.path === leased.path)
  assert.equal(why(picked)?.verdict, 'returned', why(picked)?.detail ?? '')
  assert.equal(why(own)?.verdict, 'in-use')
  assert.equal(why(own)?.detail, 'it has commits that aren’t pushed')
  assert.equal(await git(own.path, 'branch', '--show-current'), 'agent/own')
})

test('a full pool takes the slot of a chat that ended minutes ago, without waiting out the idle period', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  const ended = await lease(harness, 'ended')
  const open = await lease(harness, 'open')
  harness.chats!.push(chatOn(ended, 'ws-1'), chatOn(open, 'ws-2', { open: true }))
  // Seen in use by a sweep, so neither is a lease made moments ago.
  await sweep(harness, [ended.path, open.path])
  // Its chat settled two minutes ago: nothing on record works in it now.
  harness.chats!.splice(0, 1)
  harness.clock.offset += 2 * 60_000

  const third = await lease(harness, 'third')
  assert.notEqual(third.path, ended.path)
  assert.equal(await exists(ended.path), false, 'removed to make room')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/ended'), 'its branch is kept')
  assert.equal(await git(open.path, 'branch', '--show-current'), 'agent/open', 'the open chat is untouched')
})

test('a full pool with one slot a finished scheduled run moved off its branch leases that slot’s place', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  const run = await scheduledRun(harness, 'agent/scheduled-20261021-010000')
  const dirty = await lease(harness, 'dirty')
  harness.chats!.push(chatOn(run, 'ws-run'), chatOn(dirty, 'ws-2'))
  await git(run.path, 'switch', '-q', '-c', 'agent/daily-lowmed')
  await commitIn(run.path, 'fix.txt', 'fix\n')
  await git(run.path, 'push', '-q', 'origin', 'agent/daily-lowmed')
  await writeFile(join(dirty.path, 'notes.txt'), 'wip\n')
  harness.clock.offset += 2 * HOUR

  const next = await lease(harness, 'next')
  assert.equal(next.created, true)
  assert.equal(await exists(run.path), false, 'the run’s slot was removed to make room')
  assert.equal(harness.service.reservesPath(run.path), true, 'its path is kept for its chat')
  assert.deepEqual(harness.givenBackOn, [
    { path: run.path, branch: 'agent/daily-lowmed', leaseBranch: 'agent/scheduled-20261021-010000' },
  ])
  assert.equal(await readFile(join(dirty.path, 'notes.txt'), 'utf8'), 'wip\n', 'the dirty slot is untouched')
})

test('a truly full pool says whose each slot is, why it stays, and when one may come free; the tool says what to do instead', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 3 })
  const recent = await lease(harness, 'recent')
  const dirty = await lease(harness, 'dirty')
  const mine = await harness.service.lease({
    repoRoot: repo,
    name: 'mcp',
    owner: 'agent-7',
    agentId: 'agent-7',
    workspaceId: 'ws-3',
  })
  assert.ok(mine.ok)
  harness.chats!.push(chatOn(recent, 'ws-1', { name: 'Fix the login' }), chatOn(dirty, 'ws-2'), {
    ...chatOn(mine, 'ws-3', { name: 'Docs pass', open: true }),
    folderPath: repo,
  })
  await writeFile(join(dirty.path, 'notes.txt'), 'wip\n')
  harness.clock.offset += 2 * HOUR
  // Its chat said something three minutes ago.
  harness.chats![0].lastActiveAt = Date.now() + harness.clock.offset - 3 * 60_000

  const refused = await harness.service.lease({ repoRoot: repo, name: 'fourth' })
  assert.equal(refused.ok ? null : refused.reason, 'full')
  const message = refused.ok ? '' : refused.message
  assert.match(message, /app-01 \(agent\/recent, chat “Fix the login”\): used 3 minutes ago;/)
  assert.match(message, /app-02 \(agent\/dirty\): 1 uncommitted change;/)
  assert.match(message, /app-03 \(agent\/mcp, agent agent-7 in “Docs pass”\): its chat is open on screen\./)
  assert.match(message, / app-01 may come free in 7 minutes, if nothing else is using it\. /)
  assert.equal(refused.ok ? null : refused.retryInMs, 7 * 60_000)

  const tools = createWorktreePoolTools({ pool: harness.service, findWorkspace: () => ({ folderPath: repo }) })
  const answer = await tools[0].handler({ name: 'fifth' }, provenAgent('ws-9', 'agent-9'))
  assert.equal(answer.isError, true)
  const error = (answer.structuredContent as { error: { code: string; message: string } }).error
  assert.equal(error.code, 'unavailable')
  assert.match(error.message, /All 3 worktrees are in use/)
  assert.match(
    error.message,
    /Do not clone the repository or run `git worktree add` instead: call worktree\.lease again in 7 minutes, or tell the person/,
  )
  assert.deepEqual(harness.givenBack, [])
})

// ── Slots nothing holds any more ─────────────────────────────────────────

test('a held slot whose work is gone is looked at again when a lease finds the pool full, and leased as it stands', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  const leased = await lease(harness, 'dirty')
  // The pool's other place, kept by a terminal open in it.
  const busy = await lease(harness, 'busy')
  harness.live.push(busy.path)
  await writeFile(join(leased.path, 'notes.txt'), 'wip\n')
  await mkdir(join(leased.path, 'node_modules', 'dep'), { recursive: true })
  await writeFile(join(leased.path, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')
  assert.equal((await returnAll(harness)).find((entry) => entry.path === leased.path)?.verdict, 'held')
  assert.equal((await slotAt(harness, 'app-01')).state, 'held')

  // Still dirty: the lease is refused, and the slot stays held as it was.
  const since = (await slotAt(harness, 'app-01')).held?.since
  const refused = await harness.service.lease({ repoRoot: repo, name: 'refused' })
  assert.equal(refused.ok ? null : refused.reason, 'full')
  assert.match(refused.ok ? '' : refused.message, /kept with 1 changes for you to commit, stash or discard/)
  assert.equal((await slotAt(harness, 'app-01')).held?.since, since, 'looked at, not held again')

  // Someone deleted the file by hand: the record still says held, the tree does not.
  await rm(join(leased.path, 'notes.txt'))
  const next = await lease(harness, 'next')
  assert.equal(next.path, leased.path, 'the same slot, not a new one')
  assert.equal(await git(next.path, 'branch', '--show-current'), 'agent/next')
  assert.equal(await exists(join(next.path, 'node_modules', 'dep', 'index.js')), true, 'installed files kept')
})

test('the sweep returns a held slot once what held it is gone, and leaves one with work held', async () => {
  const harness = makeService({ chats: [] })
  const cleaned = await lease(harness, 'cleaned')
  const dirty = await lease(harness, 'dirty')
  await writeFile(join(cleaned.path, 'notes.txt'), 'wip\n')
  await writeFile(join(dirty.path, 'notes.txt'), 'wip\n')
  await returnAll(harness)
  await rm(join(cleaned.path, 'notes.txt'))

  const swept = await harness.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds: new Set() })
  assert.deepEqual(
    swept.map((entry) => [entry.path, entry.verdict]),
    [[cleaned.path, 'returned']],
  )
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
  assert.equal((await slotAt(harness, 'app-02')).state, 'held')
  assert.equal(await readFile(join(dirty.path, 'notes.txt'), 'utf8'), 'wip\n')
})

test('build output left in a folder the default branch lacks is no work: the return removes it and the slot comes back', async () => {
  const harness = makeService()
  const leased = await lease(harness, 'sdk-build')
  // A package built on another branch, left behind: its dependencies (ignored),
  // its build and its packed archive (neither ignored).
  const sdk = join(leased.path, 'packages', 'extension-sdk')
  await mkdir(join(sdk, 'node_modules', 'dep'), { recursive: true })
  await writeFile(join(sdk, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')
  await mkdir(join(sdk, 'dist'), { recursive: true })
  await writeFile(join(sdk, 'dist', 'index.js'), 'export {}\n')
  await writeFile(join(sdk, 'extension-sdk-1.0.0.tgz'), 'archive\n')

  const swept = await returnAll(harness)
  assert.equal(swept[0]?.verdict, 'returned', swept[0]?.detail ?? '')
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
  assert.equal(await exists(join(sdk, 'dist', 'index.js')), false, 'the build is removed')
  assert.equal(await exists(join(sdk, 'extension-sdk-1.0.0.tgz')), false, 'the archive is removed')
  assert.equal(await exists(join(sdk, 'node_modules', 'dep', 'index.js')), true, 'ignored files are the pool’s, kept')
  const next = await lease(harness, 'next')
  assert.equal(next.path, leased.path, 'leased again, not held for a person')
})

test('untracked files that are not build output, or build output where the default branch has the folder, are work', async () => {
  await pushToOrigin('packages/app/index.js', 'export {}\n')
  const harness = makeService()
  const source = await lease(harness, 'source')
  const tracked = await lease(harness, 'tracked-folder')
  const rootArchive = await lease(harness, 'root-archive')
  // A new package's source beside its build: the source is work.
  await mkdir(join(source.path, 'packages', 'new', 'dist'), { recursive: true })
  await writeFile(join(source.path, 'packages', 'new', 'dist', 'index.js'), 'export {}\n')
  await writeFile(join(source.path, 'packages', 'new', 'index.ts'), 'export {}\n')
  // An archive in a folder the default branch has.
  await writeFile(join(tracked.path, 'packages', 'app', 'app-1.0.0.tgz'), 'archive\n')
  // An archive at the root, which every branch has.
  await writeFile(join(rootArchive.path, 'app-1.0.0.tgz'), 'archive\n')

  const swept = await returnAll(harness)
  const verdict = (leased: { path: string }) => swept.find((entry) => entry.path === leased.path)?.verdict
  assert.equal(verdict(source), 'held')
  assert.equal((await slotAt(harness, 'app-01')).held?.changedPaths, 1, 'the build beside it does not count')
  assert.equal(verdict(tracked), 'held')
  assert.equal(verdict(rootArchive), 'held')
  assert.equal(await exists(join(source.path, 'packages', 'new', 'dist', 'index.js')), true, 'nothing held is removed')
  assert.equal(await exists(join(tracked.path, 'packages', 'app', 'app-1.0.0.tgz')), true)
})

/** Forget every pool record of the case's repository, as setting an older data folder aside does. */
async function losePoolRecords(): Promise<void> {
  await testDatabaseAt(userData).run('DELETE FROM pool_records WHERE pool_id = ?', [
    poolIdFor(join(repo, '.git'), 'local'),
  ])
}

/** Wait until no slot is still being returned in the background (recovery's returns). */
async function untilReturned(harness: Harness): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (!(await snapshot(harness)).slots.some((slot) => slot.state === 'returning')) return
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20))
  }
  assert.fail('a return started by recovery never finished')
}

test('a slot found without a record, holding only build output the default branch ignores, comes back to the pool', async () => {
  const harness = makeService()
  const old = await lease(harness, 'old')
  await returnAll(harness)
  // Since the slot was left, the default branch gained a package: its source,
  // and a `.gitignore` of its own that ignores the archive its tests pack.
  await pushToOrigin('packages/sdk/.gitignore', 'test-fixtures/*.tgz\n')
  await pushToOrigin('packages/sdk/test-fixtures/README.md', 'fixtures\n')
  await pushToOrigin('packages/sdk/index.ts', 'export {}\n')
  await git(repo, 'fetch', '-q', 'origin')
  // The slot, still at the older commit, holds the archive, which its own
  // tree does not ignore.
  const sdk = join(old.path, 'packages', 'sdk')
  await mkdir(join(sdk, 'test-fixtures'), { recursive: true })
  await writeFile(join(sdk, 'test-fixtures', 'sdk-1.0.0.tgz'), 'archive\n')
  await git(repo, 'worktree', 'lock', '--reason', 'held: dirty', old.path)
  await harness.service.shutdown()
  await losePoolRecords()

  const restarted = makeService()
  // The first lease recovers the pool; the slot found without a record is
  // returned in the background, and this lease takes it if it is back by then.
  const first = await lease(restarted, 'first')
  await untilReturned(restarted)
  if (first.path !== old.path) {
    const slot = await slotAt(restarted, basename(old.path))
    assert.equal(slot.state, 'idle', slot.held?.detail ?? slot.held?.reason ?? '')
    assert.equal(await lockReason(old.path), null, 'unlocked')
  }
  assert.equal(await exists(join(sdk, 'test-fixtures', 'sdk-1.0.0.tgz')), false, 'the archive is removed')

  const next = first.path === old.path ? first : await lease(restarted, 'next')
  assert.equal(next.path, old.path, 'leased again, not held for a person')
  assert.equal(await git(next.path, 'status', '--porcelain'), '')
})

test('a slot found without a record that holds anything the default branch does not account for stays held, untouched', async () => {
  const harness = makeService()
  const edited = await lease(harness, 'edited')
  const notIgnored = await lease(harness, 'not-ignored')
  const unpushed = await lease(harness, 'unpushed')
  await returnAll(harness)
  // The default branch gains a package the slots, at the older commit, lack.
  await pushToOrigin('packages/sdk/index.ts', 'export {}\n')
  await git(repo, 'fetch', '-q', 'origin')
  // A file the default branch tracks, with other content: work.
  await mkdir(join(edited.path, 'packages', 'sdk'), { recursive: true })
  await writeFile(join(edited.path, 'packages', 'sdk', 'index.ts'), 'export const mine = 1\n')
  // An archive where the default branch has the folder and does not ignore it: work.
  await mkdir(join(notIgnored.path, 'packages', 'sdk'), { recursive: true })
  await writeFile(join(notIgnored.path, 'packages', 'sdk', 'sdk-1.0.0.tgz'), 'archive\n')
  // A branch with a commit no remote has.
  await git(unpushed.path, 'switch', '-q', '-c', 'local-only')
  await writeFile(join(unpushed.path, 'local.txt'), 'local\n')
  await git(unpushed.path, 'add', 'local.txt')
  await git(unpushed.path, 'commit', '-q', '-m', 'local')
  await harness.service.shutdown()
  await losePoolRecords()

  const restarted = makeService()
  await lease(restarted, 'first')
  await untilReturned(restarted)
  for (const leased of [edited, notIgnored, unpushed]) {
    const slot = await slotAt(restarted, basename(leased.path))
    assert.equal(slot.state, 'held', basename(leased.path))
  }
  assert.equal(await readFile(join(edited.path, 'packages', 'sdk', 'index.ts'), 'utf8'), 'export const mine = 1\n')
  assert.equal(await exists(join(notIgnored.path, 'packages', 'sdk', 'sdk-1.0.0.tgz')), true)
  assert.equal(await git(unpushed.path, 'branch', '--show-current'), 'local-only')

  // Nor does a sweep let them go: what recovery held is rechecked by
  // recovery's own test, not only by whether the tree reads clean.
  const swept = await restarted.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds: new Set() })
  assert.equal(
    swept.some((entry) => [edited.path, notIgnored.path, unpushed.path].includes(entry.path)),
    false,
    JSON.stringify(swept),
  )
  assert.equal((await slotAt(restarted, basename(unpushed.path))).state, 'held')
  assert.equal(await git(unpushed.path, 'branch', '--show-current'), 'local-only')
})

test('a slot found leased without a record, to no chat, is returned by the next sweep once nothing in it is only there', async () => {
  const harness = makeService()
  const orphan = await lease(harness, 'orphan')
  await writeFile(join(orphan.path, 'work.txt'), 'done\n')
  await git(orphan.path, 'add', 'work.txt')
  await git(orphan.path, 'commit', '-q', '-m', 'work')
  await git(orphan.path, 'push', '-q', 'origin', 'agent/orphan')
  const dirty = await lease(harness, 'dirty')
  await writeFile(join(dirty.path, 'notes.txt'), 'wip\n')
  await harness.service.shutdown()
  await losePoolRecords()

  const restarted = makeService({ chats: [] })
  const first = await lease(restarted, 'first')
  assert.equal((await slotAt(restarted, basename(orphan.path))).state, 'leased', 'adopted as leased, to nobody')
  // The very next sweep, not an hour later: the lease is no new chat's that
  // may not be recorded yet, but one from before the app started.
  const swept = await restarted.service.returnUnused({
    repoRoot: repo,
    protectedPaths: [],
    agentIds: new Set(),
  })
  const verdict = (path: string) => swept.find((entry) => entry.path === path)?.verdict
  assert.equal(verdict(orphan.path), 'returned')
  assert.equal((await slotAt(restarted, basename(orphan.path))).state, 'idle')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/orphan'), 'its branch is kept')
  // One with uncommitted work is held for a person, its work untouched.
  assert.equal(verdict(dirty.path), 'held')
  assert.equal(await readFile(join(dirty.path, 'notes.txt'), 'utf8'), 'wip\n')
  assert.equal(verdict(first.path), 'unclaimed', 'a lease made in this run still waits to be recorded')
})

/**
 * A leased slot moved to a detached HEAD at the commit it was leased on, with
 * the default branch moved on since to add `packages/sdk`, whose own
 * `.gitignore` (or whatever `rules` says) ignores its packed test archives.
 */
async function detachedBehindSdk(
  harness: Harness,
  name: string,
  rules: (seed: string) => Promise<void> = async (seed) => {
    await writeFile(join(seed, 'packages', 'sdk', '.gitignore'), 'test-fixtures/*.tgz\n')
  },
) {
  const leased = await lease(harness, name)
  await git(leased.path, 'switch', '-q', '--detach')
  const seed = join(caseDir, 'pusher')
  if (!(await exists(seed))) await git(caseDir, 'clone', '-q', origin, seed)
  await git(seed, 'pull', '-q', 'origin', 'main')
  await mkdir(join(seed, 'packages', 'sdk', 'test-fixtures'), { recursive: true })
  await writeFile(join(seed, 'packages', 'sdk', 'test-fixtures', 'README.md'), 'fixtures\n')
  await rules(seed)
  await git(seed, 'add', '-A')
  await git(seed, 'commit', '-q', '-m', 'add the sdk')
  await git(seed, 'push', '-q', 'origin', 'HEAD:main')
  await git(repo, 'fetch', '-q', 'origin')
  const archive = join(leased.path, 'packages', 'sdk', 'test-fixtures', 'sdk-1.0.0.tgz')
  await mkdir(dirname(archive), { recursive: true })
  await writeFile(archive, 'archive\n')
  return { leased, archive }
}

test('build output the default branch ignores, in a slot detached at an older commit of it, is no work', async () => {
  const harness = makeService()
  const { leased, archive } = await detachedBehindSdk(harness, 'behind')
  const swept = await returnAll(harness)
  assert.equal(swept[0]?.verdict, 'returned', swept[0]?.detail ?? '')
  assert.equal(await exists(archive), false)
  assert.equal((await lease(harness, 'next')).path, leased.path)
})

test('an archive the default branch tracks in spite of its ignore rule is work', async () => {
  const harness = makeService()
  const { archive } = await detachedBehindSdk(harness, 'tracked', async (seed) => {
    await writeFile(join(seed, 'packages', 'sdk', '.gitignore'), 'test-fixtures/*.tgz\n')
    await writeFile(join(seed, 'packages', 'sdk', 'test-fixtures', 'sdk-1.0.0.tgz'), 'pinned\n')
    await git(seed, 'add', '-f', 'packages/sdk/test-fixtures/sdk-1.0.0.tgz')
  })
  assert.equal((await returnAll(harness))[0]?.verdict, 'held')
  assert.equal(await readFile(archive, 'utf8'), 'archive\n')
})

test('where the repository ignores case, an archive the default branch tracks in another case is work', async () => {
  // As on a Mac's file system; set here so the case is the same everywhere.
  await git(repo, 'config', 'core.ignoreCase', 'true')
  const harness = makeService()
  const { leased } = await detachedBehindSdk(harness, 'cased', async (seed) => {
    await writeFile(join(seed, 'packages', 'sdk', '.gitignore'), 'test-fixtures/*.tgz\n')
    await writeFile(join(seed, 'packages', 'sdk', 'test-fixtures', 'input.tgz'), 'pinned\n')
    await git(seed, 'add', '-f', 'packages/sdk/test-fixtures/input.tgz')
  })
  const mine = join(leased.path, 'packages', 'sdk', 'test-fixtures', 'INPUT.tgz')
  await writeFile(mine, 'mine\n')
  assert.equal((await returnAll(harness))[0]?.verdict, 'held')
  assert.equal(await readFile(mine, 'utf8'), 'mine\n')
})

test('a .gitignore the default branch has as a link is no rule of its', async () => {
  const harness = makeService()
  const { archive } = await detachedBehindSdk(harness, 'linked', async (seed) => {
    // Git reads no rule through a link; the link's text would read as one.
    await symlink('test-fixtures/*.tgz', join(seed, 'packages', 'sdk', '.gitignore'))
  })
  assert.equal((await returnAll(harness))[0]?.verdict, 'held')
  assert.equal(await exists(archive), true)
})

test('only the default branch’s rules decide: the person’s global excludes do not, where the repository turns them off', async () => {
  const globalConfig = join(caseDir, 'global-gitconfig')
  const globalExcludes = join(caseDir, 'global-excludes')
  await writeFile(globalExcludes, '*.tgz\n')
  await writeFile(globalConfig, `[core]\n\texcludesFile = ${globalExcludes}\n`)
  await git(repo, 'config', 'core.excludesFile', '/dev/null')
  const before = process.env.GIT_CONFIG_GLOBAL
  process.env.GIT_CONFIG_GLOBAL = globalConfig
  try {
    const harness = makeService()
    // The default branch has the folder and no rule for the archive.
    const { archive } = await detachedBehindSdk(harness, 'global', async () => {})
    assert.equal((await returnAll(harness))[0]?.verdict, 'held')
    assert.equal(await exists(archive), true)
  } finally {
    process.env.GIT_CONFIG_GLOBAL = before
  }
})

test('build output the default branch ignores is work in a slot whose HEAD the default branch does not have', async () => {
  const harness = makeService()
  const { leased, archive } = await detachedBehindSdk(harness, 'ahead')
  await writeFile(join(leased.path, 'mine.txt'), 'mine\n')
  await git(leased.path, 'add', 'mine.txt')
  await git(leased.path, 'commit', '-q', '-m', 'mine')
  assert.equal((await returnAll(harness))[0]?.verdict, 'held')
  assert.equal(await exists(archive), true)
})

test('build output the default branch ignores is work in a slot kept for its chat', async () => {
  const harness = makeService({ chats: [] })
  const leased = await lease(harness, 'chat')
  await git(leased.path, 'push', '-q', 'origin', 'agent/chat')
  await pushToOrigin('packages/sdk/.gitignore', 'test-fixtures/*.tgz\n')
  await pushToOrigin('packages/sdk/test-fixtures/README.md', 'fixtures\n')
  await git(repo, 'fetch', '-q', 'origin')
  const archive = join(leased.path, 'packages', 'sdk', 'test-fixtures', 'sdk-1.0.0.tgz')
  await mkdir(dirname(archive), { recursive: true })
  await writeFile(archive, 'archive\n')
  harness.chats!.push(chatOn(leased, 'ws-1'))
  const swept = await sweep(harness, [leased.path], 2)
  assert.equal(swept[0]?.verdict, 'in-use', swept[0]?.detail ?? '')
  assert.equal((await slotAt(harness, leased.slotId)).state, 'leased')
  assert.equal(await exists(archive), true)
})

test('a slot found leased without a record keeps the agent its lock names while that agent is on record', async () => {
  const harness = makeService()
  const leased = await harness.service.lease({ repoRoot: repo, name: 'mcp', owner: 'agent-7', agentId: 'agent-7' })
  assert.ok(leased.ok)
  await harness.service.shutdown()
  await losePoolRecords()

  // The agent's chat, elsewhere, as the registry lists it.
  const chat: PoolChat = {
    workspaceId: 'ws-7',
    folderPath: join(caseDir, 'elsewhere'),
    branch: null,
    otherPaths: [],
    open: false,
    lastActiveAt: null,
    agentIds: ['agent-7'],
  }
  const restarted = makeService({ chats: [chat] })
  await lease(restarted, 'first')
  const slot = await slotAt(restarted, basename(leased.path))
  assert.equal(slot.state, 'leased')
  const sweepWith = (agentIds: Set<string>) =>
    restarted.service.returnUnused({ repoRoot: repo, protectedPaths: [], agentIds })
  const kept = await sweepWith(new Set(['agent-7']))
  assert.notEqual(kept.find((entry) => entry.path === leased.path)?.verdict, 'returned', 'its agent still exists')
  assert.equal((await slotAt(restarted, basename(leased.path))).state, 'leased')
  chat.agentIds = []
  const gone = await sweepWith(new Set())
  assert.equal(gone.find((entry) => entry.path === leased.path)?.verdict, 'returned', 'its agent is gone')
})

test('a full pool takes back a slot recovery adopted to an agent once no chat on record has that agent', async () => {
  const harness = makeService()
  const leased = await harness.service.lease({ repoRoot: repo, name: 'mcp', owner: 'agent-7', agentId: 'agent-7' })
  assert.ok(leased.ok)
  await git(leased.path, 'push', '-q', 'origin', leased.branch)
  await harness.service.shutdown()
  await losePoolRecords()

  // A chat elsewhere still has the agent.
  const chat: PoolChat = {
    workspaceId: 'ws-7',
    folderPath: join(caseDir, 'elsewhere'),
    branch: null,
    otherPaths: [],
    open: false,
    lastActiveAt: null,
    agentIds: ['agent-7'],
  }
  const restarted = makeService({ chats: [chat] })
  await restarted.service.updateSettings({ maxSlots: 2 })
  restarted.live.push((await lease(restarted, 'busy')).path)
  const refused = await restarted.service.lease({ repoRoot: repo, name: 'refused' })
  assert.equal(refused.ok ? null : refused.reason, 'full')
  assert.match(refused.ok ? '' : refused.message, /in use by an agent, but BuildDog doesn’t know which chat/)

  // The agent is gone from it: the slot is weighed as anyone's unused lease.
  chat.agentIds = []
  const next = await restarted.service.lease({ repoRoot: repo, name: 'next' })
  assert.ok(next.ok, next.ok ? '' : next.message)
  assert.equal(await exists(leased.path), false, 'given back and removed to make room')
  assert.ok(await git(repo, 'rev-parse', '--verify', leased.branch), 'its branch is kept')
})

test('a clean slot on a detached HEAD whose agent’s chat is gone is taken back when a lease finds the pool full', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  // The pool's other place, kept by a terminal open in it.
  harness.live.push((await lease(harness, 'busy-retest')).path)
  const leased = await harness.service.lease({
    repoRoot: repo,
    name: 'retest',
    owner: 'agent-9',
    agentId: 'agent-9',
    workspaceId: 'ws-gone',
  })
  assert.ok(leased.ok)
  await git(leased.path, 'switch', '-q', '--detach')
  harness.clock.offset += 2 * HOUR

  const next = await lease(harness, 'next')
  assert.equal(next.path, leased.path, 'its place went to the lease')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/retest'), 'its branch is kept')
})

test('a detached HEAD with commits of its own, its chat gone, is taken back with those commits kept on a branch', async () => {
  const harness = makeService({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  // The pool's other place, kept by a terminal open in it.
  harness.live.push((await lease(harness, 'busy-lost')).path)
  const leased = await harness.service.lease({
    repoRoot: repo,
    name: 'lost',
    owner: 'agent-9',
    agentId: 'agent-9',
    workspaceId: 'ws-gone',
  })
  assert.ok(leased.ok)
  await git(leased.path, 'switch', '-q', '--detach')
  await writeFile(join(leased.path, 'only-here.txt'), 'only here\n')
  await git(leased.path, 'add', 'only-here.txt')
  await git(leased.path, 'commit', '-q', '-m', 'only here')
  const own = await git(leased.path, 'rev-parse', 'HEAD')
  harness.clock.offset += 2 * HOUR

  const next = await lease(harness, 'next')
  assert.equal(next.path, leased.path, 'its place went to the lease')
  const branches = await git(repo, 'branch', '--format=%(refname:short) %(objectname)')
  assert.match(branches, new RegExp(`agent/lost-rescued-${own.slice(0, 7)} ${own}`), 'the commit is on a branch')
})

test('an agent’s own slots go back once its work is over, the clean ones only', async () => {
  const harness = makeService({ chats: [] })
  const clean = await harness.service.lease({
    repoRoot: repo,
    name: 'clean',
    owner: 'agent-1',
    agentId: 'agent-1',
    workspaceId: 'ws-1',
  })
  const dirty = await harness.service.lease({
    repoRoot: repo,
    name: 'dirty',
    owner: 'agent-1',
    agentId: 'agent-1',
    workspaceId: 'ws-1',
  })
  const other = await harness.service.lease({
    repoRoot: repo,
    name: 'other',
    owner: 'agent-2',
    agentId: 'agent-2',
    workspaceId: 'ws-1',
  })
  assert.ok(clean.ok && dirty.ok && other.ok)
  await writeFile(join(dirty.path, 'notes.txt'), 'wip\n')

  const outcomes = await harness.service.releaseLeasesOf({ workspaceId: 'ws-1', agentId: 'agent-1' })
  assert.deepEqual(
    outcomes.map((entry) => [entry.path, entry.outcome]),
    [
      [clean.path, 'returned'],
      [dirty.path, 'kept'],
    ],
  )
  assert.equal((await slotAt(harness, 'app-01')).state, 'idle')
  assert.equal((await slotAt(harness, 'app-02')).state, 'leased', 'work in it: still the agent’s')
  assert.equal((await slotAt(harness, 'app-03')).state, 'leased', 'another agent’s')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/clean'), 'its branch is kept')

  // The whole chat settling takes the other agent's too.
  const all = await harness.service.releaseLeasesOf({ workspaceId: 'ws-1' })
  assert.deepEqual(
    all.map((entry) => [entry.path, entry.outcome]),
    [
      [dirty.path, 'kept'],
      [other.path, 'returned'],
    ],
  )
})

/** What `worktree.cleanup` answers. */
type CleanupAnswer = {
  dryRun: boolean
  projects: Array<{
    project: string
    removed: Array<{ path: string; branch: string | null; how: string }>
    kept: Array<{ path: string; branch: string | null; reason: string }>
    deletedBranches: string[]
  }>
}

/**
 * `worktree.cleanup` over this case's pool, as the core wires it: the server's
 * sweep with `workspaces` on record, and the pool's own projects besides.
 */
function cleanupToolOf(harness: Harness, workspaces: unknown[]) {
  const sweeps = createAgentWorktreeSweeps({
    records: () => ({ workspaces, activeChat: null, workspaceWindows: [], chatViews: [] }) as never,
    cleanup: (input) =>
      cleanupAgentWorktrees(input, {
        pool: harness.service,
        livePaths: () => [...harness.live, ...harness.sessions],
        now: () => Date.now() + harness.clock.offset,
        log: () => {},
      }),
    poolProjects: async () => (await harness.service.snapshots()).map((snapshot) => snapshot.repoRoot),
    markReclaimed: () => {},
    log: () => {},
  })
  const tool = createWorktreePoolTools({
    pool: harness.service,
    findWorkspace: () => ({ folderPath: repo }),
    cleanUp: (options) => sweeps.cleanUp(options),
  }).find((each) => each.name === 'worktree.cleanup')!
  return async (args: Record<string, unknown>): Promise<CleanupAnswer> => {
    const result = await tool.handler(args, provenAgent('ws-caller', 'agent-caller'))
    assert.equal(result.isError ?? false, false, JSON.stringify(result.content))
    return result.structuredContent as CleanupAnswer
  }
}

/** A chat on record in the project's own checkout. */
const chatInCheckout = () => ({
  id: 'ws-main',
  folderPath: repo,
  worktree: null,
  agents: {},
  worktreeState: { containerPath: null, entries: {}, updatedAt: null },
  settledAt: null,
})

test('worktree.cleanup removes the pool’s ready spares, except one a terminal is open in, and the pool makes new ones later', async () => {
  const harness = makeService({ chats: [] })
  const first = await lease(harness, 'first')
  const second = await lease(harness, 'second')
  const third = await lease(harness, 'third')
  await returnAll(harness)
  assert.deepEqual(
    (await snapshot(harness)).slots.map((slot) => slot.state),
    ['idle', 'idle', 'idle'],
    'three ready spares, as the pool keeps them',
  )
  harness.live.push(third.path)
  const cleanup = cleanupToolOf(harness, [chatInCheckout()])

  const preview = await cleanup({ dryRun: true })
  assert.deepEqual(
    preview.projects[0].removed.map((entry) => [entry.path, entry.how]),
    [
      [first.path, 'a spare, ready for the next chat'],
      [second.path, 'a spare, ready for the next chat'],
    ],
  )
  assert.equal((await snapshot(harness)).slots.length, 3, 'a dry run removes nothing')

  const answer = await cleanup({})
  assert.deepEqual(
    answer.projects[0].removed.map((entry) => entry.path),
    [first.path, second.path],
  )
  assert.deepEqual(
    answer.projects[0].kept.map((entry) => [entry.path, entry.reason]),
    [[third.path, 'BuildDog manages this worktree: a terminal is open in it']],
  )
  assert.equal(await exists(first.path), false)
  assert.equal(await exists(second.path), false)
  assert.deepEqual(
    (await snapshot(harness)).slots.map((slot) => slot.path),
    [third.path],
  )
  // Their branches held nothing the default branch lacks.
  assert.deepEqual(answer.projects[0].deletedBranches, ['agent/first', 'agent/second', 'agent/third'])

  harness.live.splice(0)
  const next = await lease(harness, 'next')
  assert.equal(next.path, third.path, 'the spare that was kept is leased first')
  const another = await lease(harness, 'another')
  assert.equal(another.created, true, 'and the pool makes a new slot when it needs one')
})

test('worktree.cleanup keeps a worktree that a terminal agent leased while its terminal is open', async () => {
  const harness = makeService({ chats: [] })
  harness.chats!.push(chatOn({ path: repo, branch: '' }, 'ws-1', { branch: null, agentIds: ['agent-1', 'agent-2'] }))
  const leased = await harness.service.lease({
    repoRoot: repo,
    name: 'by-terminal',
    owner: 'agent-1',
    agentId: 'agent-1',
    workspaceId: 'ws-1',
  })
  assert.ok(leased.ok)
  // Its terminal stays in the chat's own folder, outside the worktree.
  harness.live.push(repo)
  harness.terminalAgents.push({ workspaceId: 'ws-1', agentId: 'agent-1' })
  const cleanup = cleanupToolOf(harness, [
    { ...chatInCheckout(), id: 'ws-1', agents: { 'agent-1': {}, 'agent-2': {} } },
  ])
  const kept = [[leased.path, 'BuildDog manages this worktree: the agent that took it still has its terminal open']]
  for (const dryRun of [false, true]) {
    const answer = await cleanup({ dryRun })
    assert.deepEqual(answer.projects[0].removed, [])
    assert.deepEqual(
      answer.projects[0].kept.map((entry) => [entry.path, entry.reason]),
      kept,
    )
  }
  assert.equal(await exists(leased.path), true)

  // Another agent's terminal in the same folder does not hold it.
  harness.terminalAgents.splice(0, 1, { workspaceId: 'ws-1', agentId: 'agent-2' })
  assert.deepEqual(
    (await cleanup({})).projects[0].removed.map((entry) => entry.path),
    [leased.path],
  )
})

test('worktree.cleanup keeps a ready spare that a person opened as a chat which is open on screen', async () => {
  const harness = makeService({ chats: [] })
  const spare = await lease(harness, 'spare')
  await returnAll(harness)
  assert.equal((await slotAt(harness, slotIdOf(spare.path))).parked, null, 'a spare, not parked for anyone')
  // Opened as a workspace from the Worktree manager: a chat in the detached
  // spare, with no branch recorded and no lease.
  harness.chats!.push(chatOn({ path: spare.path, branch: '' }, 'ws-opened', { branch: null, open: true }))
  const cleanup = cleanupToolOf(harness, [chatInCheckout()])

  const answer = await cleanup({})
  assert.deepEqual(answer.projects[0].removed, [])
  assert.deepEqual(
    answer.projects[0].kept.map((entry) => [entry.path, entry.reason]),
    [[spare.path, 'BuildDog manages this worktree: its chat is open on screen']],
  )
  assert.equal(await exists(join(spare.path, 'README.md')), true, 'its folder is still there')
  assert.equal((await slotAt(harness, slotIdOf(spare.path))).state, 'idle')
})

test('worktree.cleanup removes a slot parked for a chat that is not working, keeping its path for the chat, and keeps one with changes', async () => {
  const harness = makeService({ chats: [] })
  const parked = await lease(harness, 'parked')
  const changed = await lease(harness, 'changed')
  const onScreen = await lease(harness, 'on-screen')
  const working = await lease(harness, 'working')
  const all = [parked, changed, onScreen, working]
  harness.chats!.push(
    chatOn(parked, 'ws-1'),
    chatOn(changed, 'ws-2'),
    chatOn(onScreen, 'ws-3'),
    chatOn(working, 'ws-4'),
  )
  const swept = await sweep(
    harness,
    all.map((leased) => leased.path),
    3,
  )
  assert.deepEqual(
    swept.map((entry) => entry.verdict),
    ['returned', 'returned', 'returned', 'returned'],
  )
  for (const leased of all) assert.equal((await slotAt(harness, slotIdOf(leased.path))).parked?.branch, leased.branch)
  // Since it was parked: a file written in one, a chat opened, a turn started in another.
  await writeFile(join(changed.path, 'draft.txt'), 'not committed\n')
  harness.chats![2] = chatOn(onScreen, 'ws-3', { open: true })
  harness.sessions.push(working.path)
  const cleanup = cleanupToolOf(
    harness,
    all.map((leased, index) => ({
      ...chatInCheckout(),
      id: `ws-${index + 1}`,
      folderPath: leased.path,
      worktree: { branch: leased.branch, repoRoot: repo },
    })),
  )

  const answer = await cleanup({})
  const [project] = answer.projects
  assert.deepEqual(
    project.removed.map((entry) => [entry.path, entry.branch]),
    [[parked.path, 'agent/parked']],
  )
  assert.match(project.removed[0].how, /its chat isn’t running\. The worktree comes back in the same place/)
  const kept = new Map(project.kept.map((entry) => [entry.path, entry.reason]))
  assert.equal(kept.get(changed.path), 'BuildDog manages this worktree: 1 uncommitted change')
  assert.equal(kept.get(onScreen.path), 'BuildDog manages this worktree: its chat is open on screen')
  assert.equal(kept.get(working.path), 'BuildDog manages this worktree: an agent is working in it')

  assert.equal(await exists(parked.path), false)
  assert.equal(harness.service.reservesPath(parked.path), true, 'its path is kept for its chat')
  assert.ok(await git(repo, 'rev-parse', '--verify', 'agent/parked'), 'its branch is kept: its chat records it')
  const stillParked = await slotAt(harness, slotIdOf(changed.path))
  assert.equal(stillParked.state, 'idle')
  assert.equal(stillParked.parked?.branch, 'agent/changed', 'still parked for its chat, not held')
  assert.equal(await readFile(join(changed.path, 'draft.txt'), 'utf8'), 'not committed\n')
})

test('worktree.cleanup cleans the pool of a project that no chat mentions any more', async () => {
  const harness = makeService({ chats: [] })
  const spare = await lease(harness, 'spare')
  const orphaned = await lease(harness, 'orphaned')
  const unfinished = await lease(harness, 'unfinished')
  assert.equal(await harness.service.release(spare.leaseId), 'returned')
  await writeFile(join(unfinished.path, 'draft.txt'), 'not committed\n')
  harness.clock.offset += 2 * HOUR
  // No chat on record is in this project.
  const cleanup = cleanupToolOf(harness, [])

  const preview = await cleanup({ dryRun: true, project: repo })
  assert.equal(preview.projects.length, 1)
  assert.equal(preview.projects[0].project, await realpath(repo))
  assert.equal((await snapshot(harness)).slots.length, 3, 'a dry run removes nothing')

  const answer = await cleanup({})
  const [project] = answer.projects
  assert.deepEqual(
    project.removed.map((entry) => [entry.path, entry.branch, entry.how]),
    [
      [spare.path, 'agent/spare', 'a spare, ready for the next chat'],
      [orphaned.path, 'agent/orphaned', 'nobody uses it and everything in it is saved elsewhere, so it was removed'],
    ],
  )
  assert.equal(await exists(orphaned.path), false)
  assert.equal(await exists(spare.path), false)
  // The one with work in it is held for the person, its draft untouched.
  assert.match(
    project.kept.find((entry) => entry.path === unfinished.path)?.reason ?? '',
    /^the worktree pool holds it for the person to look at/,
  )
  assert.equal(await readFile(join(unfinished.path, 'draft.txt'), 'utf8'), 'not committed\n')
  assert.equal(await exists(join(repo, 'README.md')), true, 'the project’s own checkout is untouched')
})

/** The pool's id for the slot at `path` (`app-01`). */
function slotIdOf(path: string): string {
  return basename(path)
}

test("a sub-agent's own worktree stays while it holds work of its own, and is kept for it once the work is on origin", async () => {
  const harness = makeService({ chats: [] })
  installWorktreePool(harness.service)
  const child = await lease(harness, 'child')
  harness.chats!.push({
    workspaceId: 'ws-1',
    folderPath: repo,
    branch: null,
    otherPaths: [child.path],
    agentWorktrees: [{ path: child.path, branch: child.branch }],
    open: false,
    lastActiveAt: null,
  })
  const why = async () => (await sweep(harness, [repo, child.path], 3)).find((entry) => entry.path === child.path)

  await writeFile(join(child.path, 'feature.txt'), 'feature\n')
  assert.equal((await why())?.detail, '1 uncommitted change')
  await git(child.path, 'add', 'feature.txt')
  await git(child.path, 'commit', '-q', '-m', 'feature')
  assert.equal((await why())?.detail, 'it has commits that aren’t pushed')
  assert.equal(await exists(join(child.path, 'feature.txt')), true)

  // Its agent moved to another branch than the one on its record: nothing could bring it back there.
  await git(child.path, 'push', '-q', 'origin', child.branch)
  await git(child.path, 'switch', '-q', '-c', 'agent/moved')
  assert.equal((await why())?.verdict, 'in-use')
  await git(child.path, 'switch', '-q', child.branch)

  assert.equal((await why())?.verdict, 'returned')
  assert.equal((await slotAt(harness, 'app-01')).parked?.branch, child.branch, 'kept for the sub-agent')
  assert.equal(harness.service.awaitsChat(child.path, child.branch), true)
  const restored = await restoreGitWorktree({ repoRoot: repo, path: child.path, branchName: child.branch })
  assert.equal(restored.ok, true, restored.ok ? '' : restored.message)
  assert.equal(await git(child.path, 'branch', '--show-current'), child.branch)
})

test('the clean-up keeps the branch that a chat’s agent moved to, asked for or on its schedule', async () => {
  for (const asked of [true, false]) {
    const harness = makeService({ chats: [], userData: join(caseDir, `user-data-${asked}`) })
    installWorktreePool(harness.service)
    const chat = await lease(harness, `chat-${asked}`)
    harness.chats!.push(chatOn(chat, 'ws-1'))
    // Its agent goes on on a branch of its own, which is squash-merged.
    const moved = `agent/fix-login-${asked}`
    const file = `fix-${asked}.txt`
    await git(chat.path, 'switch', '-q', '-c', moved)
    await writeFile(join(chat.path, file), 'fix\n')
    await git(chat.path, 'add', '.')
    await git(chat.path, 'commit', '-q', '-m', 'fix login')
    await pushToOrigin(file, 'fix\n')
    await git(repo, 'fetch', '-q', 'origin')
    harness.clock.offset += 48 * HOUR
    // The chat's record names the lease's branch until the pool gives the slot back.
    const record = {
      ...chatInCheckout(),
      id: 'ws-1',
      folderPath: chat.path,
      worktree: { branch: chat.branch, repoRoot: repo },
    }

    if (asked) {
      const cleanup = cleanupToolOf(harness, [record])
      assert.deepEqual((await cleanup({ dryRun: true })).projects[0].deletedBranches, [], 'the dry run says the same')
      const [project] = (await cleanup({})).projects
      assert.deepEqual(
        project.removed.map((entry) => entry.path),
        [chat.path],
      )
      assert.deepEqual(project.deletedBranches, [])
    } else {
      const report = await cleanupAgentWorktrees(
        { repoRoot: repo, protectedPaths: [chat.path], agentIds: [], agentKeys: [], keepBranches: [chat.branch] },
        {
          pool: harness.service,
          livePaths: () => [],
          now: () => Date.now() + harness.clock.offset,
          log: () => {},
        },
      )
      assert.equal(report.deletedBranches?.includes(moved), false)
    }

    assert.deepEqual(harness.givenBackOn, [{ path: chat.path, branch: moved, leaseBranch: chat.branch }])
    const back = await restoreGitWorktree({ repoRoot: repo, path: chat.path, branchName: moved })
    assert.equal(back.ok, true, back.ok ? '' : back.message)
    assert.equal(await git(chat.path, 'branch', '--show-current'), moved)
    await harness.service.shutdown()
  }
})

test('worktree.cleanup names the ignored files that go with a worktree, before and after, and never says that they are saved', async () => {
  const harness = makeService({ chats: [] })
  const parked = await lease(harness, 'parked')
  harness.chats!.push(chatOn(parked, 'ws-2'))
  await sweep(harness, [parked.path], 3)
  assert.equal((await slotAt(harness, slotIdOf(parked.path))).parked?.branch, parked.branch)
  const chat = await lease(harness, 'chat')
  const own = await harness.service.lease({
    repoRoot: repo,
    name: 'own',
    owner: 'agent-1',
    agentId: 'agent-1',
    workspaceId: 'ws-main',
  })
  assert.ok(own.ok)
  const nobody = await lease(harness, 'nobody')
  const plain = await lease(harness, 'plain')
  harness.chats!.push(
    chatOn(chat, 'ws-1'),
    chatOn({ path: repo, branch: '' }, 'ws-main', { branch: null, agentIds: ['agent-1'] }),
  )
  const paths = [chat.path, parked.path, own.path, nobody.path, plain.path]
  for (const path of [chat.path, parked.path, own.path, nobody.path])
    await writeFile(join(path, '.env'), 'KEY=typed-by-the-person\n')
  await mkdir(join(plain.path, 'node_modules'))
  await writeFile(join(plain.path, 'node_modules', 'made-again.js'), '\n')
  harness.clock.offset += 2 * HOUR
  const cleanup = cleanupToolOf(harness, [
    { ...chatInCheckout(), agents: { 'agent-1': {} } },
    ...[chat, parked].map((leased, index) => ({
      ...chatInCheckout(),
      id: `ws-${index + 1}`,
      folderPath: leased.path,
      worktree: { branch: leased.branch, repoRoot: repo },
    })),
  ])

  const hows = async (dryRun: boolean) => {
    const [project] = (await cleanup({ dryRun })).projects
    assert.deepEqual(project.removed.map((entry) => entry.path).sort(), [...paths].sort())
    return new Map(project.removed.map((entry) => [entry.path, entry.how]))
  }
  const before = await hows(true)
  for (const path of [chat.path, parked.path, own.path, nobody.path])
    assert.match(before.get(path)!, /One thing that git ignores would be deleted with it, .*: \.env$/)
  assert.doesNotMatch(before.get(plain.path)!, /git ignores/, 'what an install makes again is not named')

  const after = await hows(false)
  for (const path of [chat.path, parked.path, own.path, nobody.path]) {
    assert.match(after.get(path)!, /One thing that git ignores went with it, .*: \.env$/)
    assert.doesNotMatch(after.get(path)!, /saved elsewhere/)
    assert.equal(await exists(path), false)
  }
  assert.equal(after.get(plain.path), 'nobody uses it and everything in it is saved elsewhere, so it was removed')
})

// ── The setting that keeps ignored files ───────────────────────────────────

const ENV = 'KEY=typed-by-the-person\n'
const KEPT_REASON = 'it has ignored files that may be someone’s work: .env'
const KEPT_MESSAGE = 'It has ignored files that may be someone’s work (.env), so BuildDog kept it.'

/** A pool whose person chose to keep the worktrees that have ignored files. */
async function keepingPool(options: Parameters<typeof makeService>[0] = {}) {
  const harness = makeService(options)
  assert.equal((await harness.service.getSettings()).keepIgnoredFiles, false, 'off unless a person turns it on')
  await harness.service.updateSettings({ keepIgnoredFiles: true })
  return harness
}

async function assertKept(harness: Harness, path: string): Promise<void> {
  const slot = await slotAt(harness, slotIdOf(path))
  assert.deepEqual([slot.state, slot.kept], ['idle', KEPT_REASON])
  assert.equal(await readFile(join(path, '.env'), 'utf8'), ENV)
}

test('keeping ignored files: no limit and no request removes a ready slot that has an .env, until it is cleared', async () => {
  const harness = await keepingPool({ measure: fakeMeasure(GB) })
  const edited = await lease(harness, 'edited')
  const plain = await lease(harness, 'plain')
  await writeFile(join(edited.path, '.env'), ENV)
  await mkdir(join(plain.path, 'node_modules'))
  await writeFile(join(plain.path, 'node_modules', 'made-again.js'), '\n')
  await returnAll(harness)

  // The disk limit. What an install makes again keeps nothing.
  await harness.service.measure()
  await harness.service.updateSettings({ diskLimitGb: 0.5 })
  assert.equal(await exists(plain.path), false)
  await assertKept(harness, edited.path)
  // The idle limit.
  await harness.service.updateSettings({ diskLimitGb: null, keepIdle: 0 })
  await assertKept(harness, edited.path)
  // Unused for a day.
  await harness.service.updateSettings({ keepIdle: 3 })
  await sweep(harness, [], 48)
  await assertKept(harness, edited.path)
  // Reuse turned off.
  await harness.service.updateSettings({ enabled: false })
  await assertKept(harness, edited.path)
  // A person's own Remove.
  const evict = { kind: 'evict', repoRoot: repo, slotId: slotIdOf(edited.path) } as const
  assert.deepEqual(await harness.service.action(evict), { ok: false, message: KEPT_MESSAGE })

  const cleared = await harness.service.action({ ...evict, kind: 'clear-ignored' })
  assert.equal(cleared.ok, true)
  assert.equal((await slotAt(harness, evict.slotId)).kept, null)
  assert.equal((await harness.service.action(evict)).ok, true)
  assert.equal(await exists(edited.path), false)
})

test('keeping ignored files: a slot that has some goes to no other lease, and a full pool says why and what to do', async () => {
  const harness = await keepingPool({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  const first = await lease(harness, 'first')
  await writeFile(join(first.path, '.env'), ENV)
  await returnAll(harness)

  const second = await lease(harness, 'second')
  assert.notEqual(second.path, first.path)
  await assertKept(harness, first.path)
  await writeFile(join(second.path, '.env'), ENV)
  await returnAll(harness)

  const refused = await harness.service.lease({ repoRoot: repo, name: 'third' })
  assert.equal(refused.ok ? null : refused.reason, 'full')
  const message = refused.ok ? '' : refused.message
  assert.ok(message.includes(`app-01: ${KEPT_REASON}`), message)
  assert.ok(message.includes(`app-02: ${KEPT_REASON}`), message)
  assert.match(message, /clear those files or turn off “Keep worktrees that have ignored files” there\.$/)
  await assertKept(harness, first.path)
  await assertKept(harness, second.path)

  // Either way out frees the pool: clearing one, or turning the setting off.
  await harness.service.action({ kind: 'clear-ignored', repoRoot: repo, slotId: 'app-02' })
  assert.equal((await lease(harness, 'third')).path, second.path)
  await harness.service.updateSettings({ keepIgnoredFiles: false })
  assert.equal((await slotAt(harness, 'app-01')).kept, null, 'nothing says that it is kept any more')
  assert.equal((await lease(harness, 'fourth')).path, first.path)
})

test('keeping ignored files: a parked slot stays for its chat, and so does one a full pool would have taken', async () => {
  const harness = await keepingPool({ chats: [] })
  await harness.service.updateSettings({ maxSlots: 2 })
  const parked = await lease(harness, 'parked')
  harness.chats!.push(chatOn(parked, 'ws-1'))
  await writeFile(join(parked.path, '.env'), ENV)
  await sweep(harness, [parked.path], 3)
  assert.equal((await slotAt(harness, 'app-01')).parked?.branch, parked.branch, 'parked as ever: nothing is lost by it')
  const leased = await lease(harness, 'leased')
  harness.chats!.push(chatOn(leased, 'ws-2'))
  await writeFile(join(leased.path, '.env'), ENV)
  harness.clock.offset += 2 * HOUR

  const refused = await harness.service.lease({ repoRoot: repo, name: 'third' })
  const message = refused.ok ? '' : refused.message
  assert.ok(message.includes(`app-01 (${parked.branch}): ${KEPT_MESSAGE}`), message)
  assert.ok(message.includes(`app-02 (${leased.branch}): ${KEPT_REASON}`), message)
  assert.match(message, /turn off “Keep worktrees that have ignored files”/)
  assert.equal((await slotAt(harness, 'app-02')).state, 'leased', 'not taken off its branch for nothing')

  const back = await harness.service.reclaim({ path: parked.path, branch: parked.branch, owner: parked.branch })
  assert.equal(back?.ok, true)
  assert.equal(await readFile(join(parked.path, '.env'), 'utf8'), ENV)
})

test('keeping ignored files: worktree.cleanup keeps every worktree that has some, and its dry run says the same', async () => {
  const harness = await keepingPool({ chats: [] })
  const parked = await lease(harness, 'parked')
  harness.chats!.push(chatOn(parked, 'ws-2'))
  await writeFile(join(parked.path, '.env'), ENV)
  await sweep(harness, [parked.path], 3)
  const chat = await lease(harness, 'chat')
  const own = await harness.service.lease({
    repoRoot: repo,
    name: 'own',
    owner: 'agent-1',
    agentId: 'agent-1',
    workspaceId: 'ws-main',
  })
  assert.ok(own.ok)
  const nobody = await lease(harness, 'nobody')
  const plain = await lease(harness, 'plain')
  harness.chats!.push(
    chatOn(chat, 'ws-1'),
    chatOn({ path: repo, branch: '' }, 'ws-main', { branch: null, agentIds: ['agent-1'] }),
  )
  for (const path of [chat.path, own.path, nobody.path]) await writeFile(join(path, '.env'), ENV)
  harness.clock.offset += 2 * HOUR
  // An agent's own lease is removed when the sweep takes it back, so it is not taken back.
  const agents = { agentIds: new Set(['agent-1']), agentKeys: new Set([agentLeaseKey('ws-main', 'agent-1')]) }
  const swept = await sweep(harness, [chat.path, parked.path, nobody.path, plain.path], 0, agents)
  assert.equal(swept.find((entry) => entry.path === own.path)?.detail, KEPT_REASON)
  assert.equal((await slotAt(harness, slotIdOf(own.path))).state, 'leased')

  const cleanup = cleanupToolOf(harness, [
    { ...chatInCheckout(), agents: { 'agent-1': {} } },
    ...[chat, parked].map((leased, index) => ({
      ...chatInCheckout(),
      id: `ws-${index + 1}`,
      folderPath: leased.path,
      worktree: { branch: leased.branch, repoRoot: repo },
    })),
  ])
  const answered = async (dryRun: boolean) => {
    const [project] = (await cleanup({ dryRun })).projects
    assert.deepEqual(
      project.removed.map((entry) => entry.path),
      [plain.path],
    )
    return project.kept.map((entry) => `${entry.path} ${entry.branch} ${entry.reason}`).sort()
  }
  const before = await answered(true)
  assert.equal(before.length, 4)
  for (const line of before) assert.match(line, /ignored files that may be someone’s work.*\.env/)
  assert.deepEqual(await answered(false), before)
  for (const path of [chat.path, parked.path, own.path, nobody.path])
    assert.equal(await readFile(join(path, '.env'), 'utf8'), ENV)
})
