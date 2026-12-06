// How a pull request's checks stand, counted: the summary an extension reads
// beside the pull request's state (`getPullRequestService`). Every read the
// record takes carries it, so no read is added to learn it:
//
// - the plain state read (`gh pr view --json statusCheckRollup`) and the
//   watch's full read carry the head's rollup as a list of runs and statuses;
// - the watch's batched fingerprint carries the same rollup as counts by
//   state (`checkRunCountsByState`, `statusContextCountsByState`).
//
// Both describe one list, the rollup GitHub keeps for the head commit, so
// both are counted the same way, run by run: a check run twice (a rerun, or a
// workflow on two triggers) counts twice. The watch's own news folds runs
// into one check per name (`pull-request-watch-read.ts`); a summary of counts
// does not need that, and a fold could not be made from the fingerprint.
//
// What counts as passed and failed is decided here once, for the watch's
// reader too, so the summary and the news never disagree about one run.

import { isRecord } from '../../shared/records'

/** The runs and statuses on a pull request's head commit, by how they stand. */
export type PullRequestCheckCounts = { passed: number; failed: number; pending: number }

export type PullRequestCheckStatus = 'pending' | 'passed' | 'failed'

const PASSED_CONCLUSIONS = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED'])
// A finished run that needs someone (`ACTION_REQUIRED`) or never got going
// (`STARTUP_FAILURE`, `STALE`) is not green.
const FAILED_CONCLUSIONS = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'])

/** A check run by its status and conclusion (upper case, as GitHub spells them). */
export function checkRunStatus(status: string, conclusion: string): PullRequestCheckStatus {
  const finished = status === 'COMPLETED' && conclusion !== ''
  if (!finished) return 'pending'
  if (PASSED_CONCLUSIONS.has(conclusion)) return 'passed'
  if (FAILED_CONCLUSIONS.has(conclusion)) return 'failed'
  return 'pending'
}

/** A commit status by its state (upper case). */
export function statusContextStatus(state: string): PullRequestCheckStatus {
  if (state === 'SUCCESS') return 'passed'
  if (state === 'FAILURE' || state === 'ERROR') return 'failed'
  return 'pending'
}

/**
 * `gh pr view --json statusCheckRollup`: one entry per run or status. Undefined
 * when the answer does not carry the field, so a read that did not ask keeps
 * what was known.
 */
export function countCheckRollup(rollup: unknown): PullRequestCheckCounts | undefined {
  if (!Array.isArray(rollup)) return undefined
  const counts: PullRequestCheckCounts = { passed: 0, failed: 0, pending: 0 }
  for (const raw of rollup) {
    if (!isRecord(raw)) continue
    const isStatus = raw.__typename === 'StatusContext' || (typeof raw.context === 'string' && raw.name === undefined)
    const status = isStatus
      ? statusContextStatus(upper(raw.state))
      : checkRunStatus(upper(raw.status), upper(raw.conclusion))
    counts[status] += 1
  }
  return counts
}

/**
 * A GraphQL pull request node's `commits(last:1){nodes{commit{statusCheckRollup{contexts{…CountsByState}}}}}`.
 * A head with no rollup has no checks (zero of each). Undefined when the node
 * does not carry the commits at all.
 */
export function countCheckRollupByState(node: Record<string, unknown>): PullRequestCheckCounts | undefined {
  const commits = node.commits
  if (!isRecord(commits) || !Array.isArray(commits.nodes)) return undefined
  const counts: PullRequestCheckCounts = { passed: 0, failed: 0, pending: 0 }
  const head = commits.nodes[commits.nodes.length - 1]
  const commit = isRecord(head) && isRecord(head.commit) ? head.commit : null
  const rollup = commit && isRecord(commit.statusCheckRollup) ? commit.statusCheckRollup : null
  const contexts = rollup && isRecord(rollup.contexts) ? rollup.contexts : null
  if (!contexts) return counts
  for (const row of Array.isArray(contexts.checkRunCountsByState) ? contexts.checkRunCountsByState : []) {
    if (!isRecord(row)) continue
    // A run's state here is its conclusion once it finished, its status before.
    const state = upper(row.state)
    const status = PASSED_CONCLUSIONS.has(state) ? 'passed' : FAILED_CONCLUSIONS.has(state) ? 'failed' : 'pending'
    counts[status] += count(row.count)
  }
  for (const row of Array.isArray(contexts.statusContextCountsByState) ? contexts.statusContextCountsByState : []) {
    if (!isRecord(row)) continue
    counts[statusContextStatus(upper(row.state))] += count(row.count)
  }
  return counts
}

/** Whether two summaries say the same; null is "not read". */
export function sameCheckCounts(a: PullRequestCheckCounts | null, b: PullRequestCheckCounts | null): boolean {
  if (a === null || b === null) return a === b
  return a.passed === b.passed && a.failed === b.failed && a.pending === b.pending
}

function upper(value: unknown): string {
  return typeof value === 'string' ? value.toUpperCase() : ''
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0
}
