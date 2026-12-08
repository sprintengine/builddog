import type { GitCommandResult, GitRepoOperation, GitResetMode } from './git'
import { gitPushTarget, originDefaultBranch } from './git-push-target'
import { getGitBranches } from './git-read-models'
import { runGitCommand } from './git-utils'
import { branchNameFromHeadRef, HEAD_BRANCH_REF_ARGS } from './git-head-branch'
import { copy } from '../shared/copy'

// Continue/finish steps invoke git's commit-message editor by default; a hung
// hidden editor reads as "nothing happened", so every such command runs with
// the editor disabled and git's prepared message kept as-is. This must be the
// GIT_EDITOR env var — it outranks an inherited GIT_EDITOR from the launching
// shell, which a `-c core.editor` flag does not.
const NO_EDITOR_ENV = { GIT_EDITOR: 'true' }

function fail(message: string): GitCommandResult {
  return { ok: false, stdout: '', stderr: '', message }
}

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
  const branch = await getCurrentBranchName(repoRoot)
  if (!branch) {
    return { branch: null, error: fail(copy.main.gitBranchActions.cannotWhileHeadIsDetached(operation)) }
  }
  if (operation !== 'reset' && (await hasUncommittedTrackedChanges(repoRoot))) {
    return { branch: null, error: fail(copy.main.gitBranchActions.commitStashOrDiscardBefore(operation)) }
  }
  return { branch, error: null }
}

/** Resolves a user-chosen ref/hash to a commit, or a "cannot find" refusal. */
async function resolveTargetCommit(repoRoot: string, target: string): Promise<GitCommandResult | null> {
  const resolved = await runGitCommand(repoRoot, ['rev-parse', '--verify', '--quiet', `${target}^{commit}`])
  if (resolved.ok) return null
  return {
    ok: false,
    stdout: resolved.stdout,
    stderr: resolved.stderr,
    message: copy.main.gitBranchActions.cannotFindBranchOrCommit(target),
  }
}

export async function commitGitChanges(repoRoot: string, message: string): Promise<GitCommandResult> {
  const trimmedMessage = message.trim()
  if (!trimmedMessage) {
    return { ok: false, stdout: '', stderr: '', message: copy.main.gitBranchActions.enterACommitMessage }
  }

  return runGitCommand(repoRoot, ['commit', '-m', trimmedMessage])
}

export async function pushGitBranch(repoRoot: string): Promise<GitCommandResult> {
  const branchSnapshot = await getGitBranches(repoRoot)
  const currentBranch = branchSnapshot.current

  if (!currentBranch) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      message: copy.main.gitBranchActions.cannotPushWhileHEADIs,
    }
  }

  const branch = branchSnapshot.branches.find((candidate) => candidate.current)
  if (branch?.upstream) {
    const out = async (cwd: string, args: string[]) => {
      const result = await runGitCommand(cwd, args)
      return result.ok ? result.stdout.trim() : null
    }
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
      if (!target.ok) return fail(target.message)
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
        const result = await runGitCommand(repoRoot, [
          'push',
          ...(target.setUpstream ? ['-u'] : []),
          '--',
          target.remote,
          `HEAD:refs/heads/${currentBranch}`,
        ])
        return result.ok ? { ...result, pushedCommitCount } : result
      }
    }
    const pushedCommitCount = await countCommitsToPush(repoRoot, branch.upstream)
    const result = await runGitCommand(repoRoot, ['push'])
    return result.ok ? { ...result, pushedCommitCount } : result
  }

  return {
    ok: false,
    stdout: '',
    stderr: '',
    message: copy.main.gitBranchActions.branchHasNoUpstreamSet(currentBranch),
  }
}

async function countCommitsToPush(repoRoot: string, upstream: string): Promise<number> {
  const result = await runGitCommand(repoRoot, ['rev-list', '--count', `${upstream}..HEAD`])
  if (!result.ok) return 0
  return Number.parseInt(result.stdout.trim(), 10) || 0
}

export async function fetchGitRemotes(repoRoot: string): Promise<GitCommandResult> {
  return runGitCommand(repoRoot, ['fetch', '--prune'])
}

function appendGitCommandOutput(parts: string[], label: string, result: GitCommandResult): void {
  const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n')
  if (output) parts.push(`${label}:\n${output}`)
}

export async function pullGitBranchWithStash(repoRoot: string): Promise<GitCommandResult> {
  const statusResult = await runGitCommand(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  if (!statusResult.ok) return statusResult

  const hasLocalChanges = statusResult.stdout.length > 0
  const outputs: string[] = []
  let stashCreated = false

  if (hasLocalChanges) {
    const stashResult = await runGitCommand(repoRoot, [
      'stash',
      'push',
      '--include-untracked',
      '-m',
      copy.main.gitBranchActions.autoStashBeforePull,
    ])
    appendGitCommandOutput(outputs, 'stash', stashResult)
    if (!stashResult.ok) return stashResult
    stashCreated = !/No local changes to save/i.test(`${stashResult.stdout}\n${stashResult.stderr}`)
  }

  const pullResult = await runGitCommand(repoRoot, ['pull', '--no-rebase', '--ff', '--no-edit'])
  appendGitCommandOutput(outputs, 'pull', pullResult)
  if (!pullResult.ok) {
    return {
      ...pullResult,
      stdout: outputs.join('\n\n'),
      message: stashCreated
        ? copy.main.gitBranchActions.pullFailedChangesStashed(pullResult.message)
        : pullResult.message,
    }
  }

  if (!stashCreated) {
    return {
      ...pullResult,
      stdout: outputs.join('\n\n') || pullResult.stdout,
    }
  }

  const popResult = await runGitCommand(repoRoot, ['stash', 'pop'])
  // not-copy: The label is the git command that ran.
  appendGitCommandOutput(outputs, 'stash pop', popResult)
  if (!popResult.ok) {
    return {
      ...popResult,
      stdout: outputs.join('\n\n'),
      message: copy.main.gitBranchActions.stashReapplyDidNotFinish(popResult.message),
    }
  }

  return {
    ...popResult,
    stdout: outputs.join('\n\n'),
    message: null,
  }
}

export async function switchGitBranch(repoRoot: string, branchName: string): Promise<GitCommandResult> {
  const trimmedBranch = branchName.trim()
  if (!trimmedBranch) {
    return { ok: false, stdout: '', stderr: '', message: copy.main.gitBranchActions.chooseABranch }
  }
  // The name arrives over IPC and goes to git as an argument; a dash-led one
  // would be read as an option, as it would for the other branch actions.
  const invalid = validateRefName(trimmedBranch, 'branch')
  if (invalid) return invalid

  return runGitCommand(repoRoot, ['switch', trimmedBranch])
}

const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,40}$/i

function invalidCommit(): GitCommandResult {
  return { ok: false, stdout: '', stderr: '', message: copy.main.gitBranchActions.invalidCommitHash }
}

function validateRefName(name: string, kind: 'branch' | 'tag'): GitCommandResult | null {
  const trimmed = name.trim()
  if (!trimmed) return { ok: false, stdout: '', stderr: '', message: copy.main.gitBranchActions.enterAName(kind) }
  if (trimmed.startsWith('-')) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      message: copy.main.gitBranchActions.refNamesCannotStartWithDash(kind),
    }
  }
  return null
}

function validateMergeTarget(ref: string): GitCommandResult | null {
  const trimmed = ref.trim()
  if (!trimmed) return { ok: false, stdout: '', stderr: '', message: copy.main.gitBranchActions.chooseABranchOrCommit }
  if (trimmed.startsWith('-')) {
    return { ok: false, stdout: '', stderr: '', message: copy.main.gitBranchActions.mergeTargetsCannotStartWith }
  }
  return null
}

/** Tracked, uncommitted modifications block a detaching checkout to avoid silent carry-over. */
async function hasUncommittedTrackedChanges(repoRoot: string): Promise<boolean> {
  const result = await runGitCommand(repoRoot, ['status', '--porcelain=v1', '--untracked-files=no'])
  return result.ok && result.stdout.trim().length > 0
}

async function getCurrentBranchName(repoRoot: string): Promise<string | null> {
  const result = await runGitCommand(repoRoot, [...HEAD_BRANCH_REF_ARGS])
  return result.ok ? branchNameFromHeadRef(result.stdout) : null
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
    return fail(copy.main.gitBranchActions.chooseADifferentBranchToMerge)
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
    return fail(copy.main.gitBranchActions.chooseADifferentBranchToRebaseOnto)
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
    return fail(copy.main.gitBranchActions.cherryPickingAMergeCommit)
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
    return fail(copy.main.gitBranchActions.revertingAMergeCommit)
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
    return fail(copy.main.gitBranchActions.chooseAResetMode)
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
  const currentBranch = await getCurrentBranchName(repoRoot)
  if (currentBranch && name === currentBranch) {
    return fail(copy.main.gitBranchActions.cannotDeleteTheBranchYouAreOn)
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
    return fail(copy.main.gitBranchActions.noContinuableOperation)
  }
  return runGitCommand(repoRoot, [operation, '--continue'], NO_EDITOR_ENV)
}

export async function abortGitOperation(repoRoot: string, operation: GitRepoOperation): Promise<GitCommandResult> {
  if (!GIT_OPERATIONS.includes(operation)) {
    return fail(copy.main.gitBranchActions.noAbortableOperation)
  }
  return runGitCommand(repoRoot, [operation, '--abort'])
}

export async function checkoutGitCommit(repoRoot: string, commitHash: string): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()
  if (await hasUncommittedTrackedChanges(repoRoot)) {
    return {
      ok: false,
      stdout: '',
      stderr: '',
      message: copy.main.gitBranchActions.commitStashOrDiscardYour,
    }
  }
  return runGitCommand(repoRoot, ['checkout', hash])
}

export async function createGitBranchFromCommit(
  repoRoot: string,
  branchName: string,
  commitHash: string,
): Promise<GitCommandResult> {
  const hash = commitHash.trim()
  if (!COMMIT_HASH_PATTERN.test(hash)) return invalidCommit()
  const invalid = validateRefName(branchName, 'branch')
  if (invalid) return invalid
  return runGitCommand(repoRoot, ['branch', branchName.trim(), hash])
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
    return {
      ok: false,
      stdout: '',
      stderr: '',
      message: copy.main.gitBranchActions.commitStashOrDiscardYour2,
    }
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
