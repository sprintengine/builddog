import { randomUUID } from 'crypto'
import { rm } from 'fs/promises'
import { basename, dirname } from 'path'
import { comparablePath } from '../../shared/host-paths'
import { pathInside } from '../agent-worktree-keep-checks'
import type { GitWorktreeEntry } from '../git'
import { agentWorktreeLockName } from '../agent-worktree-lock'
import { pathExists } from '../git-utils'
import { parseGitWorktreePorcelain, runGitWorktreeListPorcelain } from '../git-worktree-list'
import { removeWorktreeLeftovers } from '../worktree-leftovers'
import { removeLinkedWorktree } from '../worktree-removal'
import { withWorktreeRegistryLock } from '../worktree-registry-lock'
import type { SlotRecord } from './pool-store'
import { hasSlotMarker } from './slot-git'
import { poolSlotNumber, poolSlotStemForContainer } from '../../shared/worktree-pool-slot-name'
import { type PoolContext, type PoolRuntime, tail, messageOf } from './pool-context'
import { forgetRegistration } from './pool-slot-steps'
import { returnSlot } from './pool-return'
import { evictSlot } from './pool-eviction'
import { freeWithoutRecord } from './pool-idle'
import { copy } from '../../shared/copy'

/** Crash recovery (worktree-pool-service.ts): finishing or holding what a previous run left mid-step. */

// ── Recovery ─────────────────────────────────────────────────────────────

/**
 * Put a pool loaded from disk back into a state the service can drive. The
 * rule for each interrupted step is the least destructive one that finishes
 * it: a lease or a return is redone as a return (which only ever detaches a
 * clean tree), a reset is resumed only over its own half-done work by the
 * next lease, and anything the pool cannot account for is held.
 */
export async function recoverPool(ctx: PoolContext, pool: PoolRuntime): Promise<void> {
  const record = pool.record
  const listed = await runGitWorktreeListPorcelain(ctx.git, record.repoRoot)
  // not-copy: The pool service catches this and only logs it before it tries the recovery again.
  if (!listed.ok) throw new Error(`git worktree list failed: ${tail(listed.message) ?? 'no reason given'}`)
  const registered = new Map<string, GitWorktreeEntry>()
  for (const entry of parseGitWorktreePorcelain(listed.stdout)) registered.set(comparablePath(entry.path), entry)

  const goneFromDisk: string[] = []
  const survivors: SlotRecord[] = []
  const toReturn: SlotRecord[] = []
  const toEvict: SlotRecord[] = []
  for (const slot of record.slots) {
    // Recovery can run again after this process lost and regained the lock;
    // a slot it is itself working on right now is not a dead run's.
    if (pool.busy.has(slot.id)) {
      survivors.push(slot)
      continue
    }
    const entry = registered.get(comparablePath(slot.path))
    const onDisk = await pathExists(slot.path)
    if (!entry || !onDisk) {
      // Gone from git or from disk. A half-made slot of our own is cleared
      // away; anything else was removed by someone, and is forgotten.
      if (slot.op?.kind === 'create' && onDisk && !entry && pathInside(slot.path, pool.containerPath)) {
        await rm(slot.path, { recursive: true, force: true }).catch(() => {})
      }
      if (entry && !onDisk) goneFromDisk.push(slot.path)
      ctx.log(`${slot.path}: dropped from the pool (${entry ? 'missing on disk' : 'not a registered worktree'})`)
      continue
    }
    if (slot.op?.kind === 'create') {
      // `worktree add` was cut short. The slot was never leased, so nothing in
      // it is anyone's work, and a half-checked-out tree would otherwise read
      // as dirty and be held for ever. It is removed and made again later.
      const removed = await withWorktreeRegistryLock(record.repoRoot, async () => {
        const result = await removeLinkedWorktree(record.repoRoot, slot.path, ctx.git, { force: true })
        // Git for Windows reports success with junctions still in place.
        if (result.ok && !(await removeWorktreeLeftovers(slot.path))) {
          ctx.log(`${slot.path}: left files written after git removed it`)
        }
        return result
      })
      if (removed.ok) {
        ctx.log(`${slot.path}: removed a slot whose creation was interrupted`)
        continue
      }
    }
    survivors.push(slot)
    // Recovery finishes before this process starts any step of its own
    // (every entry point goes through `ready`), so any op here is a previous
    // run's.
    const op = slot.op
    if (op) {
      switch (op.kind) {
        case 'reset':
          // Left on the slot: the next lease's reset resumes over its own
          // half-done work and nothing else (resetSlot).
          slot.state = 'idle'
          break
        case 'create':
        case 'lease':
        case 'return':
          slot.state = 'returning'
          slot.op = null
          toReturn.push(slot)
          break
        case 'evict':
          slot.state = 'evicting'
          slot.op = null
          toEvict.push(slot)
          break
        default:
          slot.state = 'held'
          slot.held = {
            reason: 'recovery',
            detail: copy.main.worktreePool.poolRecovery.theAppStoppedDuringAn,
            changedPaths: null,
            branch: entry.branch,
            since: ctx.now(),
          }
          slot.op = null
      }
      continue
    }
    if (slot.state === 'creating' || slot.state === 'leasing' || slot.state === 'returning') {
      slot.state = 'returning'
      toReturn.push(slot)
    } else if (slot.state === 'evicting') {
      toEvict.push(slot)
    }
  }
  for (const path of goneFromDisk) await forgetRegistration(ctx, pool, path)

  // Slot-named worktrees (`<project>-NN`, or `pool-NN` from before slots were
  // named after their project) in our container with no record: the record was
  // lost (a crash, or an older data folder set aside). A leased-looking one is
  // adopted as leased, to the agent its lock names if any: the next sweep
  // returns it unless that agent, or a chat on record, still works in it. One nobody has locked, on a
  // detached HEAD or on a branch whose work is on a remote or the default
  // branch, is returned to the pool: the return holds it instead if anything
  // in it is someone's work (`slotWork`), keeps a commit only its HEAD has on
  // a branch, and leaves the reset to the next lease, which checks it all
  // again. Anything else is held. None is ever reset on this evidence alone.
  const known = new Set(survivors.map((slot) => comparablePath(slot.path)))
  const released = new Set(record.releasedPaths.map(comparablePath))
  for (const [key, entry] of registered) {
    if (known.has(key) || released.has(key)) continue
    if (comparablePath(dirname(entry.path)) !== comparablePath(pool.containerPath)) continue
    const name = basename(entry.path)
    if (poolSlotNumber(name, poolSlotStemForContainer(pool.containerPath)) === null) continue
    // A worktree merely NAMED like a slot (an agent or a person called it
    // `pool-01` or `<project>-01`) is not the pool's to adopt: only one the pool marked is.
    if (!(await hasSlotMarker(ctx.git, entry.path))) continue
    // Another Studio profile's lease: the container is shared, the records
    // are not. Adopting it would have this profile return (detach, unlock)
    // a worktree a chat of that profile is working in.
    if (entry.agentLock === 'other-profile') continue
    const leased = entry.branch !== null && entry.locked && !(entry.lockedReason ?? '').startsWith('held: ')
    // Locked only by the pool's own hold, or not at all: an agent's lock or a
    // person's says someone took it to work in, whatever HEAD it is on.
    const free =
      !leased &&
      (await freeWithoutRecord(ctx, pool, entry.path, {
        lock: entry.locked ? (entry.lockedReason ?? '') : null,
        branch: entry.branch,
        oid: entry.head,
      }))
    // Whom its lock names: an agent that leased it through MCP is named by its
    // id, which keeps the slot while that agent is on record
    // (`agentStillHeld`); a chat's own worktree is named by its branch.
    const lockName = leased ? agentWorktreeLockName(entry.lockedReason) : null
    const agentId = lockName !== null && lockName !== entry.branch ? lockName : null
    const adopted: SlotRecord = {
      id: name,
      path: entry.path,
      state: leased ? 'leased' : free ? 'returning' : 'held',
      baseRef: null,
      baseSha: null,
      error: null,
      lease: leased
        ? {
            leaseId: randomUUID(),
            branch: entry.branch!,
            owner: lockName ?? entry.branch!,
            agentId,
            workspaceId: null,
            leasedAt: ctx.now(),
            // Leased before this run, not a new chat's that may not be
            // recorded yet (`UNCLAIMED_LEASE_MS`): with nobody on record in
            // it, the next sweep returns it as any unused lease, and a full
            // pool gives it back once it is clean and pushed (`judgeIdle`).
            claimed: true,
          }
        : null,
      held:
        leased || free
          ? null
          : {
              reason: 'recovery',
              detail: copy.main.worktreePool.poolRecovery.foundInThePoolContainer,
              changedPaths: null,
              branch: entry.branch,
              since: ctx.now(),
            },
      lastUsedAt: null,
      createdAt: ctx.now(),
      op: null,
      uses: 0,
      lastBranch: null,
      size: null,
      kept: null,
      parked: null,
    }
    survivors.push(adopted)
    if (free) toReturn.push(adopted)
    ctx.log(`${entry.path}: adopted into the pool (${leased ? 'leased' : free ? 'returning' : 'held'})`)
  }
  await ctx.withPool(pool, async () => {
    record.slots = survivors
    await ctx.persist(pool)
  })
  // Finished in the background: a lease waiting on recovery needs the
  // records settled, not these slots.
  void ctx
    .track(
      (async () => {
        // Quitting stops between slots: the rest stay as recorded, and the
        // next start's recovery resumes them.
        for (const slot of toReturn) if (!ctx.stopped) await returnSlot(ctx, pool, slot, true)
        for (const slot of toEvict) if (!ctx.stopped) await evictSlot(ctx, pool, slot, 'resumed')
      })(),
    )
    .catch((error: unknown) => ctx.log(`${record.repoRoot}: resuming after recovery failed: ${messageOf(error)}`))
}
