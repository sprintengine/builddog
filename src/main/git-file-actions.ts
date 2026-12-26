import type { GitCommandResult, GitStatusEntry, GitStatusSnapshot } from './git'
import { getGitStatus } from './git-status'
import { getRelativeGitPath, runGitCommand, toPathspec, toRepoAbsolutePath } from './git-utils'
import { copy } from '../shared/copy'

// Git takes each path as a pathspec, so every renderer-supplied path goes
// through `toPathspec`: a file really called `src/[id].tsx` is a character
// class otherwise, and `restore`/`clean` below would then act on whatever else
// it happened to match rather than on the file the person selected.
function pathspecsFor(repoRoot: string, paths: string[]): string[] {
  return paths.map((path) => toPathspec(getRelativeGitPath(repoRoot, path)))
}

/**
 * One command over the named paths, which go to git on its stdin rather than
 * its command line: a changelist can hold thousands of files, and Windows
 * refuses to start a program whose whole command line is over 32,767
 * characters. NUL-separated, so a name with a newline or a quote is itself.
 */
function runOnPaths(repoRoot: string, args: string[], paths: string[]): Promise<GitCommandResult> {
  return runGitCommand(repoRoot, [...args, '--pathspec-from-file=-', '--pathspec-file-nul'], undefined, {
    stdin: pathspecsFor(repoRoot, paths).join('\0'),
  })
}

// `git clean` cannot read its paths from a file, so they go in batches that
// fit Windows' command line with room for the program and its options.
const CLEAN_BATCH_CHARS = 16_000

async function cleanPaths(repoRoot: string, paths: string[]): Promise<GitCommandResult[]> {
  const results: GitCommandResult[] = []
  let batch: string[] = []
  let chars = 0
  const flush = async () => {
    if (batch.length) results.push(await runGitCommand(repoRoot, ['clean', '-f', '--', ...batch]))
    batch = []
    chars = 0
  }
  for (const spec of pathspecsFor(repoRoot, paths)) {
    if (chars + spec.length > CLEAN_BATCH_CHARS) await flush()
    batch.push(spec)
    // The space between two arguments, and the quotes Windows may put round one.
    chars += spec.length + 3
  }
  await flush()
  return results
}

export async function stageGitPaths(repoRoot: string, paths: string[]): Promise<GitCommandResult> {
  if (!paths.length) return runGitCommand(repoRoot, ['add', '-A'])
  return runOnPaths(repoRoot, ['add'], paths)
}

export async function unstageGitPaths(repoRoot: string, paths: string[]): Promise<GitCommandResult> {
  if (!paths.length) return runGitCommand(repoRoot, ['restore', '--staged', '.'])
  return runOnPaths(repoRoot, ['restore', '--staged'], paths)
}

function uniqueEntries(entries: GitStatusEntry[]): GitStatusEntry[] {
  return [...new Map(entries.map((entry) => [entry.path, entry])).values()]
}

function getSelectedStatusEntries(snapshot: GitStatusSnapshot, paths: string[]): GitStatusEntry[] {
  if (!paths.length) return uniqueEntries(Object.values(snapshot.files))

  return uniqueEntries(
    paths
      .map((path) => snapshot.files[toRepoAbsolutePath(snapshot.repoRoot, path)])
      .filter((entry): entry is GitStatusEntry => Boolean(entry)),
  )
}

function isUntrackedEntry(entry: GitStatusEntry): boolean {
  return entry.status === 'new' && !entry.staged
}

function isStagedAddition(entry: GitStatusEntry): boolean {
  return entry.status === 'new' && entry.staged
}

function entryPaths(entries: GitStatusEntry[]): string[] {
  return entries.map((entry) => entry.path)
}

function combineCommandResults(results: GitCommandResult[], emptyMessage: string): GitCommandResult {
  if (!results.length) {
    return { ok: true, stdout: '', stderr: '', message: emptyMessage }
  }

  const failed = results.find((result) => !result.ok)
  if (failed) return failed

  return {
    ok: true,
    stdout: results
      .map((result) => result.stdout)
      .filter(Boolean)
      .join('\n'),
    stderr: results
      .map((result) => result.stderr)
      .filter(Boolean)
      .join('\n'),
    message: null,
  }
}

export async function revertGitPaths(repoRoot: string, paths: string[]): Promise<GitCommandResult> {
  const snapshot = await getGitStatus(repoRoot)
  const entries = getSelectedStatusEntries(snapshot, paths)
  const trackedEntries = entries.filter((entry) => !isUntrackedEntry(entry) && !isStagedAddition(entry))
  const stagedAdditions = entries.filter(isStagedAddition)
  const untrackedEntries = entries.filter(isUntrackedEntry)
  const results: GitCommandResult[] = []

  if (trackedEntries.length) {
    results.push(await runOnPaths(repoRoot, ['restore', '--staged', '--worktree'], entryPaths(trackedEntries)))
  }

  if (stagedAdditions.length) {
    results.push(await runOnPaths(repoRoot, ['restore', '--staged'], entryPaths(stagedAdditions)))
  }

  results.push(...(await cleanPaths(repoRoot, entryPaths(uniqueEntries([...untrackedEntries, ...stagedAdditions])))))

  return combineCommandResults(results, copy.main.gitFileActions.noFileChangesToRevert)
}
