import {
  agentWorktreeCleanupPlan,
  chatsReclaimedBy,
  type CleanupWorkspace,
} from '../shared/agent-worktree-cleanup-plan'
import type { AgentWorktreeCleanupInput, AgentWorktreeCleanupReport } from '../shared/ipc/git'
import { shownWorkspaceIds, type WorkspaceSyncEvent, type WorkspaceSyncState } from '../shared/workspace-sync'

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
  cleanup(input: AgentWorktreeCleanupInput): Promise<AgentWorktreeCleanupReport>
  /** Forget a cleanup that ran past its time limit, so that the next sweep does not wait on it. */
  abandon?(input: AgentWorktreeCleanupInput): void
  /** Mark these chats' worktrees as given back, so that opening one brings it back. */
  markReclaimed(workspaceIds: string[], at: number): void
  log(line: string): void
  now?: () => number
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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
          // Read per project, just before it is listed: a worktree made while
          // an earlier project was swept is protected by the records as they
          // are now.
          const records = deps.records()
          const plan = agentWorktreeCleanupPlan(records.workspaces, shownWorkspaceIds(records))
          const input: AgentWorktreeCleanupInput = {
            repoRoot,
            protectedPaths: plan.protectedPaths,
            agentIds: plan.agentIds,
            agentKeys: plan.agentKeys,
            keepBranches: plan.keepBranches,
            ownedOnly: true,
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
          deps.log(`${repoRoot}: ${summary(report)}`)
        } catch (error) {
          failed += 1
          deps.log(`${repoRoot}: the sweep failed: ${messageOf(error)}`)
        }
      }
      deps.log(
        `sweep finished in ${Math.round((now() - startedAt) / 1000)} s${failed > 0 ? `; ${failed} project(s) failed` : ''}`,
      )
    } catch (error) {
      deps.log(`sweep failed: ${messageOf(error)}`)
    } finally {
      runningSince = null
      if (again && !stopped) {
        again = false
        // not-copy: why a sweep ran goes only into its diagnostics log line, which no window shows.
        void sweep('asked for while the last one ran')
      }
    }
  }

  return {
    /** Sweep every project on record now. Never rejects: what fails is logged. */
    sweep,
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

export type AgentWorktreeSweeps = ReturnType<typeof createAgentWorktreeSweeps>
