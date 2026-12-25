import { comparablePath } from '../../shared/host-paths'
import { changesAlreadyIn } from '../agent-worktree-cleanup'
import { hiddenEditPaths, insideAny, pathSpellings, worktreeLastUsedAt } from '../agent-worktree-keep-checks'
import { UNCLAIMED_LEASE_MS, type SlotKeeper, type SlotRecord } from './pool-store'
import { operationInProgress, patchesAlreadyIn, readSlotGitDir, readSlotStatus, resolvePoolBaseRef } from './slot-git'
import type { PoolContext, PoolRuntime } from './pool-context'
import { isOurLock, lockReasonOf, slotWork } from './pool-slot-steps'
import { evictSlot, keptForIgnoredFiles } from './pool-eviction'
import { recheckHeld, returnSlot } from './pool-return'
import { copy } from '../../shared/copy'

/**
 * Giving back a leased slot whose chat still exists (worktree-pool-service.ts).
 *
 * A chat is only deleted when it settles, and its slot used to stay leased
 * until then: a pool of twelve could be twelve finished chats sitting in the
 * sidebar, every one clean and merged, and the thirteenth lease was refused.
 * A slot is now given back while its chat lives when nothing in it is only
 * there and nobody is using it: the tree is clean (by the same rules a return
 * and an eviction apply), its commits are on a remote, no turn, background
 * agent or terminal runs in it, its chat is not on screen, and it has gone
 * untouched for a while. The cleanup's sweep waits the person's idle period
 * (`idleReturnMinutes`); a lease that finds the pool full waits only
 * {@link ON_DEMAND_IDLE_MS}, and says why each slot it could not take is held.
 *
 * Given back is not given away. The slot is detached and left on disk as it
 * was, with its branch, and kept for its chat (`parked`): no lease reuses it
 * as it stands, because the chat's records, and the sessions its CLI keys by
 * folder (Claude Code's transcripts under `~/.claude/projects/<folder>`, a
 * Codex thread's cwd), name that path. Opening or sending to the chat checks
 * its branch out there again (`reclaim`, through git.ts `restoreGitWorktree`,
 * which the chat view and main's conversation runtime both ask before an
 * agent runs). A lease that needs the room removes a parked slot, by every
 * rule an eviction keeps, and keeps its path free for the chat
 * (`reservedPaths`), whose return makes a slot there again: the chat comes
 * back to the same folder, without the installed dependencies.
 *
 * Only a slot its chat can be brought back to is given back: one whose
 * folder IS the chat's (a worktree chat), leased on the branch that chat
 * records, or one cut for a sub-agent alone (`AgentExecution.branch`). Any
 * other agent working in it from a chat in another folder has no way back, and
 * keeps it. The agent in a worktree chat often moves to a branch of
 * its own (a scheduled run names its pull request's branch, `git switch -c`):
 * the slot is given back on that branch, the chat's record is moved to it
 * (`onGivenBack`), and the chat comes back where its agent left off, not on
 * the branch the lease began with. A slot an agent leased for itself
 * (`worktree.lease`) goes while the agent's chat is idle and not on screen,
 * and is removed outright rather than parked: the agent finds its folder
 * gone, not a detached tree it might write to, and leases again.
 */

/**
 * The least time a slot must have gone untouched before a lease that finds the
 * pool full takes it: a chat finished ten minutes ago is someone's next step,
 * whatever the idle period says.
 */
export const ON_DEMAND_IDLE_MS = 10 * 60_000

/**
 * A chat on record, as the pool weighs a slot it works in
 * (server/core/studio-worktree-pool.ts builds them from the registry).
 */
export type PoolChat = {
  workspaceId: string
  /** The chat's own folder; a worktree chat's is its worktree. */
  folderPath: string | null
  /** The branch its worktree is on, for a chat in a worktree of its own; null for any other. */
  branch: string | null
  /** Every other folder its records name: its agents' working directories, its worktree entries. */
  otherPaths: string[]
  /** Those of them that were cut for one sub-agent, which can be brought back to it on the branch. */
  agentWorktrees?: ReadonlyArray<{ path: string; branch: string }>
  /** A window shows it now. 'unknown' while a server waits to hear what a desktop shows, which keeps its slot too. */
  open: boolean | 'unknown'
  /** When anything last happened in it: a message, a finished turn, terminal output, a visit. */
  lastActiveAt: number | null
  /** What the sidebar calls it, so a refusal can say whose a slot is. */
  name?: string | null
  /** The ids of its agents; left out, unknown. */
  agentIds?: readonly string[]
}

/** What the slots of one pass are weighed against: read once, spelled every way a path can be. */
export type IdleFacts = {
  /** Null when the chats on record could not be read: then no slot a chat may hold is given back. */
  chats: Array<{ chat: PoolChat; folder: string[] | null; others: string[][] }> | null
  /** Where a chat's session works now: a running turn, or a live child (its background agents and monitors with it). */
  sessions: string[][]
  /** Every other live path: terminals and the checkouts they observe. */
  live: string[][]
  /** The agents whose own terminal is open now, wherever it is. */
  terminalAgents: ReadonlyArray<{ workspaceId: string; agentId: string }>
}

export async function readIdleFacts(ctx: PoolContext): Promise<IdleFacts> {
  const spelled = (paths: readonly string[]): Promise<string[][]> =>
    Promise.all(paths.filter(Boolean).map((path) => pathSpellings(path)))
  let chats: readonly PoolChat[] | null = null
  try {
    chats = ctx.deps.chats?.() ?? null
  } catch {
    chats = null
  }
  return {
    chats: chats
      ? await Promise.all(
          chats.map(async (chat) => ({
            chat,
            folder: chat.folderPath ? await pathSpellings(chat.folderPath) : null,
            others: await spelled(chat.otherPaths),
          })),
        )
      : null,
    sessions: await spelled((await ctx.deps.liveSessionPaths?.()) ?? []),
    live: await spelled((await ctx.deps.livePaths?.()) ?? []),
    terminalAgents: ctx.deps.liveTerminalAgents?.() ?? [],
  }
}

/** Why chats that a window shows, or may show, keep a slot; null when none does. */
export function shownReason(chats: ReadonlyArray<{ chat: Pick<PoolChat, 'open'> }>): string | null {
  if (chats.some(({ chat }) => chat.open === true)) return copy.main.worktreePool.poolIdle.itsChatIsOpenOn
  if (chats.some(({ chat }) => chat.open)) return copy.main.worktreePool.poolIdle.itsChatMayBeOpen
  return null
}

export type IdleVerdict =
  /**
   * `keeper` is who the slot is kept for once given back; null when nobody
   * on record can come back to it (its chat or its agent's chat is gone),
   * and it is returned to the pool as any unused slot is.
   */
  | { ok: true; keeper: SlotKeeper | null }
  | {
      ok: false
      reason: string
      /**
       * Set when the idle period keeps it: how long until that is up. What
       * else may hold it then is not asked yet.
       */
      readyInMs?: number
      /** Set when only its ignored files keep it, as the person's setting asks. */
      forIgnoredFiles?: true
    }

/** `12 minutes`, `3 hours`, `2 days`. */
function span(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? '' : 's'}`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} hours`
  return `${Math.round(hours / 24)} days`
}

/**
 * Whether HEAD holds nothing that exists only here: some remote-tracking ref
 * has it, or the default branch the pool forks from does: by ancestry; by
 * content, for a squash-merged pull request whose remote branch was deleted
 * (merging it in would change nothing); or patch by patch, for commits
 * cherry-picked or rebased onto it whose lines it has edited again since.
 */
export async function workIsElsewhere(
  ctx: PoolContext,
  pool: PoolRuntime,
  slotPath: string,
  oid: string,
): Promise<boolean> {
  const remote = await ctx.git(slotPath, [
    'for-each-ref',
    '--count=1',
    '--format=%(refname)',
    `--contains=${oid}`,
    'refs/remotes',
  ])
  if (remote.ok && remote.stdout.trim()) return true
  const base = (await resolvePoolBaseRef(ctx.git, pool.record.repoRoot)) ?? pool.record.defaultRef
  if (!base) return false
  const ancestor = await ctx.git(slotPath, ['merge-base', '--is-ancestor', oid, base])
  if (ancestor.ok) return true
  if (await changesAlreadyIn(slotPath, base, oid, ctx.git)) return true
  return patchesAlreadyIn(ctx.git, slotPath, base, oid)
}

/**
 * Whether a slot the pool has no record of its own for may go back to it
 * (recovery, and a recheck of what recovery held): nothing but the pool's own
 * hold locks it, and it is on a detached HEAD, or on a branch whose work is on
 * a remote or the default branch. `lock` is the reason of its lock, null when
 * it has none.
 */
export async function freeWithoutRecord(
  ctx: PoolContext,
  pool: PoolRuntime,
  slotPath: string,
  state: { lock: string | null; branch: string | null; oid: string | null },
): Promise<boolean> {
  if (state.lock !== null && !state.lock.startsWith('held: ')) return false
  if (state.branch === null) return true
  return state.oid !== null && (await workIsElsewhere(ctx, pool, slotPath, state.oid))
}

/**
 * Whether a leased slot can be given back now, and to whom it is then kept;
 * otherwise the first reason it stays, worded to follow the slot's name in a
 * list ("app-03 (agent/fix-login): 2 uncommitted changes"). The cheap
 * questions are asked first: git runs only for a slot nothing else keeps.
 * Reads only; the caller gives it back ({@link giveBack}). `removing`: the
 * caller removes the slot once it is given back, so ignored files that the
 * person chose to keep hold it here, leased, rather than after its return.
 */
export async function judgeIdle(
  ctx: PoolContext,
  pool: PoolRuntime,
  slot: SlotRecord,
  facts: IdleFacts,
  idleMs: number,
  removing: boolean,
): Promise<IdleVerdict> {
  const lease = slot.lease
  if (slot.state !== 'leased' || !lease || pool.busy.has(slot.id)) return { ok: false, reason: 'busy' }
  const no = (reason: string): IdleVerdict => ({ ok: false, reason })
  const slotSpellings = await pathSpellings(slot.path)
  const inSlot = (spellings: readonly string[]): boolean => insideAny(spellings, slotSpellings)
  if (facts.sessions.some(inSlot)) return no(copy.main.worktreePool.poolIdle.aTurnOrABackground)
  if (facts.live.some(inSlot)) return no(copy.main.worktreePool.poolIdle.aTerminalIsOpenIn)
  if (!facts.chats) return no(copy.main.worktreePool.poolIdle.theChatsOnRecordCould)

  // The chats whose records name a folder in it, and, for a slot an agent
  // leased itself, that agent's chat, which works from its own folder.
  const chats = facts.chats.filter(({ folder, others }) => (folder !== null && inSlot(folder)) || others.some(inSlot))
  const agentChat =
    lease.agentId !== null && lease.workspaceId !== null
      ? facts.chats.find(({ chat }) => chat.workspaceId === lease.workspaceId)
      : undefined
  // An agent named without its chat: a lease recovery adopted, whose lock
  // names the agent and nothing else (pool-recovery.ts). Kept while some chat
  // on record has that agent; with none, nobody can come back to it, and it
  // is weighed as a lease of no one's. Unknown when a chat's agents are.
  let agentId = lease.agentId
  if (agentId !== null && lease.workspaceId === null) {
    const agents = facts.chats.map(({ chat }) => chat.agentIds)
    const gone = agents.every((ids) => ids !== undefined && !ids.includes(agentId!))
    if (!gone) return no(copy.main.worktreePool.poolIdle.leasedByAnAgentWhose)
    agentId = null
  }
  let forSubagent = false
  for (const { chat, folder } of chats) {
    // A sub-agent's own worktree is brought back to it as a chat's is
    // (chat-folder-guard.ts), as long as it is on the branch on its record.
    if (
      chat.agentWorktrees?.some(
        (own) => comparablePath(own.path) === comparablePath(slot.path) && own.branch === lease.branch,
      )
    ) {
      forSubagent = true
      continue
    }
    // Brought back only as a worktree chat is: its folder, on its branch.
    const ownFolder = folder !== null && inSlot(folder) && insideAny(slotSpellings, folder)
    if (!ownFolder) return no(copy.main.worktreePool.poolIdle.anAgentOfAChat)
    if (chat.branch === null) return no(copy.main.worktreePool.poolIdle.aChatIsOpenedOn)
    if (chat.branch !== lease.branch)
      return no(copy.main.worktreePool.poolIdle.itsChatRecordsNot(chat.branch, lease.branch))
  }
  const shown = shownReason([...chats, ...(agentChat ? [agentChat] : [])])
  if (shown) return no(shown)
  if (agentChat?.folder && facts.sessions.some((session) => insideAny(session, agentChat.folder!))) {
    return no(copy.main.worktreePool.poolIdle.itsAgentsChatHasA)
  }
  // Asked to clean up now (`worktree.cleanup`), no idle period stands between
  // a terminal agent and the slot that it leased a moment ago, so its open
  // terminal does. With a period to wait, that is what tells an agent at work
  // from a terminal left open: its output counts as the chat's activity.
  if (
    idleMs === 0 &&
    facts.terminalAgents.some((agent) => agent.agentId === lease.agentId && agent.workspaceId === lease.workspaceId)
  ) {
    return no(copy.main.worktreePool.poolIdle.itsAgentsTerminalIsOpen)
  }
  const now = ctx.now()
  if (!lease.claimed && now - lease.leasedAt < UNCLAIMED_LEASE_MS)
    return no(copy.main.worktreePool.poolIdle.leasedMomentsAgo)
  // Nobody on record can come back to it: no chat works in it, and the chat
  // of the agent that leased it is gone (settled and off screen, or deleted).
  const nobody = chats.length === 0 && agentChat === undefined
  // The idle period is for someone's next step. With nobody, there is none:
  // the sweep returns such a slot without waiting (pool-return.ts), and a
  // lease that needs the room does not wait either.
  if (!nobody) {
    const touched = Math.max(
      lease.leasedAt,
      slot.lastUsedAt ?? 0,
      agentChat?.chat.lastActiveAt ?? 0,
      ...chats.map(({ chat }) => chat.lastActiveAt ?? 0),
    )
    if (now - touched < idleMs) {
      return {
        ok: false,
        reason: copy.main.worktreePool.poolIdle.usedAgo(span(now - touched)),
        readyInMs: idleMs - (now - touched),
      }
    }
    const gitUsedAt = await worktreeLastUsedAt(slot.path, ctx.git)
    if (gitUsedAt !== null && now - gitUsedAt < idleMs) {
      return {
        ok: false,
        reason: copy.main.worktreePool.poolIdle.gitUsedItAgo(span(now - gitUsedAt)),
        readyInMs: idleMs - (now - gitUsedAt),
      }
    }
  }

  // Everything a return and an eviction check, asked before either runs.
  const lock = await lockReasonOf(ctx, pool, slot.path)
  if (lock === undefined) return no(copy.main.worktreePool.poolIdle.itsLockCouldNotBe)
  if (lock !== null && !isOurLock(lock)) return no(copy.main.worktreePool.poolIdle.lockedBySomeoneElse(lock))
  const gitDir = await readSlotGitDir(ctx.git, slot.path)
  if (!gitDir) return no(copy.main.worktreePool.poolIdle.itIsNoLongerA)
  const operation = await operationInProgress(gitDir)
  if (operation) return no(copy.main.worktreePool.poolIdle.aIsInProgress(operation))
  const status = await readSlotStatus(ctx.git, slot.path)
  if (!status.ok) return no(copy.main.worktreePool.poolIdle.gitStatusFailed(status.message))
  const { changes } = await slotWork(ctx, pool, slot.path, status.status, { keeping: !nobody })
  if (changes > 0) return no(copy.main.worktreePool.poolIdle.uncommittedChanges(changes))
  // A slot's ignored files are the pool's, which a lease hands on as they are
  // and an eviction lets go (pool-eviction.ts `evictSlot`), so they keep it
  // only when the person chose that (`keepIgnoredFiles`) and it would be
  // removed: an agent's own lease always is (`giveBack`). A chat's slot that is
  // only parked keeps its files, and the chat comes back to them.
  const keptFor = removing || agentId !== null ? await keptForIgnoredFiles(ctx, pool, slot) : null
  if (keptFor !== null) return { ok: false, reason: keptFor, forIgnoredFiles: true }
  // On another branch than the lease's, it is given back on that one: the
  // branch its agent moved to is where the work is, and where the chat comes
  // back to (`giveBack`). A detached HEAD has no branch to come back to.
  const branch = status.status.branch
  if (branch === null) {
    // With nobody to come back to it, a detached HEAD keeps it from no one:
    // it is returned as the sweep returns a slot nobody uses (`returnSlot`),
    // which first puts any commit only that HEAD has on a branch of its own,
    // and is kept for nobody.
    if (nobody) return { ok: true, keeper: null }
    return no(copy.main.worktreePool.poolIdle.itIsOnADetachedHead(lease.branch))
  }
  if (forSubagent && branch !== lease.branch)
    return no(copy.main.worktreePool.poolIdle.itsChatRecordsNot(lease.branch, branch))
  const oid = status.status.oid
  if (!oid || !(await workIsElsewhere(ctx, pool, slot.path, oid)))
    return no(copy.main.worktreePool.poolIdle.itHasCommitsNotPushed)
  const hidden = await hiddenEditPaths(slot.path, ctx.git)
  if (!hidden.ok) return no(hidden.message)
  if (hidden.paths.length > 0)
    return no(copy.main.worktreePool.poolIdle.editsHiddenFromGitStatus(hidden.paths.slice(0, 3).join(', ')))
  return {
    ok: true,
    keeper: { branch, agentId, workspaceId: lease.workspaceId, since: now },
  }
}

/**
 * Give a slot {@link judgeIdle} cleared back, kept for its keeper. A chat's
 * slot stays on disk, parked; one an agent leased for itself, or any slot when
 * `evict` asks, is removed too, its path kept free for whoever it was kept
 * for. Kept on another branch than the lease's, the chat is told which
 * (`onGivenBack`), so it comes back on it. 'returned' once it is no longer
 * leased; otherwise why not, as the return said (the return checks
 * everything again, and something may have moved since the judgement).
 */
export async function giveBack(
  ctx: PoolContext,
  pool: PoolRuntime,
  slot: SlotRecord,
  keeper: SlotKeeper | null,
  options: { evict?: boolean; why: string },
): Promise<'returned' | 'held' | 'postponed' | 'skipped'> {
  if (keeper === null) {
    // Kept for nobody: returned as any unused slot is, and removed when the
    // room is wanted.
    const outcome = await returnSlot(ctx, pool, slot)
    if (outcome !== 'returned') return outcome
    ctx.log(`${slot.path}: given back; nobody on record can come back to it (${options.why})`)
    if (options.evict && pool.record.slots.includes(slot)) await evictSlot(ctx, pool, slot, options.why)
    return 'returned'
  }
  const leaseBranch = slot.lease?.branch ?? keeper.branch
  const outcome = await returnSlot(ctx, pool, slot, false, keeper)
  if (outcome !== 'returned') return outcome
  // not-copy: This goes only into the worktree pool's log line, which no window shows.
  const moved = leaseBranch !== keeper.branch ? `; it comes back on ${keeper.branch}, not ${leaseBranch}` : ''
  ctx.log(
    `${slot.path}: given back while its ${keeper.agentId ? 'agent' : 'chat'} still exists (${options.why})${moved}`,
  )
  try {
    ctx.deps.onGivenBack?.({ repoRoot: pool.record.repoRoot, path: slot.path, branch: keeper.branch, leaseBranch })
  } catch (error) {
    ctx.log(`${slot.path}: telling the chat its worktree was given back failed: ${String(error)}`)
  }
  if ((options.evict || keeper.agentId !== null) && pool.record.slots.includes(slot)) {
    await evictSlot(ctx, pool, slot, options.why)
  }
  return 'returned'
}

/**
 * `app-03 (agent/fix-login)`: a slot as a list of reasons names it, with
 * whose it is when the records say: `app-03 (agent/fix-login, chat “Fix the
 * login”)`, `app-04 (agent/docs, agent agent-7 in “Docs”)`, or
 * `app-05 (agent/old, no chat on record)`.
 */
function label(slot: SlotRecord, facts: IdleFacts | null = null): string {
  const branch = slot.lease?.branch ?? slot.parked?.branch ?? slot.held?.branch ?? null
  const holder = holderOf(slot, facts)
  const parts = [branch, holder].filter((part): part is string => Boolean(part))
  return parts.length > 0 ? `${slot.id} (${parts.join(', ')})` : slot.id
}

/** Whose a leased slot is, as the chats on record name it; null when they cannot say. */
function holderOf(slot: SlotRecord, facts: IdleFacts | null): string | null {
  const lease = slot.lease
  const chats = facts?.chats
  if (slot.state !== 'leased' || !lease || !chats) return null
  const named = (name: string | null | undefined): string =>
    name?.trim() ? `“${name.trim()}”` : copy.main.worktreePool.poolIdle.itsChat
  if (lease.agentId !== null) {
    const chat = chats.find(({ chat }) => chat.workspaceId === lease.workspaceId)?.chat
    return copy.main.worktreePool.poolIdle.agentInChat(lease.agentId, chat ? named(chat.name) : null)
  }
  const chat = chats.find(
    ({ chat }) => chat.folderPath !== null && comparablePath(chat.folderPath) === comparablePath(slot.path),
  )?.chat
  if (!chat) return copy.main.worktreePool.poolIdle.noChatOnRecord
  return chat.name?.trim() ? copy.main.worktreePool.poolIdle.chatNamed(named(chat.name)) : null
}

/** Why a slot no lease could take is where it is, for the refusal that lists them. */
function standing(slot: SlotRecord): string {
  if (slot.state === 'held') {
    const held = slot.held
    if (held?.reason === 'dirty') {
      return copy.main.worktreePool.poolIdle.heldWithChanges(held.changedPaths)
    }
    return copy.main.worktreePool.poolIdle.heldForYouToLookAt(held?.detail ?? held?.reason)
  }
  // Idle, and no lease took it: its ignored files keep it, or something is in it.
  if (slot.state === 'idle') return slot.kept ?? copy.main.worktreePool.poolIdle.aTerminalIsOpenIn
  return copy.main.worktreePool.poolIdle.busyState(slot.state)
}

/**
 * Free one place in a full pool, for a lease (or a chat coming back) that
 * needs it: a held slot nothing holds any more is returned (`idle`: it is
 * there to lease, not a place to make one); else a parked slot is removed, its path kept for its chat; failing
 * that, a leased slot nothing uses is given back and removed the same way.
 * Never one that holds anything only it has (every eviction rule applies),
 * nor one in use. Otherwise every slot with the reason it is held, so the
 * refusal says what the person could free, and, when a slot is held only by
 * the idle period, which one may come free first and when (`soonest`).
 * `forIgnoredFiles`: the person's choice to keep ignored files holds at least
 * one of them.
 */
export async function makeRoom(
  ctx: PoolContext,
  pool: PoolRuntime,
  /** A place at a path of the caller's own is wanted (a chat coming back), so an idle slot is no use: it is removed. */
  options: { place?: boolean } = {},
): Promise<
  | { ok: true; idle?: true }
  | {
      ok: false
      reasons: string[]
      soonest: { slot: string; inMs: number } | null
      forIgnoredFiles: boolean
    }
> {
  const reasons = new Map<string, string>()
  // not-copy: This reason goes only into the pool's log line about the eviction, which no window shows.
  const why = 'to make room for a new lease'
  // A held slot is looked at again as it is now: what held it may be gone
  // (`recheckHeld`). One that comes back idle is leased as it stands, which
  // keeps its installed dependencies; the caller looks for it (`idle`).
  const held = pool.record.slots
    .filter((slot) => slot.state === 'held' && !pool.busy.has(slot.id))
    .sort((a, b) => (a.held?.since ?? a.createdAt) - (b.held?.since ?? b.createdAt))
  for (const slot of held) {
    if (ctx.stopped) break
    if ((await recheckHeld(ctx, pool, slot)) !== 'returned' || slot.state !== 'idle' || slot.parked) continue
    if (!options.place) return { ok: true, idle: true }
    if ((await evictSlot(ctx, pool, slot, why)) === true) return { ok: true }
  }
  const parked = pool.record.slots
    .filter((slot) => slot.state === 'idle' && slot.parked && !pool.busy.has(slot.id))
    .sort((a, b) => (a.lastUsedAt ?? a.createdAt) - (b.lastUsedAt ?? b.createdAt))
  for (const slot of parked) {
    if (ctx.stopped) break
    const name = label(slot)
    const evicted = await evictSlot(ctx, pool, slot, why)
    if (evicted === true) return { ok: true }
    reasons.set(slot.id, `${name}: ${evicted}`)
  }
  const { idleReturnMinutes, keepIgnoredFiles } = await ctx.getSettings()
  const idleMs = Math.min(idleReturnMinutes * 60_000, ON_DEMAND_IDLE_MS)
  const leased = pool.record.slots
    .filter((slot) => slot.state === 'leased' && slot.lease)
    .sort((a, b) => (a.lastUsedAt ?? a.createdAt) - (b.lastUsedAt ?? b.createdAt))
  let facts: IdleFacts | null = null
  let soonest: { slot: string; inMs: number } | null = null
  let forIgnoredFiles = false
  for (const slot of leased) {
    if (ctx.stopped) break
    facts ??= await readIdleFacts(ctx)
    const name = label(slot, facts)
    const verdict = await judgeIdle(ctx, pool, slot, facts, idleMs, true)
    if (!verdict.ok) {
      reasons.set(slot.id, `${name}: ${verdict.reason}`)
      if (verdict.forIgnoredFiles) forIgnoredFiles = true
      if (verdict.readyInMs !== undefined && (!soonest || verdict.readyInMs < soonest.inMs)) {
        soonest = { slot: slot.id, inMs: verdict.readyInMs }
      }
      continue
    }
    const outcome = await giveBack(ctx, pool, slot, verdict.keeper, { evict: true, why })
    if (outcome === 'returned' && !pool.record.slots.includes(slot)) return { ok: true }
    reasons.set(slot.id, `${name}: ${copy.main.worktreePool.poolIdle.afterGivingBack(outcome, slot.kept)}`)
  }
  for (const slot of pool.record.slots) {
    if (!reasons.has(slot.id)) reasons.set(slot.id, `${label(slot, facts)}: ${standing(slot)}`)
  }
  if (keepIgnoredFiles && pool.record.slots.some((slot) => slot.state === 'idle' && slot.kept !== null)) {
    forIgnoredFiles = true
  }
  return { ok: false, reasons: [...reasons.values()], soonest, forIgnoredFiles }
}
