import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'

import { conversationWorkingRoot, type AgentState } from '../../shared/agent-state'
import { usageAgentOf, type UsageReportRequest, type UsageReportResult } from '../../shared/usage-report'
import type {
  ModuleUsageRegistry,
  UsageGroupBy,
  UsageQuery,
  UsageQueryResult,
  UsageSource,
} from '../../shared/modules/activity-service'
import { agentConfigDir, localAgentConfigContext } from '../../server/platform/agent-config-dirs'
import { conversationStorageSegment } from '../conversation-index'
import { chatKey } from '../../server/db/chat-logs'
import { STUDIO_DATABASE_FILENAME } from '../../server/db/database'
import { workspaceStorePath } from '../workspace-store'
import { aggregateUsage, type UsageSpeedRow } from './usage-aggregate'
import { createPricingStore, type PricingStore, type UsagePricing } from './usage-pricing'
import { buildUsageReport } from './usage-report'
import {
  runUsageScan,
  type UsageCacheEntry,
  type UsageScanResult,
  type UsageScanRoots,
  type UsageStudioDir,
} from './usage-scan'
import { copy } from '../../shared/copy'

// Token usage of every agent session on this machine, for modules
// (SDK `getUsageService`, permission `usage:read`, checked by the host's gate) and for the app's own
// usage dashboard (`report`, priced; usage-report.ts).
//
// Reading is lazy and incremental. Nothing happens at startup: the first query
// loads the cache this service keeps in the app's data folder and scans, and a
// scan reads only the session logs whose size or modified time moved since
// the cache was written. The cache is also the only record of a session whose
// agent has since deleted its log, so those entries outlive their files. The scan runs on a worker thread, so a cold read of
// gigabytes of logs never blocks the process; where no worker can start (a
// test, a build without the worker's file) it runs inline, yielding between
// chunks. Later queries answer from memory at once and scan again in the
// background when the last scan is older than `staleMs`; while any module
// listens for changes, a scan also runs every `pollMs`.

export type UsageServiceWorkspace = {
  id: string
  folderPath?: string | null
  agents?: Record<string, Pick<AgentState, 'name' | 'runtimeKind' | 'execution'> | undefined>
}

export type UsageScanRunner = (
  roots: UsageScanRoots,
  previous: Record<string, string>,
  onEntry: (entry: UsageCacheEntry) => void,
  /** The cached sessions that say where their logs were read to, by key. */
  known: Record<string, UsageCacheEntry>,
) => Promise<UsageScanResult>

export type UsageServiceDeps = {
  /** The app's per-user data folder; the cache lives in `usage/` under it. */
  dataDir: () => string
  /** Open workspaces with their agents, read fresh on each scan and query. */
  getWorkspaces: () => readonly UsageServiceWorkspace[]
  homeDir?: () => string
  env?: () => NodeJS.ProcessEnv
  /** The built worker file. Absent or missing on disk, scans run inline. */
  workerPath?: string | null
  /** Overrides how a scan runs (tests). */
  runScan?: UsageScanRunner
  /** Overrides where prices come from (tests); defaults to the live list kept under `usage/`. */
  pricing?: PricingStore
  now?: () => number
  staleMs?: number
  pollMs?: number
}

/** This machine's rows for a window, grouped as the dashboard prices them (`aggregateUsage` by hour, provider, model, session and speed). */
export type UsageLocalRows = {
  rows: UsageSpeedRow[]
  scannedAt: number | null
  sources: UsageSource[]
}

export type UsageService = {
  registry: ModuleUsageRegistry
  /** The dashboard's priced report over a window; `refresh` scans now and fetches prices again. */
  report(request: UsageReportRequest): Promise<UsageReportResult>
  /**
   * This machine's rows over a window and the price list, for a report that
   * adds other machines' rows to them. `quick` answers at once from the last
   * read and the prices at hand, starting a read behind the answer when one is
   * due, and `scanning` then says the figures may move; `wait` answers after
   * the read and the price fetch that are running or due.
   */
  localRows(request: {
    from: number
    to: number
    refresh?: boolean
    quick?: boolean
    wait?: boolean
  }): Promise<UsageLocalRows & { pricing: UsagePricing; scanning: boolean }>
  /**
   * This machine's rows for a paired desktop's dashboard (`usage.report`).
   * Never waits for a read of the logs unless `wait` says to, and then for
   * `waitMs` at most: a machine that has not read its logs this run answers
   * from its cache with `scanning`, starting the read, and the desktop asks
   * again with `wait`. `refresh` starts a read now.
   */
  peerRows(request: {
    from: number
    to: number
    refresh?: boolean
    wait?: boolean
  }): Promise<UsageLocalRows & { scanning: boolean }>
  /** Scan now (or join the scan running) and resolve when it is done. */
  refresh(): Promise<void>
  dispose(): Promise<void>
}

// 2: buckets carry the speed a premium tier billed at, so every log is read again.
// 3: buckets carry the one-hour cache writes and each request's prompt size.
// The cache also keeps sessions whose logs are gone (see `scanOnce`), which a
// read of everything cannot bring back, so the next change of version should
// carry those entries over rather than drop them.
const CACHE_VERSION = 3
/** A session whose log is gone is kept this long after its last use: the dashboard's longest range, and a module's year. */
const KEEP_GONE_MS = 400 * 24 * 3_600_000
/** The agents that delete or archive their own logs: Claude Code after thirty days by default, Codex when a thread is archived. */
const KEPT_WHEN_GONE: ReadonlySet<string> = new Set(['claude-code', 'codex'])
/** How long after a session's last use the cache keeps where its logs were read to. */
const RESUME_KEPT_MS = 14 * 24 * 3_600_000
/** How many workers share a first read of everything, at most. */
const FIRST_READ_WORKERS = 4
/** How long a paired desktop's `wait` holds its answer for a read of the logs, at most. */
const PEER_WAIT_MS = 45_000
const GROUP_BY: ReadonlySet<UsageGroupBy> = new Set(['day', 'model', 'workspace', 'session', 'provider'])

type CacheFile = { version: number; scannedAt: number | null; entries: UsageCacheEntry[] }

export function createUsageService(deps: UsageServiceDeps): UsageService {
  const now = deps.now ?? Date.now
  const staleMs = deps.staleMs ?? 30_000
  const pollMs = deps.pollMs ?? 120_000
  const entries = new Map<string, UsageCacheEntry>()
  const listeners = new Set<{ moduleId: string; listener: () => void }>()
  let loaded: Promise<void> | null = null
  let scannedAt: number | null = null
  let scannedThisRun = false
  let sources: UsageSource[] = []
  let running: Promise<void> | null = null
  let again = false
  let disposed = false
  let poll: ReturnType<typeof setInterval> | null = null
  const activeWorkers = new Set<Worker>()

  const cachePath = (): string => join(deps.dataDir(), 'usage', 'scan-cache.json')
  const pricing =
    deps.pricing ?? createPricingStore({ cacheFile: () => join(deps.dataDir(), 'usage', 'model-prices.json') })

  function load(): Promise<void> {
    loaded ??= (async () => {
      try {
        const parsed = JSON.parse(await readFile(cachePath(), 'utf8')) as Partial<CacheFile>
        if (parsed.version !== CACHE_VERSION || !Array.isArray(parsed.entries)) return
        for (const entry of parsed.entries) if (entry && typeof entry.key === 'string') entries.set(entry.key, entry)
        scannedAt = typeof parsed.scannedAt === 'number' ? parsed.scannedAt : null
      } catch {
        // No cache yet, or one this version cannot read: the first scan reads everything.
      }
    })()
    return loaded
  }

  async function save(): Promise<void> {
    const path = cachePath()
    const file: CacheFile = { version: CACHE_VERSION, scannedAt, entries: [...entries.values()] }
    const temporary = `${path}.${process.pid}.tmp`
    try {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(temporary, JSON.stringify(file), 'utf8')
      await rename(temporary, path)
    } catch (error) {
      // A failed write or rename leaves the temporary behind.
      await rm(temporary, { force: true }).catch(() => undefined)
      // The cache is a speed-up; failing to keep it costs the next run a full read.
      console.warn('[usage] could not write the scan cache:', error)
    }
  }

  function roots(): UsageScanRoots {
    const home = deps.homeDir?.() ?? homedir()
    const env = deps.env?.() ?? process.env
    // Usage is read from the folders of the agents that BuildDog starts, which
    // are BuildDog's own (`agentConfigDir`), on purpose: it counts what was
    // run in BuildDog, and a person's runs outside it, in their global
    // folders, are theirs and are not counted. Gemini has no folder of its
    // own in BuildDog yet, so its usage is still read from its global folder.
    const context = localAgentConfigContext(home, env)
    return {
      claudeProjects: join(agentConfigDir('claude', context), 'projects'),
      codexHome: agentConfigDir('codex', context),
      opencodeData: opencodeDataDir(home, env),
      geminiHome: agentConfigDir('gemini', context),
      grokHome: agentConfigDir('grok', context),
      studioDirs: studioDirs(deps.getWorkspaces()),
      studioDatabase: join(deps.dataDir(), STUDIO_DATABASE_FILENAME),
    }
  }

  const runScan: UsageScanRunner =
    deps.runScan ??
    ((scanRoots, previous, onEntry, known) => {
      const path = deps.workerPath
      if (path && existsSync(path)) {
        return runInWorkers(path, scanRoots, previous, onEntry, activeWorkers, known).catch(() =>
          runUsageScan(scanRoots, previous, { onEntry, yieldEveryBytes: 2 << 20, known }),
        )
      }
      return runUsageScan(scanRoots, previous, {
        onEntry,
        yieldEveryBytes: 2 << 20,
        shouldStop: () => disposed,
        known,
      })
    })

  async function scanOnce(): Promise<void> {
    await load()
    const previous: Record<string, string> = {}
    const resumable: Record<string, UsageCacheEntry> = {}
    // A session last used long ago is unlikely to grow, and not worth the note of where it was read to.
    const lately = now() - RESUME_KEPT_MS
    for (const [key, entry] of entries) {
      previous[key] = entry.fp
      if (!entry.resume) continue
      if (entry.buckets.some((bucket) => bucket[0] >= lately)) resumable[key] = entry
      else delete entry.resume
    }
    let changed = 0
    const result = await runScan(
      roots(),
      previous,
      (entry) => {
        const known = entries.get(entry.key)
        entries.set(entry.key, known ? withDeletedParts(known, entry) : entry)
        changed += 1
      },
      resumable,
    )
    // A log that is gone takes its session out of the count, except where the
    // agent itself removed it: Claude Code deletes its logs after thirty days
    // and Codex moves an archived thread's away, and what they spent is still
    // spent. Those are kept until long out of every window, unless the same
    // session is found under another name (a log that moved), which would
    // count it twice.
    const gone = new Set(result.removed)
    const found = new Set<string>()
    for (const [key, entry] of entries) if (!gone.has(key)) found.add(`${entry.src}\u0000${entry.sessionId}`)
    const oldest = now() - KEEP_GONE_MS
    for (const key of gone) {
      const entry = entries.get(key)
      if (!entry) continue
      const kept =
        KEPT_WHEN_GONE.has(entry.src) &&
        !found.has(`${entry.src}\u0000${entry.sessionId}`) &&
        entry.buckets.some((bucket) => bucket[0] >= oldest)
      if (!kept && entries.delete(key)) changed += 1
    }
    sources = result.sources.map(({ id, found, error }) => ({ id, found, error }))
    scannedAt = now()
    scannedThisRun = true
    if (changed > 0 || !existsSync(cachePath())) await save()
    if (changed > 0) notify()
  }

  function scan(): Promise<void> {
    if (disposed) return Promise.resolve()
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      try {
        do {
          again = false
          await scanOnce()
        } while (again && !disposed)
      } catch (error) {
        console.warn('[usage] scan failed:', error)
      } finally {
        running = null
      }
    })()
    return running
  }

  function notify(): void {
    for (const { moduleId, listener } of [...listeners]) {
      try {
        listener()
      } catch (error) {
        console.error(`[usage] onChanged listener from module "${moduleId}" threw:`, error)
      }
    }
  }

  function chatTitle(workspaceId: string, agentId: string): string | null {
    const agent = deps.getWorkspaces().find((workspace) => workspace.id === workspaceId)?.agents?.[agentId]
    return agent?.name?.trim() || null
  }

  async function query(_moduleId: string, input: UsageQuery): Promise<UsageQueryResult> {
    const invalid = invalidQuery(input)
    if (invalid) return { ok: false, code: 'invalid_input', message: invalid }
    if (disposed) return { ok: false, code: 'unavailable', message: copy.main.usage.usageService.theAppIsShuttingDown }
    await ready()
    return {
      ok: true,
      rows: aggregateUsage(entries.values(), input, { workspaces: workspaceRefs(), chatTitle }),
      scannedAt,
      sources: sources.map((source) => ({ ...source })),
    }
  }

  /**
   * The first read of a run waits for a scan, so it never answers from a
   * cache that may be days old; later ones answer at once and start a scan in
   * the background when the last is stale. A read joins a scan already running
   * rather than queueing another; `fresh` waits for one that starts now.
   */
  async function ready(fresh = false): Promise<void> {
    await load()
    if (fresh) await scan()
    else if (!scannedThisRun) await (running ?? scan())
    else if (!running && (scannedAt === null || now() - scannedAt > staleMs)) void scan()
  }

  const workspaceRefs = () =>
    deps.getWorkspaces().map((workspace) => ({ id: workspace.id, folderPath: workspace.folderPath ?? null }))

  // Grouped by the hour (as the day key) so the window buckets into its own
  // days, and by speed so a premium tier is priced at its own rate.
  const pricedRows = (from: number, to: number): UsageLocalRows => ({
    rows: aggregateUsage(
      entries.values(),
      { from, to, groupBy: ['day', 'provider', 'model', 'session'] },
      { workspaces: workspaceRefs(), chatTitle, dayOf: String, bySpeed: true },
    ),
    scannedAt,
    sources: sources.map((source) => ({ ...source })),
  })

  /** Start a read of the logs when none has run this run, or the last is stale, and none is running. */
  function scanIfDue(): void {
    if (!running && (!scannedThisRun || scannedAt === null || now() - scannedAt > staleMs)) void scan()
  }

  async function localRows(request: {
    from: number
    to: number
    refresh?: boolean
    quick?: boolean
    wait?: boolean
  }): Promise<UsageLocalRows & { pricing: UsagePricing; scanning: boolean }> {
    const refresh = request.refresh === true
    if (!refresh && request.quick) {
      // The page opens on what was last counted; the read and the price list follow.
      await load()
      scanIfDue()
      const { pricing: prices, refreshing } = await pricing.peek()
      return { ...pricedRows(request.from, request.to), pricing: prices, scanning: running !== null || refreshing }
    }
    if (!refresh && request.wait) {
      await load()
      scanIfDue()
      const [prices] = await Promise.all([pricing.get(), running ?? Promise.resolve()])
      return { ...pricedRows(request.from, request.to), pricing: prices, scanning: false }
    }
    // The price list is fetched while the logs are read, not after.
    const [prices] = await Promise.all([pricing.get({ force: refresh }), ready(refresh)])
    return { ...pricedRows(request.from, request.to), pricing: prices, scanning: false }
  }

  async function report(request: UsageReportRequest): Promise<UsageReportResult> {
    const invalid = invalidWindow(request)
    if (invalid) return { ok: false, message: invalid }
    if (disposed) return { ok: false, message: copy.main.usage.usageService.theAppIsShuttingDown }
    const { rows: every, pricing: prices, scanning } = await localRows(request)
    const { from, to } = request
    const agents = request.agents?.length ? new Set(request.agents) : null
    const rows = agents ? every.filter((row) => agents.has(usageAgentOf(row.providerId ?? ''))) : every
    return {
      ok: true,
      report: {
        ...buildUsageReport({ rows, from, to, scannedAt, sources, pricing: prices }),
        ...(scanning ? { scanning: true } : {}),
      },
    }
  }

  async function peerRows(request: {
    from: number
    to: number
    refresh?: boolean
    wait?: boolean
  }): Promise<UsageLocalRows & { scanning: boolean }> {
    await load()
    let pending: Promise<void> | null = null
    if (request.refresh) pending = scan()
    else if (!scannedThisRun) pending = running ?? scan()
    else if (!running && (scannedAt === null || now() - scannedAt > staleMs)) void scan()
    if (pending && request.wait) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        pending,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, PEER_WAIT_MS)
          timer.unref?.()
        }),
      ])
      clearTimeout(timer)
    }
    // Still reading: the first read of this run has not finished, or the one
    // `refresh` asked for has not.
    const scanning = !scannedThisRun || (request.refresh === true && running !== null)
    return { ...pricedRows(request.from, request.to), scanning }
  }

  function onChanged(moduleId: string, listener: () => void): () => void {
    const entry = { moduleId, listener }
    listeners.add(entry)
    if (!poll && !disposed) {
      poll = setInterval(() => void scan(), pollMs)
      poll.unref?.()
    }
    return () => {
      listeners.delete(entry)
      if (listeners.size === 0 && poll) {
        clearInterval(poll)
        poll = null
      }
    }
  }

  return {
    registry: { query, onChanged },
    report,
    localRows,
    peerRows,
    refresh: scan,
    async dispose() {
      disposed = true
      if (poll) clearInterval(poll)
      poll = null
      listeners.clear()
      const workers = [...activeWorkers]
      activeWorkers.clear()
      await Promise.all(workers.map((worker) => worker.terminate().catch(() => undefined)))
    },
  }
}

const shared = new Map<string, UsageService>()

/**
 * The one usage service of this process for a data folder. The module host
 * (for modules) and the dashboard's IPC each ask for it, and share one scan,
 * one cache file and one worker rather than reading every log twice. The
 * first caller's deps build it. Whether an extension may read it is the
 * host's gate (extension-host-gate.ts), not this service's.
 */
export function sharedUsageService(deps: UsageServiceDeps): UsageService {
  const key = deps.dataDir()
  const known = shared.get(key)
  if (known) return known
  const service = createUsageService(deps)
  const dispose = service.dispose
  const entry: UsageService = {
    ...service,
    dispose: () => {
      shared.delete(key)
      return dispose()
    },
  }
  shared.set(key, entry)
  return entry
}

/**
 * The app's own usage service, for the dashboard's IPC and for the gateway's
 * `usage.report`, whichever asks first: the worker is built beside main's
 * entry (electron.vite.config.ts), and where it is not there (the server
 * built on its own), the scan runs inline.
 */
export function appUsageService(deps: Pick<UsageServiceDeps, 'dataDir' | 'getWorkspaces'>): UsageService {
  return sharedUsageService({
    dataDir: deps.dataDir,
    getWorkspaces: deps.getWorkspaces,
    workerPath: join(__dirname, 'usage-scan-worker.js'),
  })
}

/**
 * A Claude Code session read again, with what its last read counted and this
 * one no longer finds. Claude Code deletes a session's subagent logs each by
 * its own age, ahead of the main log, and the session is then read again from
 * what is left; its logs only ever grow otherwise, so in each hour the larger
 * of each count is the truer one.
 */
function withDeletedParts(known: UsageCacheEntry, next: UsageCacheEntry): UsageCacheEntry {
  if (next.src !== 'claude-code' || known.src !== 'claude-code') return next
  const keyOf = (bucket: UsageCacheEntry['buckets'][number]): string =>
    JSON.stringify([bucket[0], bucket[1], bucket[2], bucket[9] ?? null, bucket[11] ?? 0])
  const buckets = new Map(next.buckets.map((bucket) => [keyOf(bucket), bucket]))
  for (const old of known.buckets) {
    const bucket = buckets.get(keyOf(old))
    if (!bucket) {
      buckets.set(keyOf(old), old)
      continue
    }
    for (const index of [3, 4, 5, 6, 7, 8] as const) bucket[index] = Math.max(bucket[index], old[index])
    if (old[10]) {
      bucket[9] ??= null
      bucket[10] = Math.max(bucket[10] ?? 0, old[10])
    }
  }
  return { ...next, buckets: [...buckets.values()] }
}

/** Why a report's window cannot be read, or null when it can. */
export function invalidWindow(request: { from?: unknown; to?: unknown } | null | undefined): string | null {
  const from = request?.from
  const to = request?.to
  if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !(to > from)) {
    return copy.main.usage.usageService.aUsageReportNeedsA
  }
  return null
}

/** OpenCode's data folder: under `$XDG_DATA_HOME` when set, as OpenCode itself resolves it on every platform. */
export function opencodeDataDir(home: string, env: NodeJS.ProcessEnv): string {
  const xdg = env.XDG_DATA_HOME?.trim()
  return xdg ? join(xdg, 'opencode') : join(home, '.local', 'share', 'opencode')
}

/**
 * Each open workspace's chats, by the name their logs go by in the data
 * folder's database (`<chat>/…`), with the root each runs in: the worktree
 * when one of its agents runs in one, since that is the folder its usage was
 * spent in. A folder on an SSH machine is that machine's to count.
 */
export function studioDirs(workspaces: readonly UsageServiceWorkspace[]): UsageStudioDir[] {
  const dirs = new Map<string, UsageStudioDir>()
  for (const workspace of workspaces) {
    const folder = workspace.folderPath?.trim() ? workspace.folderPath : null
    const roots = new Set<string>(folder ? [folder] : [])
    for (const agent of Object.values(workspace.agents ?? {})) {
      if (!agent || agent.runtimeKind !== 'conversation') continue
      const root = conversationWorkingRoot(agent, folder)
      if (root) roots.add(root)
    }
    for (const root of roots) {
      let dir: string
      try {
        dir = workspaceStorePath(root, 'conversations', conversationStorageSegment(workspace.id))
      } catch {
        // A folder on an SSH machine: its chats' usage is that machine's.
        continue
      }
      dirs.set(dir, { dir, workspaceId: workspace.id, root, chatKey: chatKey(dir) })
    }
  }
  return [...dirs.values()]
}

function invalidQuery(input: UsageQuery): string | null {
  if (!input || typeof input !== 'object') return copy.main.usage.usageService.aQueryIsRequired
  if (typeof input.from !== 'number' || !Number.isFinite(input.from))
    return copy.main.usage.usageService.fromMustBeATime
  if (typeof input.to !== 'number' || !Number.isFinite(input.to)) return copy.main.usage.usageService.toMustBeATime
  if (input.to <= input.from) return copy.main.usage.usageService.toMustBeAfterFrom
  if (input.groupBy !== undefined) {
    if (!Array.isArray(input.groupBy)) return copy.main.usage.usageService.groupByMustBeAList
    const unknown = input.groupBy.find((dimension) => !GROUP_BY.has(dimension))
    if (unknown !== undefined) return copy.main.usage.usageService.isNotAUsageDimension(String(unknown))
  }
  return null
}

/**
 * Scan on a worker thread. A read of everything (nothing cached: a first run,
 * or a cache of an older version) is shared between several workers, each
 * folding a part of the logs, so it takes a fraction of the time; every other
 * scan reads the few logs that moved, on one.
 */
async function runInWorkers(
  path: string,
  roots: UsageScanRoots,
  previous: Record<string, string>,
  onEntry: (entry: UsageCacheEntry) => void,
  active: Set<Worker>,
  known: Record<string, UsageCacheEntry>,
): Promise<UsageScanResult> {
  const count =
    Object.keys(previous).length === 0 ? Math.max(1, Math.min(FIRST_READ_WORKERS, availableParallelism() - 1)) : 1
  if (count === 1) return runInWorker(path, roots, previous, onEntry, active, undefined, known)
  const results = await Promise.all(
    Array.from({ length: count }, (_, index) => runInWorker(path, roots, previous, onEntry, active, { index, count })),
  )
  // Each part found the same logs; only what it folded is its own.
  return { ...results[0]!, changed: results.reduce((sum, result) => sum + result.changed, 0) }
}

function runInWorker(
  path: string,
  roots: UsageScanRoots,
  previous: Record<string, string>,
  onEntry: (entry: UsageCacheEntry) => void,
  active: Set<Worker>,
  part?: { index: number; count: number },
  known?: Record<string, UsageCacheEntry>,
): Promise<UsageScanResult> {
  return new Promise<UsageScanResult>((resolve, reject) => {
    const worker = new Worker(path)
    worker.unref()
    active.add(worker)
    let settled = false
    const finish = (outcome: () => void): void => {
      if (settled) return
      settled = true
      active.delete(worker)
      outcome()
      void worker.terminate().catch(() => undefined)
    }
    worker.on(
      'message',
      (
        message:
          | { type: 'entry'; entry: UsageCacheEntry }
          | { type: 'done'; result: UsageScanResult }
          | { type: 'error'; message: string },
      ) => {
        if (message.type === 'entry') onEntry(message.entry)
        else if (message.type === 'done') finish(() => resolve(message.result))
        else finish(() => reject(new Error(message.message)))
      },
    )
    worker.on('error', (error) => finish(() => reject(error)))
    worker.on('exit', (code) =>
      finish(() => reject(new Error(copy.main.usage.usageService.theUsageScanWorkerStopped(code)))),
    )
    worker.postMessage({ type: 'scan', roots, previous, ...(part ? { part } : {}), ...(known ? { known } : {}) })
  })
}
