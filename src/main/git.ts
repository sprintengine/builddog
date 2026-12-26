import { lstat, mkdir, readFile, realpath, writeFile } from 'fs/promises'
import { dirname, isAbsolute, join } from 'path'
import { agentWorktreeLockOwner, lockAgentWorktree, relockWorktree, unlockWorktree } from './agent-worktree-lock'
import { excludeFromWorktree } from './integrations/worktree-exclude'
import { cloneTree } from './clone-tree'
import { isPathInsideOrEqual } from './path-containment'
import {
  gitRefusal,
  getRelativeGitPath,
  isInsideRepo,
  normalizeComparablePath,
  pathExists,
  runGit,
  runGitCommand,
  toFilesystemPath,
  toRepoAbsolutePath,
} from './git-utils'
import { GIT_NETWORK_TIMEOUT_MS } from './git-run'
import { listGitWorktrees } from './git-worktree-list'
import { worktreeBranchLedger } from './worktree-branch-ledger'
import { activeWorktreePool } from './worktree-pool/active-pool'
import { activeDependencyInstaller } from './worktree-pool/dependency-install'
import {
  branchBlockedBy,
  branchBlockedMessage,
  branchShadowing,
  defaultSlotGitRunner,
  parallelCheckoutConfig,
  resolveAgentForkBase,
} from './worktree-pool/slot-git'
import type { WorktreePoolLeaseResult } from './worktree-pool/worktree-pool-service'
import { removeWorktreeLeftovers } from './worktree-leftovers'
import { removeLinkedWorktree } from './worktree-removal'
import { blockedMessage, worktreeLeases } from './worktree-leases'
import { withWorktreeRegistryLock } from './worktree-registry-lock'
import { repoRootFromWorktreePath, WORKTREE_CONTAINER_DIR, worktreeContainerPath } from '../shared/worktree-paths'
import { dependencyInstallSettingFor } from '../shared/ipc/worktree-pool'
import {
  resolveRepoRoot,
  resolveWorktreeDestination,
  toWorktreeResult,
  validateBaseRef,
  validateBranchName,
} from './git-worktree-validation'
import { copy } from '../shared/copy'
import { errorMessage } from '../shared/errors'
import type {
  GitCommandResult as ProtocolGitCommandResult,
  GitConflictFileContent,
  GitFileBaseResult,
  GitFileStage,
  GitFileStageResult,
  GitWorktreeCreated,
  GitWorktreeCreateInput as ProtocolGitWorktreeCreateInput,
  GitWorktreeEntry,
  GitWorktreeOperationResult,
  GitWorktreeRemoveInput,
  GitWorktreeRestoreInput,
  GitWorktreeRestoreResult,
} from '../../packages/studio-protocol/src/public'

export { listGitWorktrees } from './git-worktree-list'
export { getGitRepoRoot } from './git-worktree-validation'
export { getGitStatus } from './git-status'
export { getGitBranches, getGitCommitGraph } from './git-read-models'
export { applyGitStash, dropGitStash, listGitStashes, pushGitStash } from './git-stash'
export { revertGitPaths, stageGitPaths, unstageGitPaths } from './git-file-actions'
export {
  abortGitOperation,
  checkoutGitCommit,
  checkoutGitCommitAsBranch,
  cherryPickGitCommit,
  commitGitChanges,
  continueGitOperation,
  createGitTagFromCommit,
  deleteGitBranch,
  fetchGitRemotes,
  mergeGitRef,
  pullGitBranchWithStash,
  pushGitBranch,
  rebaseGitBranch,
  renameGitBranch,
  resetGitBranchToCommit,
  revertGitCommit,
  switchGitBranch,
} from './git-branch-actions'

export type {
  GitBranchSnapshot,
  GitFileStatus,
  GitGraphCommit,
  GitGraphOptions,
  GitGraphSnapshot,
  GitRef,
  GitRepoOperation,
  GitResetMode,
  GitStashEntry,
  GitStashListSnapshot,
  GitStatusEntry,
  GitStatusSnapshot,
  GitWorktreeEntry,
  GitWorktreeListSnapshot,
  GitWorktreeOperationResult,
} from '../../packages/studio-protocol/src/public'

export type GitCommandResult = ProtocolGitCommandResult & {
  /** Set when git was stopped at its deadline rather than failing on its own. */
  timedOut?: true
}

export type GitWorktreeCreateInput = ProtocolGitWorktreeCreateInput & {
  /**
   * With `fromPool`: fork from `baseRef` as named (an extension's hook named
   * it), not the default branch. A pool slot, always on the default branch,
   * is not leased for it.
   */
  baseRefNamed?: boolean
  /**
   * With `fromPool`, how the project's dependency install is waited for
   * (worktree-pool/dependency-install.ts): `wait`, the default, answers once
   * it has ended, so the agent starts after it; `start` answers as soon as it
   * is running, with its running view, for a caller in main that waits on it
   * itself (`DependencyInstaller.settled`) and has a reason not to hold its
   * own caller that long — a gateway call, whose client gives up on a call
   * long before an install ends. A window's own launch always waits.
   */
  dependencyInstall?: 'wait' | 'start'
}

type GitWorktreeCopyIncludedResult = {
  copied: string[]
  skipped: { path: string; reason: string }[]
}

/** The worktree at a path, however either side spells it. */
function worktreeAt(worktrees: readonly GitWorktreeEntry[], path: string): GitWorktreeEntry | undefined {
  const comparable = normalizeComparablePath(path)
  return worktrees.find((worktree) => normalizeComparablePath(worktree.path) === comparable)
}

/**
 * The branch-already-exists refusal from `worktree add -b`, reworded to name
 * where that branch is checked out, which is what the person has to act on,
 * and the refusal a branch named like the prefix (`agent` for `agent/…`)
 * causes, reworded to name that branch. Null for any other failure, which
 * keeps git's own words.
 */
async function explainBranchConflict(
  repoRoot: string,
  branch: string,
  addResult: GitCommandResult,
): Promise<string | null> {
  // A branch named `agent` refuses every `agent/…` branch ("cannot lock ref").
  // Asked only once the add failed, so a worktree that is made pays nothing for it.
  const blocker = await branchBlockedBy(defaultSlotGitRunner, repoRoot, branch)
  if (blocker) return branchBlockedMessage(blocker)
  if (
    !/already exists|already checked out|already used by worktree/i.test(
      `${addResult.stderr}\n${addResult.message ?? ''}`,
    )
  ) {
    return null
  }
  const worktrees = await listGitWorktrees(repoRoot, { resolvedRoot: true })
  const holder = worktrees.ok ? worktrees.data.worktrees.find((worktree) => worktree.branch === branch) : undefined
  if (!holder) return null
  return copy.main.git.branchIsAlreadyCheckedOut(branch, holder.path)
}

/**
 * Whether a folder on the way from `root` to `segments`' last entry is a link.
 * Folders that do not exist yet are not links; the entry itself is not asked
 * about.
 */
async function hasLinkedParent(root: string, segments: readonly string[]): Promise<boolean> {
  let at = root
  for (const segment of segments.slice(0, -1)) {
    at = join(at, segment)
    const info = await lstat(toFilesystemPath(at)).catch(() => null)
    if (!info) return false
    if (info.isSymbolicLink()) return true
  }
  return false
}

/** Whether `child`'s nearest existing folder is really inside `root`'s real folder. */
async function realFolderInside(root: string, child: string): Promise<boolean> {
  const realRoot = await realpath(toFilesystemPath(root)).catch(() => null)
  if (!realRoot) return false
  let folder = dirname(child)
  for (;;) {
    const real = await realpath(toFilesystemPath(folder)).catch(() => null)
    if (real) return isPathInsideOrEqual(realRoot, real)
    const parent = dirname(folder)
    if (parent === folder) return false
    folder = parent
  }
}

/**
 * Copy the repository's `.worktreeinclude` set into a worktree this module has
 * just created. `repoRoot` is already git's resolved root.
 */
export async function seedWorktreeIncludedFiles(
  repoRoot: string,
  worktreePath: string,
): Promise<GitWorktreeOperationResult<GitWorktreeCopyIncludedResult>> {
  const includeFilePath = join(toFilesystemPath(repoRoot), '.worktreeinclude')
  const result: GitWorktreeCopyIncludedResult = {
    copied: [],
    skipped: [],
  }

  let includeFile = ''
  try {
    includeFile = await readFile(includeFilePath, 'utf8')
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code && code !== 'ENOENT') {
      return {
        ok: false,
        message: copy.main.git.unableToReadWorktreeinclude(includeFilePath),
      }
    }

    return {
      ok: true,
      data: result,
      message: copy.main.git.noWorktreeincludeFileFound,
    }
  }

  const entries = includeFile
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))

  for (const entry of entries) {
    if (isAbsolute(entry) || entry.split(/[\\/]/).includes('..')) {
      result.skipped.push({ path: entry, reason: copy.main.git.onlyRepositoryRelativeIncludePaths })
      continue
    }

    if (/[*?[\]{}]/.test(entry)) {
      result.skipped.push({
        path: entry,
        reason: copy.main.git.globPatternsAreNotSupported,
      })
      continue
    }

    const sourcePath = join(repoRoot, ...entry.split(/[\\/]+/))
    const destinationPath = join(worktreePath, ...entry.split(/[\\/]+/))

    if (
      !normalizeComparablePath(sourcePath).startsWith(`${normalizeComparablePath(repoRoot)}/`) ||
      !normalizeComparablePath(destinationPath).startsWith(`${normalizeComparablePath(worktreePath)}/`)
    ) {
      result.skipped.push({ path: entry, reason: copy.main.git.includePathMustStayInside })
      continue
    }

    // Both sides are judged by where they really are: an entry under a linked
    // folder, in the repository or in the new worktree, is not copied, so the
    // copy neither reads from nor writes to anywhere outside the two trees.
    const segments = entry.split(/[\\/]+/)
    const destinationEntry = await lstat(toFilesystemPath(destinationPath)).catch(() => null)
    if (
      (await hasLinkedParent(repoRoot, segments)) ||
      (await hasLinkedParent(worktreePath, segments)) ||
      destinationEntry?.isSymbolicLink() ||
      !(await realFolderInside(repoRoot, sourcePath)) ||
      !(await realFolderInside(worktreePath, destinationPath))
    ) {
      result.skipped.push({ path: entry, reason: copy.main.git.includePathMustNotPass })
      continue
    }

    if (!(await pathExists(sourcePath))) {
      result.skipped.push({ path: entry, reason: copy.main.git.sourcePathDoesNotExist })
      continue
    }

    try {
      const destinationFsPath = toFilesystemPath(destinationPath)
      await mkdir(dirname(destinationFsPath), { recursive: true })
      await cloneTree(toFilesystemPath(sourcePath), destinationFsPath)
      result.copied.push(entry)
    } catch (error) {
      result.skipped.push({ path: entry, reason: errorMessage(error) })
    }
  }

  return {
    ok: true,
    data: result,
    message: null,
  }
}

/**
 * Cut a new worktree on a new branch.
 *
 * Five git processes, in order, and no more: resolve the repository root once,
 * check the branch name and the base ref, `worktree add`, and one `worktree
 * list` to report the entry the way git spells it. An agent worktree adds a
 * sixth, the `worktree lock` that marks it in use (and, when its branch has a
 * `/`, a seventh before the add: the repository's remotes, which its branch
 * must not hide), and the first worktree in a repository one more, the read of
 * its `checkout.workers`. Every one is a process start
 * on the launch path of a worktree agent, and on Windows or a network mount
 * each costs far more than the ~20 ms it costs here.
 *
 * There is no listing BEFORE the add to look for the branch being checked out
 * elsewhere: `worktree add -b` refuses an existing branch by itself, and only
 * that failure pays for a listing, to name the worktree that holds it.
 */
export async function createGitWorktree(
  input: GitWorktreeCreateInput,
): Promise<GitWorktreeOperationResult<GitWorktreeCreated>> {
  if (input.fromPool) return createAgentWorktreeFromPool(input)
  const root = await resolveRepoRoot(input.repoRoot)
  if (!root.ok) return root

  const destination = resolveWorktreeDestination(input.containerPath, input.destinationPath)
  if (!destination.ok) return destination

  const branch = await validateBranchName(root.data, input.branchName)
  if (!branch.ok) return branch
  // A branch Studio named for an agent never hides a remote's (`origin/main`).
  // One a person names in the Worktree manager is theirs to name.
  const shadowing = input.agentLockOwner ? await branchShadowing(defaultSlotGitRunner, root.data, branch.data) : null
  if (shadowing) return { ok: false, message: shadowing }

  const baseRef = await validateBaseRef(root.data, input.baseRef)
  if (!baseRef.ok) return baseRef

  if (await pathExists(destination.data.destinationPath)) {
    return {
      ok: false,
      message: copy.main.git.worktreeDestinationAlreadyExists(destination.data.destinationPath),
    }
  }

  await mkdir(toFilesystemPath(destination.data.containerPath), { recursive: true })
  const checkoutConfig = await parallelCheckoutConfig(defaultSlotGitRunner, root.data)
  const addResult = await withWorktreeRegistryLock(root.data, () =>
    runGitCommand(root.data, [
      ...checkoutConfig,
      'worktree',
      'add',
      '-b',
      branch.data,
      destination.data.destinationPath,
      baseRef.data,
    ]),
  )

  if (!addResult.ok) {
    return {
      ok: false,
      message:
        (await explainBranchConflict(root.data, branch.data, addResult)) ??
        addResult.message ??
        copy.main.git.unableToCreateGitWorktree,
      stdout: addResult.stdout,
      stderr: addResult.stderr,
    }
  }

  // Written down before anything else can fail: the branch exists now.
  if (input.agentLockOwner) await worktreeBranchLedger().record(root.data, branch.data)
  const finished = await finishAddedWorktree(
    root.data,
    destination.data.destinationPath,
    { ...input, checkoutSubmodules: true },
    addResult,
  )
  return finished.ok ? { ...finished, data: { ...finished.data, baseRef: baseRef.data, leaseId: null } } : finished
}

/**
 * What follows a successful `worktree add`, for a new worktree and a restored
 * one alike: the in-use lock, the submodules' checkout, the `.worktreeinclude`
 * seeding, and the entry as git lists it.
 */
async function finishAddedWorktree(
  repoRoot: string,
  worktreePath: string,
  input: { agentLockOwner?: string; copyIncludedFiles?: boolean; checkoutSubmodules?: boolean },
  addResult: GitCommandResult,
): Promise<GitWorktreeOperationResult<GitWorktreeEntry>> {
  if (input.agentLockOwner) {
    // Straight after the add, before the seeding copies anything in: from here
    // on no other Studio profile's cleanup will remove it. A lock that fails is
    // logged, not fatal; the cleanup's age guard still covers a new worktree.
    const locked = await lockAgentWorktree(repoRoot, worktreePath, input.agentLockOwner)
    if (!locked.ok) {
      console.warn(`[git] could not lock agent worktree ${worktreePath}: ${locked.message ?? locked.stderr}`)
    }
  }

  // `worktree add` leaves every submodule an empty folder, so a project built
  // on one would not build in the new worktree. Checked for on disk, so a
  // repository without submodules starts no process for it. It may fetch, so
  // it has the network deadline, and one that fails is logged, not fatal, as
  // when the pool leases a worktree: the agent can run it again.
  if (input.checkoutSubmodules && (await pathExists(join(worktreePath, '.gitmodules')))) {
    const modules = await runGitCommand(worktreePath, ['submodule', 'update', '--init', '--recursive'], undefined, {
      timeoutMs: GIT_NETWORK_TIMEOUT_MS,
    })
    if (!modules.ok) {
      console.warn(`[git] could not check out the submodules of ${worktreePath}: ${modules.message ?? modules.stderr}`)
    }
  }

  if (input.copyIncludedFiles) {
    // Just created by the add, so it is registered and on disk: the seeding
    // skips the checks it runs for a worktree someone else named.
    const copyResult = await seedWorktreeIncludedFiles(repoRoot, worktreePath)
    if (!copyResult.ok) return copyResult
  }

  const nextWorktrees = await listGitWorktrees(repoRoot, { resolvedRoot: true })
  if (!nextWorktrees.ok) return nextWorktrees

  const createdWorktree = worktreeAt(nextWorktrees.data.worktrees, worktreePath)

  if (!createdWorktree) {
    return {
      ok: false,
      message: copy.main.git.gitCreatedTheWorktreeBut(worktreePath),
      stdout: addResult.stdout,
      stderr: addResult.stderr,
    }
  }

  return {
    ok: true,
    data: createdWorktree,
    message: null,
    stdout: addResult.stdout,
    stderr: addResult.stderr,
  }
}

/**
 * An agent worktree on the default branch: a slot of the pool the Studio core
 * keeps (worktree-pool/), else a fresh worktree forked from the same ref.
 *
 * The pool declining is never the caller's problem — another Studio holds it,
 * the repository is on a WSL machine, the pool is off or full — and the fresh
 * worktree is what the caller would have got before there was a pool. A name
 * the branch cannot take is the caller's, and is reported as the fresh path
 * would.
 *
 * Either way the project's dependency install runs before the worktree is
 * handed out, when the project opted in (`withDependencyInstall`). A fresh
 * worktree is the case that needs it most: it has no `node_modules` at all.
 */
async function createAgentWorktreeFromPool(
  input: GitWorktreeCreateInput,
): Promise<GitWorktreeOperationResult<GitWorktreeCreated>> {
  const pool = input.baseRefNamed ? null : activeWorktreePool()
  // The base the pool already fetched for this very request, when it then
  // declined: the fresh worktree forks from it rather than fetching again.
  let poolBaseRef: string | null = null
  if (pool) {
    // A pool that throws (a record it could not write, a git it could not
    // start) is a pool declining like any other: the fresh worktree below is
    // what the chat gets.
    const leased = await pool
      .lease({
        repoRoot: input.repoRoot,
        name: input.branchName,
        branch: input.branchName,
        owner: input.agentLockOwner ?? null,
        hostId: input.hostId ?? null,
        copyIncludedFiles: input.copyIncludedFiles === true,
      })
      .catch((error: unknown): WorktreePoolLeaseResult => ({
        ok: false,
        reason: 'error',
        message: errorMessage(error),
      }))
    if (leased.ok) {
      // The entry is what the lease just made, not a listing read back: the
      // slot's path is git's own spelling, and a listing that failed now would
      // only send the chat to a fresh worktree on a branch the slot already has.
      const agentLock = agentWorktreeLockOwner(leased.lockReason)
      const entry: GitWorktreeEntry = {
        path: leased.path,
        head: leased.baseSha,
        branch: leased.branch,
        branchRef: `refs/heads/${leased.branch}`,
        detached: false,
        bare: false,
        locked: leased.lockReason !== null,
        lockedReason: leased.lockReason,
        ...(agentLock ? { agentLock } : {}),
        prunable: false,
        prunableReason: null,
      }
      return {
        ok: true,
        data: await withDependencyInstall(
          { ...entry, baseRef: leased.baseRef, leaseId: leased.leaseId },
          leased.repoRoot,
          input,
        ),
        message: null,
      }
    } else if (leased.reason === 'branch-exists' || leased.reason === 'invalid-name') {
      return { ok: false, message: leased.message }
    } else {
      if (leased.reason !== 'disabled' && leased.reason !== 'unsupported') {
        console.info(`[git] worktree pool declined (${leased.reason}: ${leased.message}); creating a fresh worktree`)
      }
      poolBaseRef = leased.base?.ref ?? null
    }
  }
  const root = await resolveRepoRoot(input.repoRoot)
  if (!root.ok) return root
  const forkBase = input.baseRefNamed
    ? input.baseRef
    : (poolBaseRef ?? (await resolveAgentForkBase(defaultSlotGitRunner, root.data)))
  const created = await createGitWorktree({ ...input, fromPool: false, baseRef: forkBase ?? input.baseRef })
  return created.ok ? { ...created, data: await withDependencyInstall(created.data, root.data, input) } : created
}

/**
 * The project's dependency install in a just-made agent worktree, when it
 * opted in and the worktree's lockfile changed since it last installed: before
 * the agent starts, which it does whatever came of it. The choice is read from
 * the pool's settings, where Settings ▸ Worktrees keeps it, so a process
 * without a pool (no Studio core in it) installs nothing, as it has no
 * installer either.
 */
async function withDependencyInstall(
  created: GitWorktreeCreated,
  repoRoot: string,
  input: Pick<GitWorktreeCreateInput, 'branchName' | 'dependencyInstall' | 'quietInstall'>,
): Promise<GitWorktreeCreated> {
  const installer = activeDependencyInstaller()
  const pool = activeWorktreePool()
  if (!installer || !pool) return created
  const request = {
    repoRoot,
    path: created.path,
    branch: created.branch ?? input.branchName,
    setting: dependencyInstallSettingFor(await pool.getSettings(), repoRoot),
    ...(input.quietInstall ? { quiet: true } : {}),
  }
  const dependencyInstall =
    input.dependencyInstall === 'start'
      ? ((await installer.start(request))?.view ?? null)
      : await installer.prepare(request)
  return { ...created, dependencyInstall }
}

// One restore per worktree path at a time; see restoreGitWorktree.
const restoresInFlight = new Map<string, Promise<GitWorktreeRestoreResult>>()

/**
 * Bring a chat's worktree back: `git worktree add <path> <branch>`, at the path
 * the chat records, on the branch it was cut onto — no `-b`, the branch is the
 * one thing the cleanup keeps (agent-worktree-cleanup.ts). Locked and seeded
 * from `.worktreeinclude` exactly as when it was first made, so the chat comes
 * back to the checkout it left, its untracked setup files included.
 *
 * Every refusal is worded for the person, because it is shown to them as the
 * reason their chat opened without its folder: the branch is gone, something
 * else now sits at the path, or the branch is checked out somewhere else.
 *
 * A worktree already back at that path on that branch (another window restored
 * it first) is answered as success, so a second caller never reads its own
 * race as a failure. Two windows asking at once share one restore, and an add
 * that loses a race git saw first is answered from the listing after it.
 */
export function restoreGitWorktree(input: GitWorktreeRestoreInput): Promise<GitWorktreeRestoreResult> {
  const key = typeof input?.path === 'string' ? normalizeComparablePath(input.path) : ''
  const pending = restoresInFlight.get(key)
  if (pending) return pending
  const run = restoreGitWorktreeOnce(input).finally(() => restoresInFlight.delete(key))
  restoresInFlight.set(key, run)
  return run
}

async function restoreGitWorktreeOnce(input: GitWorktreeRestoreInput): Promise<GitWorktreeRestoreResult> {
  // Only ever a worktree in the app's own container: the cleanup reclaims
  // nothing else, so nothing else has a reason to come back this way. Named
  // whole, with no `.` or `..` to climb out of it.
  const notOurs = {
    ok: false as const,
    definitive: true as const,
    message: copy.main.git.isNotOneOfThe(input.path),
  }
  const derivedRoot = typeof input.path === 'string' ? containedWorktreeRepoRoot(input.path) : null
  if (!derivedRoot) return notOurs

  const root = await resolveRepoRoot(input.repoRoot)
  if (!root.ok) {
    return {
      ok: false,
      message: copy.main.git.theProjectThisWorktreeWas(input.repoRoot),
    }
  }

  // And in THIS project's container, as creation puts it: the container next
  // to the repository git names, however the chat spelled that repository.
  if (!(await isRepoTopLevel(derivedRoot, root.data))) return notOurs
  const destination = resolveWorktreeDestination(worktreeContainerPath(derivedRoot), input.path)
  if (!destination.ok) return notOurs
  const worktreePath = destination.data.destinationPath

  const branch = await validateBranchName(root.data, input.branchName)
  if (!branch.ok) return branch

  // A worktree pool slot the cleanup handed back is still on disk: the pool
  // checks the chat's branch out in it again, or says why it cannot. One the
  // pool removed to make room left its path reserved for the chat, and the
  // pool makes a slot there again; with no room for one it answers null, and
  // a plain worktree is put at the path below.
  const pool = activeWorktreePool()
  if (pool) {
    await pool.load()
    if (pool.ownsPath(worktreePath) || pool.reservesPath(worktreePath)) {
      const reclaimed = await pool.reclaim({
        path: worktreePath,
        branch: branch.data,
        owner: input.agentLockOwner ?? branch.data,
        copyIncludedFiles: input.copyIncludedFiles === true,
      })
      if (reclaimed && !reclaimed.ok) {
        return reclaimed.definitive
          ? { ok: false, definitive: true, message: reclaimed.message }
          : { ok: false, message: reclaimed.message }
      }
      if (reclaimed?.ok) {
        const back = await listGitWorktrees(root.data, { resolvedRoot: true })
        if (!back.ok) return back
        const entry = worktreeAt(back.data.worktrees, worktreePath)
        if (entry) return { ok: true, data: entry, message: null }
      }
    }
  }

  let listed = await listGitWorktrees(root.data, { resolvedRoot: true })
  if (!listed.ok) return listed
  let atPath = worktreeAt(listed.data.worktrees, worktreePath)
  if (atPath && (await pathExists(worktreePath))) {
    if (atPath.branch === branch.data) return { ok: true, data: atPath, message: null }
    return {
      ok: false,
      message: copy.main.git.anotherWorktreeIsAt(worktreePath, atPath.branch),
    }
  }
  if (atPath) {
    // Git still lists the worktree, but its folder is gone: the sweep removed
    // it without git hearing, or a person deleted the folder. This profile's
    // own entry is cleared, alone (`worktree remove` of a missing folder,
    // not a prune of every missing one); another profile's lock, or one put
    // on by hand, is not the app's to lift.
    const ownEntry = !atPath.locked || atPath.agentLock === 'this-profile'
    const cleared =
      ownEntry &&
      (!atPath.locked || (await unlockWorktree(root.data, atPath.path)).ok) &&
      (await runGitCommand(root.data, ['worktree', 'remove', atPath.path])).ok
    if (cleared) {
      listed = await listGitWorktrees(root.data, { resolvedRoot: true })
      if (!listed.ok) return listed
      atPath = worktreeAt(listed.data.worktrees, worktreePath)
    }
    if (atPath) {
      return {
        ok: false,
        message: copy.main.git.gitStillListsAWorktree(worktreePath),
      }
    }
  }
  if (await pathExists(worktreePath)) {
    return {
      ok: false,
      message: copy.main.git.somethingElseIsAtNow(worktreePath),
    }
  }

  // Listed rather than verified: `rev-parse --verify` fails the same way for a
  // missing branch and a git that did not answer, and only the first is final.
  const heads = await runGitCommand(root.data, ['for-each-ref', '--format=%(refname)', `refs/heads/${branch.data}`])
  if (!heads.ok) {
    return { ok: false, message: heads.message ?? copy.main.git.couldNotLookUpBranch(branch.data) }
  }
  if (!heads.stdout.split(/\r?\n/).some((line) => line.trim() === `refs/heads/${branch.data}`)) {
    return {
      ok: false,
      definitive: true,
      message: copy.main.git.branchNoLongerExistsSo(branch.data),
    }
  }
  const holder = listed.data.worktrees.find((worktree) => worktree.branch === branch.data)
  if (holder) {
    return {
      ok: false,
      message: copy.main.git.branchIsCheckedOutAt(branch.data, holder.path),
    }
  }

  await mkdir(toFilesystemPath(dirname(worktreePath)), { recursive: true })
  const addResult = await runGitCommand(root.data, [
    ...(await parallelCheckoutConfig(defaultSlotGitRunner, root.data)),
    'worktree',
    'add',
    worktreePath,
    branch.data,
  ])
  if (!addResult.ok) {
    // Another process (a second app instance, a person at a shell) may have
    // put it back in the meantime, or the add made it and only a hook failed:
    // what git lists now is the answer. Not seeded again over whatever is
    // there, but locked if nothing locked it.
    const after = await listGitWorktrees(root.data, { resolvedRoot: true })
    const back = after.ok ? worktreeAt(after.data.worktrees, worktreePath) : undefined
    if (back?.branch === branch.data && (await pathExists(worktreePath))) {
      if (back.locked || !input.agentLockOwner) return { ok: true, data: back, message: null }
      return finishAddedWorktree(root.data, worktreePath, { agentLockOwner: input.agentLockOwner }, addResult)
    }
    return {
      ok: false,
      message: addResult.message ?? copy.main.git.unableToRecreateTheGit,
      stdout: addResult.stdout,
      stderr: addResult.stderr,
    }
  }

  return finishAddedWorktree(root.data, worktreePath, { ...input, checkoutSubmodules: true }, addResult)
}

/**
 * The repository a worktree path belongs to by the container convention
 * (`<parent>/.builddog-worktrees/<repo>/<slug…>`), for an absolute path
 * every segment of whose slug is a real name; null for anything else.
 */
function containedWorktreeRepoRoot(pathValue: string): string | null {
  if (!isAbsolute(pathValue)) return null
  const segments = pathValue.replace(/[\\/]+$/, '').split(/[\\/]/)
  if (segments.some((segment) => segment === '.' || segment === '..')) return null
  const marker = segments.lastIndexOf(WORKTREE_CONTAINER_DIR)
  if (marker < 0 || segments.slice(marker + 1).some((segment) => segment.length === 0)) return null
  return repoRootFromWorktreePath(pathValue)
}

/**
 * Whether `folder` is the top of the repository git resolved as `repoRoot`. The
 * chat spells paths its own way and git its way (a symlinked parent resolved),
 * so a spelling that differs asks git from there: the same top level, and no
 * prefix, which a folder inside the repository would have.
 */
async function isRepoTopLevel(folder: string, repoRoot: string): Promise<boolean> {
  if (normalizeComparablePath(folder) === normalizeComparablePath(repoRoot)) return true
  const asked = await runGitCommand(folder, ['rev-parse', '--show-toplevel', '--show-prefix'])
  if (!asked.ok) return false
  const [topLevel = '', prefix = ''] = asked.stdout.split(/\r?\n/)
  return prefix.trim() === '' && normalizeComparablePath(topLevel.trim()) === normalizeComparablePath(repoRoot)
}

export async function removeGitWorktree(
  input: GitWorktreeRemoveInput,
): Promise<GitWorktreeOperationResult<GitCommandResult>> {
  const root = await resolveRepoRoot(input.repoRoot)
  if (!root.ok) return root

  const worktreePath = input.path
  const worktrees = await listGitWorktrees(root.data, { resolvedRoot: true })
  if (!worktrees.ok) return worktrees

  const registeredWorktree = worktreeAt(worktrees.data.worktrees, worktreePath)
  if (!registeredWorktree) {
    return {
      ok: false,
      message: copy.main.git.worktreeIsNotRegisteredFor(worktreePath),
    }
  }

  if (!(await pathExists(worktreePath))) {
    return {
      ok: false,
      message: copy.main.git.worktreePathIsMissingRun(worktreePath),
    }
  }

  if (!input.force) {
    const statusResult = await runGitCommand(worktreePath, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
    if (!statusResult.ok) {
      return {
        ok: false,
        message: statusResult.message ?? copy.main.git.unableToCheckWhetherThe,
        stdout: statusResult.stdout,
        stderr: statusResult.stderr,
      }
    }

    if (statusResult.stdout.length > 0) {
      return {
        ok: false,
        message: copy.main.git.worktreeHasUncommittedChangesCommit(worktreePath),
        stdout: statusResult.stdout,
        stderr: statusResult.stderr,
      }
    }
  }

  // Never while a chat, session or terminal is starting in it: until it is
  // live it shows nowhere a person (or the caller) could have looked. A
  // running one is the caller's to judge, as it always was.
  const hold = await worktreeLeases.tryExclusive(worktreePath, copy.main.git.thisWorktreeIsBeingRemoved)
  if ('blockedBy' in hold) return { ok: false, message: blockedMessage(hold) }
  try {
    // The in-use lock this profile put on its own agent worktree is the app's
    // mark, not the person's, and a person removing the worktree releases it.
    // Any other lock (another profile's agent, or one placed by hand) makes git
    // refuse below, which is the point of it.
    const ownLock = registeredWorktree.locked && registeredWorktree.agentLock === 'this-profile'
    if (ownLock) {
      const unlocked = await unlockWorktree(root.data, worktreePath)
      if (!unlocked.ok) return toWorktreeResult(unlocked, unlocked)
    }

    const removeResult = await withWorktreeRegistryLock(root.data, async () => {
      const removed = await removeLinkedWorktree(root.data, worktreePath, runGitCommand, { force: input.force })
      // Git for Windows reports success with junctions (a linked
      // `node_modules`) and their folders still in place, and the worktree
      // could not be made at this path again. The path as git lists it, which
      // is the folder it just removed.
      if (removed.ok && !(await removeWorktreeLeftovers(registeredWorktree.path))) {
        console.warn(`[git] kept files written after git removed the worktree at ${registeredWorktree.path}`)
      }
      return removed
    })
    if (!removeResult.ok && ownLock) await relockWorktree(root.data, worktreePath, registeredWorktree.lockedReason)

    return toWorktreeResult(removeResult, removeResult)
  } finally {
    hold.release()
  }
}

export async function pruneGitWorktrees(repoRoot: string): Promise<GitWorktreeOperationResult<GitCommandResult>> {
  const root = await resolveRepoRoot(repoRoot)
  if (!root.ok) return root

  // `prune` skips locked entries (git never even reports a locked one as
  // prunable). One of this profile's own agent locks on a worktree whose folder
  // is gone would otherwise keep its metadata for good, which is not what a
  // person pressing Prune asked for.
  const listed = await listGitWorktrees(root.data, { resolvedRoot: true })
  if (listed.ok) {
    for (const worktree of listed.data.worktrees) {
      if (worktree.locked && worktree.agentLock === 'this-profile' && !(await pathExists(worktree.path))) {
        await unlockWorktree(root.data, worktree.path)
      }
    }
  }

  const result = await withWorktreeRegistryLock(root.data, () => runGitCommand(root.data, ['worktree', 'prune']))
  return toWorktreeResult(result, result)
}

/**
 * Lift an agent in-use lock from a worktree, at a person's request. For a lock
 * nothing will lift by itself: another profile's (one since deleted, or whose
 * user-data folder moved), or one placed before a profile was named. A lock a
 * person placed by hand is not the app's to lift, and is refused.
 */
export async function unlockAgentGitWorktree(
  repoRoot: string,
  worktreePath: string,
): Promise<GitWorktreeOperationResult<GitCommandResult>> {
  const root = await resolveRepoRoot(repoRoot)
  if (!root.ok) return root
  const listed = await listGitWorktrees(root.data, { resolvedRoot: true })
  if (!listed.ok) return listed
  const worktree = worktreeAt(listed.data.worktrees, worktreePath)
  if (!worktree?.locked) return { ok: false, message: copy.main.git.worktreeIsNotLocked(worktreePath) }
  if (!worktree.agentLock) {
    return {
      ok: false,
      message: copy.main.git.thisLockWasNotPlaced,
    }
  }
  const result = await unlockWorktree(root.data, worktree.path)
  return toWorktreeResult(result, result)
}

/** A file of the repository, as an absolute and as a git path; null when it is outside. */
function repoFile(repoRoot: string, filePath: string): { absolutePath: string; relativePath: string } | null {
  const absolutePath = toRepoAbsolutePath(repoRoot, filePath)
  if (!isInsideRepo(repoRoot, absolutePath)) return null
  return { absolutePath, relativePath: getRelativeGitPath(repoRoot, absolutePath) }
}

export async function getGitFileBase(repoRoot: string, filePath: string): Promise<GitFileBaseResult> {
  const file = repoFile(repoRoot, filePath)
  if (!file) return { ok: false, message: copy.main.git.fileIsOutsideTheGit }

  try {
    return { ok: true, content: await runGit(repoRoot, ['show', `HEAD:${file.relativePath}`]) }
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
}

// Read the file 5 MiB cap mirrors the renderer's editor read limit: past this
// the diff viewer degrades to a clear "too large" message rather than hanging.
const GIT_FILE_STAGE_MAX_BYTES = 5 * 1024 * 1024

// Returns the file's stored content at a given Git stage for the diff viewer.
// A missing object (new file has no HEAD/index entry; a deleted file has no
// index entry) is not an error here — it resolves to `exists: false` with empty
// content so the viewer can render an empty pane. Binary and oversized objects
// are reported via flags instead of returning their bytes as text.
export async function getGitFileAtStage(
  repoRoot: string,
  filePath: string,
  stage: GitFileStage,
): Promise<GitFileStageResult> {
  const file = repoFile(repoRoot, filePath)
  if (!file) return { ok: false, message: copy.main.git.fileIsOutsideTheGit }

  const ref = `${stage === 'head' ? 'HEAD' : ':0'}:${file.relativePath}`

  // `cat-file -s` resolves both existence and size in one cheap call: it fails
  // when the object is absent at this stage, and prints the byte size when present.
  const sizeResult = await runGitCommand(repoRoot, ['cat-file', '-s', ref])
  if (!sizeResult.ok) {
    return { ok: true, exists: false, content: '', binary: false, tooLarge: false }
  }
  const size = Number.parseInt(sizeResult.stdout.trim(), 10)
  if (Number.isFinite(size) && size > GIT_FILE_STAGE_MAX_BYTES) {
    return { ok: true, exists: true, content: '', binary: false, tooLarge: true }
  }

  try {
    const content = await runGit(repoRoot, ['show', ref])
    const binary = content.includes('\u0000')
    return { ok: true, exists: true, content: binary ? '' : content, binary, tooLarge: false }
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
}

async function getGitConflictStage(repoRoot: string, stage: 1 | 2 | 3, relativePath: string): Promise<string | null> {
  const result = await runGitCommand(repoRoot, ['show', `:${stage}:${relativePath}`])
  return result.ok ? result.stdout : null
}

export async function getGitConflictFile(repoRoot: string, filePath: string): Promise<GitConflictFileContent | null> {
  const file = repoFile(repoRoot, filePath)
  if (!file) return null

  const [base, ours, theirs] = await Promise.all([
    getGitConflictStage(repoRoot, 1, file.relativePath),
    getGitConflictStage(repoRoot, 2, file.relativePath),
    getGitConflictStage(repoRoot, 3, file.relativePath),
  ])

  return {
    path: file.absolutePath,
    relativePath: file.relativePath,
    base,
    ours,
    theirs,
    result: await readWorkingText(file.absolutePath),
  }
}

/** A file's text in the working tree; empty when it is not there, as on the side of a conflict that deleted it. */
const readWorkingText = (absolutePath: string): Promise<string> =>
  readFile(toFilesystemPath(absolutePath), 'utf8').catch(() => '')

/**
 * Writes the answer to a conflict and stages it. `replaces` is what the person
 * was looking at: a rebase that went on to its next commit, an agent or an
 * editor can have put something else in the file since, and writing over that
 * would drop it and mark it resolved in one step.
 */
export async function resolveGitConflict(
  repoRoot: string,
  filePath: string,
  content: string,
  replaces?: string,
): Promise<GitCommandResult> {
  const file = repoFile(repoRoot, filePath)
  if (!file) {
    return gitRefusal(copy.main.git.fileIsOutsideTheGit)
  }
  if (replaces !== undefined && (await readWorkingText(file.absolutePath)) !== replaces) {
    return { ...gitRefusal(copy.main.git.conflictedFileChanged), failureStep: 'reload' }
  }

  await writeFile(toFilesystemPath(file.absolutePath), content, 'utf8')
  return runGitCommand(repoRoot, ['add', '--', file.relativePath])
}

// The two managed MCP-config files a per-spawn sync writes into a worktree root:
// Claude's `.mcp.json` and Codex's `.codex/config.toml`. Excluded from a
// connector worktree's git so the generated, machine-specific config never shows
// up in the connector chat's `git status` or commits.
// agent-config-dir-allow: files inside a project's worktree.
export const MCP_CONFIG_WORKTREE_EXCLUDE_ENTRIES = ['.mcp.json', '.codex/config.toml'] as const

/**
 * Keep the generated managed MCP config ({@link MCP_CONFIG_WORKTREE_EXCLUDE_ENTRIES})
 * out of a connector worktree's git — that worktree's only, never the
 * repository's shared exclude file (see `integrations/worktree-exclude.ts`).
 * Best-effort at the call site: the caller swallows failures so a launch is
 * never blocked by an exclude write.
 */
export async function excludeMcpConfigFromWorktree(worktreePath: string): Promise<void> {
  await excludeFromWorktree(worktreePath, MCP_CONFIG_WORKTREE_EXCLUDE_ENTRIES)
}
