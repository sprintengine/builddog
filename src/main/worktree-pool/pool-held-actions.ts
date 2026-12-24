import type { WorktreePoolActionResult } from '../../shared/ipc/worktree-pool'
import { worktreeBranchName } from '../../shared/worktree-branch'
import type { SlotRecord } from './pool-store'
import { operationInProgress, readSlotGitDir, readSlotStatus, removeSlotMarker } from './slot-git'
import { blockedMessage } from '../worktree-leases'
import { type PoolContext, type PoolRuntime, holdIdle, messageOf } from './pool-context'
import { unlockIfOurs } from './pool-slot-steps'
import { returnSlot } from './pool-return'
import { copy } from '../../shared/copy'

/** What a person can do with a held slot (worktree-pool-service.ts): commit, stash, discard or keep its work. */

// ── Held-slot actions ────────────────────────────────────────────────────

export async function heldAction(
  ctx: PoolContext,
  pool: PoolRuntime,
  slot: SlotRecord,
  action: 'commit' | 'stash' | 'discard' | 'keep',
  message: string | undefined,
): Promise<WorktreePoolActionResult> {
  if (slot.state !== 'held') return { ok: false, message: copy.main.worktreePool.poolHeldActions.thatWorktreeIsNotHeld }
  // Held until the action is done; the return after it takes its own.
  if (pool.busy.has(slot.id)) return { ok: false, message: copy.main.worktreePool.poolHeldActions.thatWorktreeIsBusy }
  const pathHold = await holdIdle(
    ctx,
    slot.path,
    copy.main.worktreePool.poolHeldActions.thePoolIsActingOnTheWork(action),
  )
  if (!('release' in pathHold)) {
    return {
      ok: false,
      message:
        'blockedBy' in pathHold
          ? blockedMessage(pathHold)
          : copy.main.worktreePool.poolHeldActions.somethingIsRunningOrStarting,
    }
  }
  // From here every way out gives up the hold and, once it is set, the busy
  // mark: a record that cannot be written must not leave the path held.
  let marked = false
  try {
    const began = await ctx.withPool(pool, async () => {
      if (pool.busy.has(slot.id) || slot.state !== 'held') return false
      pool.busy.add(slot.id)
      marked = true
      slot.op = { kind: 'held-action', startedAt: ctx.now(), pid: process.pid }
      await ctx.persist(pool)
      return true
    })
    if (!began) return { ok: false, message: copy.main.worktreePool.poolHeldActions.thatWorktreeIsBusy }
    const refused =
      action === 'keep' ? await keepAsOrdinary(ctx, pool, slot) : await settleWork(ctx, pool, slot, action, message)
    if (refused) return refused
  } finally {
    try {
      if (marked) {
        await ctx.withPool(pool, async () => {
          if (pool.record.slots.includes(slot)) {
            slot.op = null
            await ctx.persist(pool)
          }
        })
      }
    } finally {
      if (marked) pool.busy.delete(slot.id)
      pathHold.release()
    }
  }
  const returned = await returnSlot(ctx, pool, slot)
  if (returned === 'returned') return { ok: true, message: copy.main.worktreePool.poolHeldActions.returnedToThePool }
  const after = ctx.slotById(pool, slot.id)
  return {
    ok: true,
    message: copy.main.worktreePool.poolHeldActions.doneButTheWorktreeIs(after?.held?.reason ?? returned),
  }
}

/** Drop a held slot from the pool: from now on it is an ordinary worktree. */
async function keepAsOrdinary(
  ctx: PoolContext,
  pool: PoolRuntime,
  slot: SlotRecord,
): Promise<WorktreePoolActionResult> {
  await unlockIfOurs(ctx, pool, slot.path)
  // No longer the pool's: nothing may ever adopt it back.
  await removeSlotMarker(ctx.git, slot.path).catch((error: unknown) =>
    ctx.log(`${slot.path}: could not remove its slot mark (${messageOf(error)})`),
  )
  await ctx.withPool(pool, async () => {
    pool.record.slots = pool.record.slots.filter((candidate) => candidate !== slot)
    pool.record.releasedPaths.push(slot.path)
    await ctx.persist(pool)
  })
  ctx.log(`${slot.path}: kept as an ordinary worktree`)
  return { ok: true, message: copy.main.worktreePool.poolHeldActions.keptAsAnOrdinaryWorktree }
}

/** Commit, stash or discard a held slot's work: why that was refused or failed, or null once nothing is left. */
async function settleWork(
  ctx: PoolContext,
  pool: PoolRuntime,
  slot: SlotRecord,
  action: 'commit' | 'stash' | 'discard',
  message: string | undefined,
): Promise<{ ok: false; message: string } | null> {
  const words = copy.main.worktreePool.poolHeldActions
  /** Run git in the slot: what it said when it failed, or null. */
  const failed = async (args: string[], otherwise: string): Promise<{ ok: false; message: string } | null> => {
    const result = await ctx.git(slot.path, args)
    return result.ok ? null : { ok: false, message: result.message ?? otherwise }
  }
  const gitDir = await readSlotGitDir(ctx.git, slot.path)
  const operation = gitDir ? await operationInProgress(gitDir) : null
  if (action === 'discard') {
    if (operation) {
      const abort = operation === 'bisect' ? ['bisect', 'reset'] : [operation, '--abort']
      const stuck = await failed(abort, words.couldNotAbortThe(operation))
      if (stuck) return stuck
    }
    return (
      (await failed(['reset', '--hard', '--quiet', 'HEAD', '--'], words.gitResetFailed)) ??
      (await failed(['clean', '-fd', '--quiet'], words.gitCleanFailed))
    )
  }
  if (operation) return { ok: false, message: words.aIsInProgressFinish(operation) }
  const status = await readSlotStatus(ctx.git, slot.path)
  if (!status.ok) return status
  if (action === 'stash') {
    const label = `worktree pool ${slot.id}: ${slot.held?.branch ?? 'held changes'}`
    return failed(['stash', 'push', '--include-untracked', '-m', label], words.gitStashFailed)
  }
  if (status.status.branch === null && status.status.oid) {
    const name = `${slot.held?.branch ?? worktreeBranchName(ctx.branchPrefix(), slot.id)}-held-${status.status.oid.slice(0, 7)}`
    const stuck = await failed(['switch', '--quiet', '-c', name], words.couldNotCreateABranch)
    if (stuck) return stuck
    await ctx.recordBranch(pool.record.repoRoot, name)
  }
  return (
    (await failed(['add', '--all'], words.gitAddFailed)) ??
    (await failed(['commit', '--quiet', '-m', message?.trim() || words.workLeftInAPooled], words.gitCommitFailed))
  )
}
