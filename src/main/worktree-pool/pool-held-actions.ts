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

const ACTING = { commit: 'committing', stash: 'stashing', discard: 'discarding', keep: 'keeping' } as const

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
  const pathHold = await holdIdle(ctx, slot.path, `the pool is ${ACTING[action]} the work in this worktree`)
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
  let outcome: WorktreePoolActionResult = { ok: true, message: null }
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
    const gitDir = await readSlotGitDir(ctx.git, slot.path)
    const operation = gitDir ? await operationInProgress(gitDir) : null
    if (action === 'keep') {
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
    if (action === 'commit' || action === 'stash') {
      if (operation) {
        outcome = { ok: false, message: copy.main.worktreePool.poolHeldActions.aIsInProgressFinish(operation) }
        return outcome
      }
      const status = await readSlotStatus(ctx.git, slot.path)
      if (!status.ok) return (outcome = { ok: false, message: status.message })
      if (action === 'commit') {
        if (status.status.branch === null && status.status.oid) {
          const name = `${slot.held?.branch ?? worktreeBranchName(ctx.branchPrefix(), slot.id)}-held-${status.status.oid.slice(0, 7)}`
          const onBranch = await ctx.git(slot.path, ['switch', '--quiet', '-c', name])
          if (!onBranch.ok)
            return (outcome = {
              ok: false,
              message: onBranch.message ?? copy.main.worktreePool.poolHeldActions.couldNotCreateABranch,
            })
          await ctx.recordBranch(pool.record.repoRoot, name)
        }
        const added = await ctx.git(slot.path, ['add', '--all'])
        if (!added.ok)
          return (outcome = {
            ok: false,
            message: added.message ?? copy.main.worktreePool.poolHeldActions.gitAddFailed,
          })
        const committed = await ctx.git(slot.path, [
          'commit',
          '--quiet',
          '-m',
          message?.trim() || 'Work left in a pooled worktree',
        ])
        if (!committed.ok)
          return (outcome = {
            ok: false,
            message: committed.message ?? copy.main.worktreePool.poolHeldActions.gitCommitFailed,
          })
      } else {
        const stashed = await ctx.git(slot.path, [
          'stash',
          'push',
          '--include-untracked',
          '-m',
          `worktree pool ${slot.id}: ${slot.held?.branch ?? 'held changes'}`,
        ])
        if (!stashed.ok)
          return (outcome = {
            ok: false,
            message: stashed.message ?? copy.main.worktreePool.poolHeldActions.gitStashFailed,
          })
      }
    } else if (action === 'discard') {
      if (operation) {
        const abort =
          operation === 'bisect' ? ['bisect', 'reset'] : [operation === 'revert' ? 'revert' : operation, '--abort']
        const aborted = await ctx.git(slot.path, abort)
        if (!aborted.ok)
          return (outcome = {
            ok: false,
            message: aborted.message ?? copy.main.worktreePool.poolHeldActions.couldNotAbortThe(operation),
          })
      }
      const reset = await ctx.git(slot.path, ['reset', '--hard', '--quiet', 'HEAD', '--'])
      if (!reset.ok)
        return (outcome = {
          ok: false,
          message: reset.message ?? copy.main.worktreePool.poolHeldActions.gitResetFailed,
        })
      const cleaned = await ctx.git(slot.path, ['clean', '-fd', '--quiet'])
      if (!cleaned.ok)
        return (outcome = {
          ok: false,
          message: cleaned.message ?? copy.main.worktreePool.poolHeldActions.gitCleanFailed,
        })
    }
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
  if (outcome.ok && pool.record.slots.includes(slot)) {
    const returned = await returnSlot(ctx, pool, slot)
    if (returned !== 'returned') {
      const after = ctx.slotById(pool, slot.id)
      return {
        ok: true,
        message: copy.main.worktreePool.poolHeldActions.doneButTheWorktreeIs(after?.held?.reason ?? returned),
      }
    }
    return { ok: true, message: copy.main.worktreePool.poolHeldActions.returnedToThePool }
  }
  return outcome
}
