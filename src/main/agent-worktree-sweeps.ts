import {
  agentWorktreeCleanupPlan,
  chatsReclaimedBy,
  type CleanupWorkspace,
} from '../shared/agent-worktree-cleanup-plan'
import type { AgentWorktreeCleanupReport } from '../shared/ipc/git'
import { samePath } from '../shared/paths'
import type { AgentWorktreeCleanupRun } from './agent-worktree-cleanup'
import { shownWorkspaceIds, type WorkspaceSyncEvent, type WorkspaceSyncState } from '../shared/workspace-sync'
import { errorMessage } from '../shared/errors'

/**
 * Runs the agent worktree cleanup (agent-worktree-cleanup.ts) unattended, from
 * the Studio core beside the records, so that it runs with no window open.
 *
 * It used to be scheduled by the primary window. A window that was not open,
 * or whose sweep never came back, swept nothing, and an empty `catch` hid
 * every failure. Finished worktrees were then never given back, and the pool
 * filled. Here every sweep writes its start, what each project's sweep did or
 * why it failed, and its end to the diagnostics log. A sweep that is due while
 * the last one still runs says so, and runs once that one ends.
 *
 * When: a little after start, a minute after an agent is removed or a chat is
 * settled or removed (one pending at a time), an hour after the latest settle
 * (main's idle rule keeps a worktree that git wrote to within the hour, which
 * a chat settled by its merge usually is), and every six hours.
 *
 * What it may take is unchanged: the same plan the Worktree manager's "Clean
 * up" sends (`agentWorktreeCleanupPlan`), with a settled chat that a window
 * shows still keeping everything, and only worktrees this profile locked
 * (`ownedOnly`).
 */

export const FIRST_SWEEP_DELAY_MS = 2 * 60_000
export const AFTER_CHANGE_DELAY_MS = 60_000
export const SWEEP_INTERVAL_MS = 6 * 60 * 60_000
export const AFTER_SETTLE_FOLLOW_UP_MS = 61 * 60_000
/**
 * How long one project's cleanup may take before the sweep gives up on it and
 * goes on. A large repository with dozens of worktrees takes under a minute;
 * every git command has its own time limit (git-run.ts), so ten minutes is
 * only reached by a step that will never come back.
 */
export const PROJECT_TIME_LIMIT_MS = 10 * 60_000

type SweepRecords = { workspaces: readonly CleanupWorkspace[] } & Pick<
  WorkspaceSyncState,
  'activeChat' | 'workspaceWindows' | 'chatViews'
>

export type AgentWorktreeSweepsDeps = {
  /** The registry's records as they are now: read again for each project. */
  records(): SweepRecords
  /**
   * The chats on screen, or null while that is not known yet: then every chat
   * may be, and each keeps its worktree. Left out: what this Studio's own
   * windows show.
   */
  shown?(records: SweepRecords): ReadonlySet<string> | null
  cleanup(input: AgentWorktreeCleanupRun): Promise<AgentWorktreeCleanupReport>
  /** Forget a cleanup that ran past its time limit, so that the next sweep does not wait on it. */
  abandon?(input: AgentWorktreeCleanupRun): void
  /**
   * The projects that have a worktree pool on this machine. A cleanup that an
   * agent asks for covers them too, though no chat on record mentions them
   * any more. Left out: only the projects on record.
   */
  poolProjects?(): Promise<readonly string[]>
  /** Mark these chats' worktrees as given back, so that opening one brings it back. */
  markReclaimed(workspaceIds: string[], at: number): void
  log(line: string): void
  now?: () => number
}

/**
 * What a cleanup that an agent asked for did: every project on record, which
 * the cleanup may be scoped to, and each swept project's report, or why it failed.
 */
export type AgentWorktreeCleanUpAnswer = {
  projects: string[]
  results: Array<{ repoRoot: string; report: AgentWorktreeCleanupReport } | { repoRoot: string; error: string }>
}

/** Why a registry change asks for a sweep: a chat settled, or an agent or chat went. */
function sweepReasonOf(event: WorkspaceSyncEvent): 'settled' | 'removed' | null {
  switch (event.type) {
    case 'workspace.removed':
      return 'removed'
    case 'workspace.fields_updated':
      return typeof event.payload.patch.settledAt === 'number' ? 'settled' : null
    case 'workspace.agents_updated':
      return event.payload.patch === null ? 'removed' : null
    default:
      return null
  }
}

/** One project's report in a line: how many worktrees went each way. */
function summary(report: AgentWorktreeCleanupReport): string {
  const counts = new Map<string, number>()
  for (const entry of report.entries) counts.set(entry.verdict, (counts.get(entry.verdict) ?? 0) + 1)
  const parts = [...counts].map(([verdict, count]) => `${count} ${verdict}`)
  const branches = report.deletedBranches?.length ?? 0
  if (branches > 0) parts.push(`${branches} branch(es) deleted`)
  // not-copy: why a sweep ran goes only into its diagnostics log line, which no window shows.
  return parts.length > 0 ? parts.join(', ') : 'nothing to do'
}

export function createAgentWorktreeSweeps(deps: AgentWorktreeSweepsDeps) {
  const now = deps.now ?? Date.now
  const timers = new Set<NodeJS.Timeout>()
  let periodic: NodeJS.Timeout | null = null
  let soon: NodeJS.Timeout | null = null
  let followUp: NodeJS.Timeout | null = null
  let runningSince: number | null = null
  let again = false
  let stopped = false

  const later = (job: () => void, ms: number): NodeJS.Timeout => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      job()
    }, ms)
    timer.unref?.()
    timers.add(timer)
    return timer
  }

  /**
   * One project's cleanup, with the records read just before it is listed: a
   * worktree made while an earlier project was swept is protected by the
   * records as they are now. Gives up after the time limit, and marks the
   * chats whose folders it gave back.
   */
  async function sweepProject(
    repoRoot: string,
    extra: Pick<AgentWorktreeCleanupRun, 'dryRun' | 'nothingInProgress' | 'agentWorktreesOnly'>,
  ): Promise<AgentWorktreeCleanupReport> {
    const records = deps.records()
    const shown = deps.shown ? deps.shown(records) : shownWorkspaceIds(records)
    const plan = agentWorktreeCleanupPlan(records.workspaces, shown ?? records.workspaces.map(({ id }) => id))
    const input: AgentWorktreeCleanupRun = {
      repoRoot,
      protectedPaths: plan.protectedPaths,
      agentIds: plan.agentIds,
      agentKeys: plan.agentKeys,
      keepBranches: plan.keepBranches,
      ownedOnly: true,
      ...extra,
    }
    let limit: NodeJS.Timeout | undefined
    const report = await Promise.race([
      deps.cleanup(input),
      new Promise<never>((_, reject) => {
        limit = setTimeout(() => {
          deps.abandon?.(input)
          // not-copy: this reason goes only into the sweep's diagnostics log line, which no window shows.
          reject(new Error(`it timed out after ${Math.round(PROJECT_TIME_LIMIT_MS / 60_000)} minutes`))
        }, PROJECT_TIME_LIMIT_MS)
        limit.unref?.()
      }),
    ]).finally(() => clearTimeout(limit))
    const reclaimed = chatsReclaimedBy(deps.records().workspaces, report)
    if (reclaimed.length > 0) deps.markReclaimed(reclaimed, now())
    return report
  }

  async function sweep(why: string): Promise<void> {
    if (stopped) return
    if (runningSince !== null) {
      again = true
      deps.log(`sweep (${why}) waits: the one that started ${new Date(runningSince).toISOString()} is still running`)
      return
    }
    const startedAt = now()
    runningSince = startedAt
    let failed = 0
    try {
      const { repoRoots } = agentWorktreeCleanupPlan(deps.records().workspaces)
      deps.log(`sweep started (${why}): ${repoRoots.length} project(s)`)
      for (const repoRoot of repoRoots) {
        if (stopped) break
        try {
          const report = await sweepProject(repoRoot, {})
          deps.log(`${repoRoot}: ${summary(report)}`)
        } catch (error) {
          failed += 1
          deps.log(`${repoRoot}: the sweep failed: ${errorMessage(error)}`)
        }
      }
      deps.log(
        `sweep finished in ${Math.round((now() - startedAt) / 1000)} s${failed > 0 ? `; ${failed} project(s) failed` : ''}`,
      )
    } catch (error) {
      deps.log(`sweep failed: ${errorMessage(error)}`)
    } finally {
      runningSince = null
      if (again && !stopped) {
        again = false
        // not-copy: why a sweep ran goes only into its diagnostics log line, which no window shows.
        void sweep('asked for while the last one ran')
      }
    }
  }

  /**
   * The cleanup a person asks for through an agent (`worktree.cleanup`),
   * saying that no work is in progress: every project on record and every
   * project with a worktree pool here, or the one whose checkout is
   * `repoRoot`. It is the same sweep, by the same rules, with three
   * differences. A pool slot that is clean, pushed and unused goes now, not
   * after the idle period. The pool's idle slots go too, the ready spares and
   * the ones parked for a chat alike. A worktree that BuildDog did not make
   * is left alone. It runs beside the scheduled sweep rather than waiting for
   * it, and answers with each project's report, or why that project failed.
   */
  async function cleanUp(options: { repoRoot?: string; dryRun: boolean }): Promise<AgentWorktreeCleanUpAnswer> {
    const projects = agentWorktreeCleanupPlan(deps.records().workspaces).repoRoots
    for (const root of (await deps.poolProjects?.().catch(() => [])) ?? []) {
      if (!projects.some((known) => samePath(known, root))) projects.push(root)
    }
    const chosen = options.repoRoot ? projects.filter((root) => samePath(root, options.repoRoot!)) : projects
    deps.log(`cleanup asked for by an agent${options.dryRun ? ' (dry run)' : ''}: ${chosen.length} project(s)`)
    const results: AgentWorktreeCleanUpAnswer['results'] = []
    for (const repoRoot of chosen) {
      if (stopped) break
      try {
        const report = await sweepProject(repoRoot, {
          dryRun: options.dryRun,
          nothingInProgress: true,
          agentWorktreesOnly: true,
        })
        deps.log(`${repoRoot}: ${summary(report)}`)
        results.push({ repoRoot, report })
      } catch (error) {
        deps.log(`${repoRoot}: the cleanup failed: ${errorMessage(error)}`)
        results.push({ repoRoot, error: errorMessage(error) })
      }
    }
    return { projects, results }
  }

  return {
    /** Sweep every project on record now. Never rejects: what fails is logged. */
    sweep,
    cleanUp,
    start(): void {
      if (stopped || periodic) return
      // not-copy: why a sweep ran goes only into its diagnostics log line, which no window shows.
      later(() => void sweep('after start'), FIRST_SWEEP_DELAY_MS)
      // not-copy: why a sweep ran goes only into its diagnostics log line, which no window shows.
      periodic = setInterval(() => void sweep('every six hours'), SWEEP_INTERVAL_MS)
      periodic.unref?.()
    },
    /** Hear a registry change; a settle, or an agent or chat removed, asks for a sweep. */
    onEvent(event: WorkspaceSyncEvent): void {
      if (stopped) return
      const reason = sweepReasonOf(event)
      if (!reason) return
      if (reason === 'settled') {
        // Pushed back by every settle: the latest is the one whose hour is not up.
        if (followUp) {
          clearTimeout(followUp)
          timers.delete(followUp)
        }
        followUp = later(() => {
          followUp = null
          // not-copy: why a sweep ran goes only into its diagnostics log line, which no window shows.
          void sweep('an hour after a chat settled')
        }, AFTER_SETTLE_FOLLOW_UP_MS)
      }
      if (soon) return
      soon = later(() => {
        soon = null
        // not-copy: why a sweep ran goes only into its diagnostics log line, which no window shows.
        void sweep(reason === 'settled' ? 'a chat settled' : 'an agent or chat was removed')
      }, AFTER_CHANGE_DELAY_MS)
    },
    stop(): void {
      stopped = true
      if (periodic) clearInterval(periodic)
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
  }
}
