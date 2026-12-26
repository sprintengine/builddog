import type { GitFailureStep } from '../../packages/studio-protocol/src/public'
import type { GitCommandResult } from './git'
import { copy } from '../shared/copy'

export type GitRemoteAction = 'push' | 'fetch' | 'pull'

/**
 * Why a push, fetch or pull failed, and what to do next, for the failures a
 * person meets often. Git's own words follow it: they name the branch, the
 * remote or the rule. What is not recognised keeps git's words alone. Git runs
 * in English here (`gitEnv`), so its words can be read. `pullHelps` is whether
 * a pull takes in the branch that was pushed to: one that this branch does not
 * track is out of its reach.
 */
export function explainRemoteFailure(
  action: GitRemoteAction,
  result: GitCommandResult,
  pullHelps = true,
): GitCommandResult {
  if (result.ok || result.stopped) return result
  const said = `${result.stderr}\n${result.stdout}`
  const words = copy.main.gitRemoteFailure
  // What the window can offer to do about it, beside the words.
  let failureStep: GitFailureStep | undefined
  const reason = ((): string | null => {
    // Before the sign-in checks: a server's refusal can quote any of their words.
    if (action === 'push') {
      if (/\[rejected\]|\(non-fast-forward\)|\(fetch first\)/u.test(said)) {
        if (!pullHelps) return words.nameIsTaken
        failureStep = 'pull'
        return words.remoteHasNewerCommits
      }
      if (/protected branch|GH006|GH013/iu.test(said)) return words.branchIsProtected
      if (/\[remote rejected\]/u.test(said)) return words.remoteRefused
    }
    if (/Host key verification failed/iu.test(said)) return words.unknownHost
    if (/returned error: 403|Write access to repository not granted|Permission to \S+ denied/iu.test(said))
      return words.notAllowed(action === 'push')
    if (
      /terminal prompts disabled|could not read (?:Username|Password)|Authentication failed|Permission denied \(|Invalid username or|returned error: 401/iu.test(
        said,
      )
    )
      return words.signIn
    if (/Repository not found|returned error: 404|repository '[^']*' not found/iu.test(said)) return words.notFound
    if (
      /No configured push destination|No remote repository specified|does not appear to be a git repository/iu.test(
        said,
      )
    )
      return words.noRemote
    if (
      /Could not resolve host|Couldn't connect|Failed to connect|Connection (?:timed out|refused|reset)|Network is unreachable|Operation timed out/iu.test(
        said,
      )
    )
      return words.unreachable
    // Git says only that the push failed when the repository's own pre-push check refused it.
    if (action === 'push' && /failed to push some refs/iu.test(said)) return words.hookRefused
    return null
  })()
  if (!reason) return result
  return { ...withReason(result, reason), ...(failureStep ? { failureStep } : {}) }
}

/** The reason, then a blank line and git's own words, which a window keeps behind Show details. */
function withReason(result: GitCommandResult, reason: string): GitCommandResult {
  const detail = [result.stdout, result.stderr]
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n')
  return { ...result, message: detail ? `${reason}\n\n${detail}` : reason }
}

/**
 * Why a commit was refused. The message box and the ticks stay as they were, so
 * the words say what to put right before pressing Commit again.
 */
export function explainCommitFailure(result: GitCommandResult): GitCommandResult {
  if (result.ok) return result
  const said = `${result.stderr}\n${result.stdout}`
  const words = copy.main.gitCommitFailure
  if (/Please tell me who you are|unable to auto-detect email address|empty ident name/iu.test(said))
    return withReason(result, words.noName)
  if (/index\.lock/u.test(said)) return withReason(result, words.busy)
  if (/gpg failed to sign|failed to write commit object/iu.test(said)) return withReason(result, words.notSigned)
  if (/nothing (?:added )?to commit|no changes added to commit/iu.test(said)) return withReason(result, words.nothing)
  if (/not possible because you have unmerged files|unmerged files/iu.test(said))
    return withReason(result, words.conflicts)
  // Git adds nothing of its own when the repository's pre-commit check refuses: what is left is the check's output.
  if (!/^(?:fatal|error): /mu.test(result.stderr)) return withReason(result, words.checkRefused)
  return result
}
