import type { GitCommandResult } from './git'
import { copy } from '../shared/copy'

export type GitRemoteAction = 'push' | 'fetch' | 'pull'

/**
 * Why a push, fetch or pull failed, and what to do next, for the failures a
 * person meets often. Git's own words follow it: they name the branch, the
 * remote or the rule. What is not recognised keeps git's words alone. Git runs
 * in English here (`gitEnv`), so its words can be read.
 */
export function explainRemoteFailure(action: GitRemoteAction, result: GitCommandResult): GitCommandResult {
  if (result.ok || result.stopped) return result
  const said = `${result.stderr}\n${result.stdout}`
  const words = copy.main.gitRemoteFailure
  const reason = ((): string | null => {
    // Before the sign-in checks: a server's refusal can quote any of their words.
    if (action === 'push') {
      if (/\[rejected\]|\(non-fast-forward\)|\(fetch first\)/u.test(said)) return words.remoteHasNewerCommits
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
  const detail = [result.stdout, result.stderr]
    .map((part) => part.trim())
    .filter(Boolean)
    .join('\n')
  return { ...result, message: detail ? `${reason}\n\n${detail}` : reason }
}
