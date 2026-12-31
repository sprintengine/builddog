import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import type { GitCommandResult, GitRepoOperation, GitResetMode } from './git'
import { gitPushTarget, originDefaultBranch } from './git-push-target'
import { getGitBranches, gitRemotes, NOT_ON_A_REMOTE } from './git-read-models'
import { explainCommitFailure, explainRemoteFailure } from './git-remote-failure'
import { listGitStashes, restoreGitStash } from './git-stash'
import { getGitOperationInProgress } from './git-status'
import { gitRefusal, runGitCommand, toFilesystemPath } from './git-utils'
import { readBranchName } from './git-branch-span'
import { copy } from '../shared/copy'

// Continue/finish steps invoke git's commit-message editor by default; a hung
// hidden editor reads as "nothing happened", so every such command runs with
// the editor disabled and git's prepared message kept as-is. This must be the
// GIT_EDITOR env var — it outranks an inherited GIT_EDITOR from the launching
// shell, which a `-c core.editor` flag does not.
const NO_EDITOR_ENV = { GIT_EDITOR: 'true' }

type CurrentBranchGuard = { branch: string; error: null } | { branch: null; error: GitCommandResult }

/**
 * Shared precondition for history-mutating operations: a named branch checked
 * out and, for every operation but a reset, no uncommitted tracked changes.
 * The operation names the refusal, for example "Cannot merge while HEAD is
 * detached."
 */
async function requireCleanCurrentBranch(
  repoRoot: string,
  operation: GitRepoOperation | 'reset',
): Promise<CurrentBranchGuard> {
  const branch = await readBranchName(repoRoot)
  if (!branch) {
    return { branch: null, error: gitRefusal(copy.main.gitBranchActions.cannotWhileHeadIsDetached(operation)) }
  }
  if (operation !== 'reset' && (await hasUncommittedTrackedChanges(repoRoot))) {
    return { branch: null, error: gitRefusal(copy.main.gitBranchActions.commitStashOrDiscardBefore(operation)) }
  }
  return { branch, error: null }
}

/** Resolves a user-chosen ref/hash to a commit, or a "cannot find" refusal. */
async function resolveTargetCommit(repoRoot: string, target: string): Promise<GitCommandResult | null> {
  const resolved = await runGitCommand(repoRoot, ['rev-parse', '--verify', '--quiet', `${target}^{commit}`])
  if (resolved.ok) return null
  return { ...resolved, message: copy.main.gitBranchActions.cannotFindBranchOrCommit(target) }
}

export async function commitGitChanges(repoRoot: string, message: string): Promise<GitCommandResult> {
  const trimmedMessage = message.trim()
  if (!trimmedMessage) {
    return gitRefusal(copy.main.gitBranchActions.enterACommitMessage)
  }

  return explainCommitFailure(await runGitCommand(repoRoot, ['commit', '-m', trimmedMessage]))
}

/**
 * How a person's Stop reaches a push, fetch or pull. The signal ends git while
 * it talks to the remote; from the moment `writingFiles` is set, a pull is
 * changing the working tree and is let finish.
 */
export type GitActionStop = { signal: AbortSignal; writingFiles: boolean }

const NEVER_STOPPED: GitActionStop = { signal: new AbortController().signal, writingFiles: false }

export async function pushGitBranch(repoRoot: string, stop: GitActionStop = NEVER_STOPPED): Promise<GitCommandResult> {
  // Without arguments a push goes where the branch pulls from; the others go to the branch's own name.
  const push = async (args: string[], pushedCommitCount: number): Promise<GitCommandResult> => {
    const result = await runGitCommand(repoRoot, ['push', ...args], undefined, { signal: stop.signal })
    if (result.stopped) return { ...result, message: copy.main.gitBranchActions.pushStopped }
    return result.ok ? { ...result, pushedCommitCount } : explainRemoteFailure('push', result, args.length === 0)
  }
  const branchSnapshot = await getGitBranches(repoRoot)
  const currentBranch = branchSnapshot.current

  if (!currentBranch) {
    return gitRefusal(copy.main.gitBranchActions.cannotPushWhileHEADIs)
  }

  const out = async (cwd: string, args: string[]) => {
    const result = await runGitCommand(cwd, args)
    return result.ok ? result.stdout.trim() : null
  }
  const branch = branchSnapshot.branches.find((candidate) => candidate.current)
  if (branch?.upstream) {
    const [merge, pushDefault, originHead] = await Promise.all([
      out(repoRoot, ['config', '--get', `branch.${currentBranch}.merge`]),
      out(repoRoot, ['config', '--get', 'push.default']),
      out(repoRoot, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']),
    ])
    // A plain push follows the upstream. A branch cut from `origin/main`
    // tracks main, so git either refuses it (push.default simple) or sends
    // the branch's commits to main (upstream); it goes to its own name
    // instead, as Create PR pushes it. A person who set push.default to
    // upstream and tracks some other branch on purpose keeps that push.
    if (merge !== `refs/heads/${currentBranch}`) {
      const defaultBranch = await originDefaultBranch(out, repoRoot, originHead)
      const target = await gitPushTarget(out, repoRoot, currentBranch, defaultBranch)
      if (!target.ok) return gitRefusal(target.message)
      const followsUpstream = (pushDefault === 'upstream' || pushDefault === 'tracking') && !target.setUpstream
      if (!followsUpstream) {
        // What the push remote has of the branch already, else what the
        // upstream has: a new branch carries only what is not on main.
        const namesake = `refs/remotes/${target.remote}/${currentBranch}`
        const counted = (await out(repoRoot, ['rev-parse', '--verify', '--quiet', namesake]))
          ? namesake
          : branch.upstream
        const pushedCommitCount = await countCommitsToPush(repoRoot, counted)
        // `--` so the remote, read from the repository's config, is never
        // taken for an option, whatever slipped past the push target's check.
        return push(
          [...(target.setUpstream ? ['-u'] : []), '--', target.remote, `HEAD:refs/heads/${currentBranch}`],
          pushedCommitCount,
        )
      }
    }
    return push([], await countCommitsToPush(repoRoot, branch.upstream))
  }

  // A branch that was never pushed goes out under its own name and tracks it
  // from then on. Every new branch starts here, so it is no reason to stop.
  const remotes = await gitRemotes(repoRoot)
  if (remotes.length === 0) return gitRefusal(copy.main.gitRemoteFailure.noRemote)
  const target = await gitPushTarget(out, repoRoot, currentBranch, null)
  if (!target.ok) return gitRefusal(target.message)
  let remote = target.remote
  if (remote === 'origin' && !remotes.includes('origin')) {
    const only = remotes.length === 1 ? remotes[0] : undefined
    if (!only) return gitRefusal(copy.main.gitBranchActions.chooseARemoteToPushTo(currentBranch, remotes))
    remote = only
  }
  // `--` for the same reason as above.
  return push(
    [...(target.setUpstream ? ['-u'] : []), '--', remote, `HEAD:refs/heads/${currentBranch}`],
    await countCommits(repoRoot, NOT_ON_A_REMOTE),
  )
}

const countCommitsToPush = (repoRoot: string, upstream: string) => countCommits(repoRoot, [`${upstream}..HEAD`])

async function countCommits(repoRoot: string, range: readonly string[]): Promise<number> {
  const result = await runGitCommand(repoRoot, ['rev-list', '--count', ...range])
  if (!result.ok) return 0
  return Number.parseInt(result.stdout.trim(), 10) || 0
}

export async function fetchGitRemotes(
  repoRoot: string,
  stop: GitActionStop = NEVER_STOPPED,
): Promise<GitCommandResult> {
  const result = await runGitCommand(repoRoot, ['fetch', '--prune'], undefined, { signal: stop.signal })
  if (result.stopped) return { ...result, message: copy.main.gitBranchActions.fetchStopped }
  return explainRemoteFailure('fetch', result)
}

function appendGitCommandOutput(parts: string[], label: string, result: GitCommandResult): void {
  const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n')
  if (output) parts.push(`${label}:\n${output}`)
}

/**
 * Whether the upstream holds what the fetch just made brought for this branch.
 * It does not when the remote has deleted the branch, or when the repository
 * keeps no copy of it, and `git pull` has the words or the way for those.
 * `FETCH_HEAD` alone cannot be merged: every fetch in this repository writes
 * the same file, so another chat's can put another branch there meanwhile.
 */
async function upstreamWasFetched(repoRoot: string): Promise<boolean> {
  const [upstream, at] = await Promise.all([
    runGitCommand(repoRoot, ['rev-parse', '--verify', '--quiet', '@{upstream}^{commit}']),
    runGitCommand(repoRoot, ['rev-parse', '--git-path', 'FETCH_HEAD']),
  ])
  if (!upstream.ok || !at.ok) return false
  try {
    const listed = await readFile(toFilesystemPath(resolve(repoRoot, at.stdout.trim())), 'utf8')
    // A line is a commit, whether it is to be merged, and where it came from.
    const toMerge = listed.split('\n').filter((line) => line.trim() && !line.includes('\tnot-for-merge\t'))
    return toMerge.length === 1 && toMerge[0]?.split('\t')[0] === upstream.stdout.trim()
  } catch {
    return false
  }
}

/**
 * Whether the person set git to keep submodules in step. `git pull` then moves
 * them to the commits that it took in, and `git merge` leaves them behind,
 * where committing everything would move them back for everyone.
 */
async function wantsSubmodules(repoRoot: string): Promise<boolean> {
  const set = await runGitCommand(repoRoot, ['config', '--type=bool', '--get', 'submodule.recurse'])
  return set.ok && set.stdout.trim() === 'true'
}

/**
 * What `git pull` does, in its two halves. The fetch, which can fail or hang,
 * comes first and touches no file, so it can be stopped, and the person's
 * uncommitted changes are only put aside once there is something to take in.
 * They are put back whether or not the merge then goes through, unless it
 * stopped on conflicts: the files are the merge's until it is resolved.
 */
export async function pullGitBranchWithStash(
  repoRoot: string,
  stop: GitActionStop = NEVER_STOPPED,
): Promise<GitCommandResult> {
  const outputs: string[] = []
  const stopped = (result: GitCommandResult): GitCommandResult => ({
    ...result,
    ok: false,
    stopped: true,
    message: copy.main.gitBranchActions.pullStopped,
  })

  const fetchResult = await runGitCommand(repoRoot, ['fetch'], undefined, { signal: stop.signal })
  appendGitCommandOutput(outputs, 'fetch', fetchResult)
  if (stop.signal.aborted) return stopped(fetchResult)
  if (!fetchResult.ok) return explainRemoteFailure('pull', fetchResult)

  const mergeArgs = (await upstreamWasFetched(repoRoot))
    ? ['merge', '--ff', '--no-edit', '@{upstream}']
    : ['pull', '--no-rebase', '--ff', '--no-edit']
  // Putting changes aside makes git forget the merge that they belong to.
  const operation = await getGitOperationInProgress(repoRoot)
  if (operation) return gitRefusal(copy.main.gitBranchActions.finishBeforePulling(operation))
  const statusResult = await runGitCommand(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  if (!statusResult.ok) return statusResult
  if (stop.signal.aborted) return stopped(fetchResult)
  stop.writingFiles = true

  let stashed: string | null = null
  if (statusResult.stdout.length > 0) {
    // The stash is shared with every other worktree, so the entry is known by a
    // name that only this pull gave it, never by being the newest one.
    const name = copy.main.gitBranchActions.autoStashBeforePull(randomUUID().slice(0, 8))
    const stashResult = await runGitCommand(repoRoot, ['stash', 'push', '--include-untracked', '-m', name])
    appendGitCommandOutput(outputs, 'stash', stashResult)
    if (!stashResult.ok) return stashResult
    if (!/No local changes to save/i.test(`${stashResult.stdout}\n${stashResult.stderr}`)) {
      stashed = (await listGitStashes(repoRoot)).stashes.find((stash) => stash.message === name)?.hash ?? null
      if (!stashed) return gitRefusal(copy.main.gitBranchActions.pullFailedChangesStashed(null))
    }
  }

  const mergeResult = await explainConflictStop(repoRoot, 'merge', await runGitCommand(repoRoot, mergeArgs))
  const pullResult =
    mergeResult.ok && mergeArgs[0] === 'merge' && (await wantsSubmodules(repoRoot))
      ? await runGitCommand(repoRoot, ['submodule', 'update', '--recursive', '--checkout'])
      : mergeResult
  appendGitCommandOutput(outputs, 'pull', pullResult)
  if (pullResult.stoppedOnConflicts) {
    return {
      ...pullResult,
      stdout: outputs.join('\n\n'),
      message: stashed
        ? copy.main.gitBranchActions.pullStoppedOnConflictsChangesStashed(pullResult.message)
        : pullResult.message,
    }
  }

  const restored = stashed ? await restoreGitStash(repoRoot, stashed) : null
  // not-copy: The label is the git command that ran.
  if (restored) appendGitCommandOutput(outputs, 'stash apply', restored)
  const stdout = outputs.join('\n\n')

  if (!pullResult.ok) {
    return {
      ...pullResult,
      stdout,
      message:
        restored?.ok === false
          ? copy.main.gitBranchActions.pullFailedChangesStashed(pullResult.message)
          : pullResult.message,
    }
  }
  if (restored?.ok === false) {
    // On conflicts git names them on stdout, and the message is only the command that failed.
    const reason = /conflict/i.test(restored.stdout) ? null : restored.message
    return { ...restored, stdout, message: copy.main.gitBranchActions.stashReapplyDidNotFinish(reason) }
  }
  return { ...pullResult, stdout: stdout || pullResult.stdout, message: null }
}

export async function switchGitBranch(repoRoot: string, branchName: string, create = false): Promise<GitCommandResult> {
  const trimmedBranch = branchName.trim()
  if (!trimmedBranch) {
    return gitRefusal(copy.main.gitBranchActions.chooseABranch)
  }
  // The name arrives over IPC and goes to git as an argument; a dash-led one
  // would be read as an option, as it would for the other branch actions.
  const invalid = validateRefName(trimmedBranch, 'branch')
  if (invalid) return invalid

  // `--no-track`: a new branch follows nothing until it is pushed, whatever
  // `branch.autoSetupMerge` says, so its first push goes to its own name.
  return runGitCommand(repoRoot, ['switch', ...(create ? ['--no-track', '-c'] : []), trimmedBranch])
}

const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,40}$/i

function invalidCommit(): GitCommandResult {
  return gitRefusal(copy.main.gitBranchActions.invalidCommitHash)
}

function validateRefName(name: string, kind: 'branch' | 'tag'): GitCommandResult | null {
  const trimmed = name.trim()
  if (!trimmed) return gitRefusal(copy.main.gitBranchActions.enterAName(kind))
  if (trimmed.startsWith('-')) {
    return gitRefusal(copy.main.gitBranchActions.refNamesCannotStartWithDash(kind))
  }
  return null
}

function validateMergeTarget(ref: string): GitCommandResult | null {
  const trimmed = ref.trim()
  if (!trimmed) return gitRefusal(copy.main.gitBranchActions.chooseABranchOrCommit)
  if (trimmed.startsWith('-')) {
    return gitRefusal(copy.main.gitBranchActions.mergeTargetsCannotStartWith)
  }
  return null
}

/** Tracked, uncommitted modifications block a detaching checkout to avoid silent carry-over. */
async function hasUncommittedTrackedChanges(repoRoot: string): Promise<boolean> {
  const result = await runGitCommand(repoRoot, ['status', '--porcelain=v1', '--untracked-files=no'])
  return result.ok && result.stdout.trim().length > 0
}

/**
 * An operation that stopped on conflicts exits non-zero with git's "CONFLICT"
 * lines on stdout and nothing on stderr, so the message left was the runner's
 * own "Command failed: git …". That is the expected outcome of a conflicting
 * merge, not an error: say what happened and what comes next.
 */
async function explainConflictStop(
  repoRoot: string,
  operation: GitRepoOperation,
  result: GitCommandResult,
): Promise<GitCommandResult> {
  if (result.ok) return result
  const unmerged = await runGitCommand(repoRoot, ['diff', '--name-only', '--diff-filter=U'])
  const files = unmerged.ok ? unmerged.stdout.split('\n').filter((line) => line.trim()).length : 0
  if (files === 0) return result
  return {
    ...result,
    stoppedOnConflicts: true,
    message: copy.main.gitBranchActions.stoppedOnConflictsInResolve(operation, files),
  }
}

export async function mergeGitRef(repoRoot: string, ref: string): Promise<GitCommandResult> {
  const target = ref.trim()
  const invalid = validateMergeTarget(target)
  if (invalid) return invalid

  const guard = await requireCleanCurrentBranch(repoRoot, 'merge')
  if (guard.error) return guard.error

  if (target === guard.branch || target === `refs/heads/${guard.branch}`) {
    return gitRefusal(copy.main.gitBranchActions.chooseADifferentBranchToMerge)
  }

  const unresolved = await resolveTargetCommit(repoRoot, target)
  if (unresolved) return unresolved

  return explainConflictStop(repoRoot, 'merge', await runGitCommand(repoRoot, ['merge', '--no-edit', target]))
}

export async function rebaseGitBranch(repoRoot: string, ontoRef: string): Promise<GitCommandResult> {
  const target = ontoRef.trim()
  const invalid = validateMergeTarget(target)
  if (invalid) return invalid

  const guard = await requireCleanCurrentBranch(repoRoot, 'rebase')
  if (guard.error) return guard.error

  if (target === guard.branch || target === `refs/heads/${guard.branch}`) {
    return gitRefusal(copy.main.gitBranchActions.chooseADifferentBranchToRebaseOnto)
  }

  const unresolved = await resolveTargetCommit(repoRoot, target)
  if (unresolved) return unresolved

  return explainConflictStop(repoRoot, 'rebase', await runGitCommand(repoRoot, ['rebase', target], NO_EDITOR_ENV))
}

async function isMergeCommit(repoRoot: string, hash: string): Promise<boolean> {
  const secondParent = await runGitCommand(repoRoot, ['rev-parse', '--verify', '--quiet', `${hash}^2`])
  return secondParent.ok
}

export async function cherryPickGitCommit(repoRoot: string, commitHash: string): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()

  const guard = await requireCleanCurrentBranch(repoRoot, 'cherry-pick')
  if (guard.error) return guard.error

  if (await isMergeCommit(repoRoot, hash)) {
    return gitRefusal(copy.main.gitBranchActions.cherryPickingAMergeCommit)
  }

  return explainConflictStop(
    repoRoot,
    'cherry-pick',
    await runGitCommand(repoRoot, ['cherry-pick', hash], NO_EDITOR_ENV),
  )
}

export async function revertGitCommit(repoRoot: string, commitHash: string): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()

  const guard = await requireCleanCurrentBranch(repoRoot, 'revert')
  if (guard.error) return guard.error

  if (await isMergeCommit(repoRoot, hash)) {
    return gitRefusal(copy.main.gitBranchActions.revertingAMergeCommit)
  }

  return explainConflictStop(
    repoRoot,
    'revert',
    await runGitCommand(repoRoot, ['revert', '--no-edit', hash], NO_EDITOR_ENV),
  )
}

const GIT_RESET_MODES: GitResetMode[] = ['soft', 'mixed', 'hard']

export async function resetGitBranchToCommit(
  repoRoot: string,
  commitHash: string,
  mode: GitResetMode,
): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()
  if (!GIT_RESET_MODES.includes(mode)) {
    return gitRefusal(copy.main.gitBranchActions.chooseAResetMode)
  }

  // Moving uncommitted changes around is the point of soft/mixed, so only the
  // branch guard applies here — no clean-tree requirement.
  const guard = await requireCleanCurrentBranch(repoRoot, 'reset')
  if (guard.error) return guard.error

  return runGitCommand(repoRoot, ['reset', `--${mode}`, hash])
}

export async function deleteGitBranch(repoRoot: string, branchName: string, force = false): Promise<GitCommandResult> {
  const invalid = validateRefName(branchName, 'branch')
  if (invalid) return invalid

  const name = branchName.trim()
  const currentBranch = await readBranchName(repoRoot)
  if (currentBranch && name === currentBranch) {
    return gitRefusal(copy.main.gitBranchActions.cannotDeleteTheBranchYouAreOn)
  }

  return runGitCommand(repoRoot, ['branch', force ? '-D' : '-d', name])
}

export async function renameGitBranch(
  repoRoot: string,
  branchName: string,
  newName: string,
): Promise<GitCommandResult> {
  const invalidOld = validateRefName(branchName, 'branch')
  if (invalidOld) return invalidOld
  const invalidNew = validateRefName(newName, 'branch')
  if (invalidNew) return invalidNew

  return runGitCommand(repoRoot, ['branch', '-m', branchName.trim(), newName.trim()])
}

// The operation name doubles as the git subcommand, but IPC input is
// untrusted, so validate against the closed set before shelling out.
const GIT_OPERATIONS: readonly GitRepoOperation[] = ['merge', 'rebase', 'cherry-pick', 'revert']

export async function continueGitOperation(repoRoot: string, operation: GitRepoOperation): Promise<GitCommandResult> {
  if (!GIT_OPERATIONS.includes(operation)) {
    return gitRefusal(copy.main.gitBranchActions.noContinuableOperation)
  }
  // A rebase of several commits stops again at the next one that conflicts.
  return explainConflictStop(
    repoRoot,
    operation,
    await runGitCommand(repoRoot, [operation, '--continue'], NO_EDITOR_ENV),
  )
}

export async function abortGitOperation(repoRoot: string, operation: GitRepoOperation): Promise<GitCommandResult> {
  if (!GIT_OPERATIONS.includes(operation)) {
    return gitRefusal(copy.main.gitBranchActions.noAbortableOperation)
  }
  return runGitCommand(repoRoot, [operation, '--abort'])
}

export async function checkoutGitCommit(repoRoot: string, commitHash: string): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()
  if (await hasUncommittedTrackedChanges(repoRoot)) {
    return gitRefusal(copy.main.gitBranchActions.commitStashOrDiscardYour)
  }
  return runGitCommand(repoRoot, ['checkout', hash])
}

export async function checkoutGitCommitAsBranch(
  repoRoot: string,
  branchName: string,
  commitHash: string,
): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()
  const invalid = validateRefName(branchName, 'branch')
  if (invalid) return invalid
  if (await hasUncommittedTrackedChanges(repoRoot)) {
    return gitRefusal(copy.main.gitBranchActions.commitStashOrDiscardYour2)
  }
  return runGitCommand(repoRoot, ['checkout', '-b', branchName.trim(), hash])
}

export async function createGitTagFromCommit(
  repoRoot: string,
  tagName: string,
  commitHash: string,
): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()
  const invalid = validateRefName(tagName, 'tag')
  if (invalid) return invalid
  return runGitCommand(repoRoot, ['tag', tagName.trim(), hash])
}
