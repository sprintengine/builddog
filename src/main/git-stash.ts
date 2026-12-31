import type { GitCommandResult, GitStashEntry, GitStashListSnapshot } from './git'
import { getGitOperationInProgress } from './git-status'
import { gitRefusal, runGitCommand } from './git-utils'
import { copy } from '../shared/copy'

// `%gd` is the selector (`stash@{0}`), `%H` the stash commit hash, `%at` the
// author timestamp, `%gs` the reflog subject ("WIP on main: abc123 subject" /
// "On main: message"). NUL separators keep user-written stash messages
// unambiguous.
const STASH_LIST_FORMAT = '%gd%x00%H%x00%at%x00%gs'

function parseStashSubject(subject: string): { branch: string | null; message: string } {
  const match = subject.match(/^(?:WIP on|On) ([^:]+): (.*)$/)
  if (!match) return { branch: null, message: subject }
  return { branch: match[1], message: match[2] }
}

export async function listGitStashes(repoRoot: string): Promise<GitStashListSnapshot> {
  const result = await runGitCommand(repoRoot, ['stash', 'list', `--format=${STASH_LIST_FORMAT}`])
  const stashes: GitStashEntry[] = []

  if (result.ok) {
    for (const line of result.stdout.split('\n')) {
      const [selector, hash, timestamp, subject] = line.split('\0')
      if (!selector || !hash || subject === undefined) continue
      const indexMatch = selector.match(/^stash@\{(\d+)\}$/)
      if (!indexMatch) continue
      const { branch, message } = parseStashSubject(subject)
      stashes.push({
        ref: selector,
        hash,
        index: Number.parseInt(indexMatch[1], 10),
        branch,
        message,
        createdAt: (Number.parseInt(timestamp ?? '', 10) || 0) * 1000,
      })
    }
  }

  return { repoRoot, stashes, updatedAt: Date.now() }
}

export async function pushGitStash(
  repoRoot: string,
  message: string,
  includeUntracked = true,
): Promise<GitCommandResult> {
  const statusResult = await runGitCommand(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  if (!statusResult.ok) return statusResult
  if (statusResult.stdout.length === 0) {
    return gitRefusal(copy.main.gitStash.noLocalChangesToStash)
  }

  // Stashing makes git forget the merge that the changes belong to.
  const operation = await getGitOperationInProgress(repoRoot)
  if (operation) return gitRefusal(copy.main.gitStash.finishBeforeStashing(operation))

  const args = ['stash', 'push']
  if (includeUntracked) args.push('--include-untracked')
  const trimmedMessage = message.trim()
  if (trimmedMessage) args.push('-m', trimmedMessage)
  return runGitCommand(repoRoot, args)
}

/**
 * Stash indexes are positional and shift whenever the stack changes (another
 * terminal pushing a stash renumbers every entry), so a mutation is only run
 * after re-checking that `stash@{index}` still points at the commit the UI
 * showed. Without this, a stale panel can pop or drop somebody else's stash.
 */
async function resolveStashSelector(
  repoRoot: string,
  index: number,
  expectedHash: string,
): Promise<{ selector: string } | { error: GitCommandResult }> {
  if (!Number.isInteger(index) || index < 0 || !expectedHash.trim()) {
    return { error: gitRefusal(copy.main.gitStash.chooseAStashEntry) }
  }

  const selector = `stash@{${index}}`
  const resolved = await runGitCommand(repoRoot, ['rev-parse', '--verify', '--quiet', selector])
  if (!resolved.ok || resolved.stdout.trim() !== expectedHash.trim()) {
    return {
      error: gitRefusal(copy.main.gitStash.theStashListChangedSince),
    }
  }
  return { selector }
}

/**
 * Puts one entry back and then takes it out of the stash, naming it by its
 * hash throughout. Every worktree of a repository shares one stash, so by the
 * time the changes are back, the entry's position can belong to work that was
 * put aside in another worktree. An entry that did not go back cleanly stays.
 */
export async function restoreGitStash(repoRoot: string, hash: string): Promise<GitCommandResult> {
  const applied = await runGitCommand(repoRoot, ['stash', 'apply', hash])
  if (!applied.ok) return applied
  const entry = (await listGitStashes(repoRoot)).stashes.find((stash) => stash.hash === hash)
  // Something else may have deleted it already, and the changes are back either way.
  if (entry) await runGitCommand(repoRoot, ['stash', 'drop', entry.ref])
  return applied
}

export async function applyGitStash(
  repoRoot: string,
  index: number,
  expectedHash: string,
  pop = false,
): Promise<GitCommandResult> {
  const resolved = await resolveStashSelector(repoRoot, index, expectedHash)
  if ('error' in resolved) return resolved.error

  const hash = expectedHash.trim()
  const result = pop ? await restoreGitStash(repoRoot, hash) : await runGitCommand(repoRoot, ['stash', 'apply', hash])
  if (!result.ok && pop && /conflict/i.test(`${result.stdout}\n${result.stderr}`)) {
    return {
      ...result,
      message: copy.main.gitStash.appliedWithConflicts(result.message),
    }
  }
  return result
}

export async function dropGitStash(repoRoot: string, index: number, expectedHash: string): Promise<GitCommandResult> {
  const resolved = await resolveStashSelector(repoRoot, index, expectedHash)
  if ('error' in resolved) return resolved.error
  return runGitCommand(repoRoot, ['stash', 'drop', resolved.selector])
}
