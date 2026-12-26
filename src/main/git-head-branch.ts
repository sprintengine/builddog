import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { gitRunsInWsl, runGitCommand } from './git-run'

/**
 * Reading which branch HEAD is on.
 *
 * `symbolic-ref --short HEAD` and `rev-parse --abbrev-ref HEAD` shorten the
 * ref only as far as it stays unambiguous, so a branch that shares its name
 * with a tag comes back as `heads/<name>`, and that string is then shown, pushed
 * and compared as though it were the branch. The full ref has no such case:
 * every reader asks for it and strips the prefix itself.
 */

/** `symbolic-ref` names the branch even on an unborn HEAD, and fails on a detached one. */
export const HEAD_BRANCH_REF_ARGS = ['symbolic-ref', '--quiet', 'HEAD'] as const

/** The branch a full HEAD ref names, or null when it names none. */
export function branchNameFromHeadRef(stdout: string | null | undefined): string | null {
  const ref = (stdout ?? '').trim().split(/\r?\n/, 1)[0] ?? ''
  return ref.startsWith('refs/heads/') && ref.length > 'refs/heads/'.length ? ref.slice('refs/heads/'.length) : null
}

/**
 * The branch a HEAD file names: the name on a branch, null when detached, and
 * undefined when the file cannot be read or says something this does not
 * recognise, which sends the caller to git.
 */
export function branchFromHeadFile(content: string | null): string | null | undefined {
  if (content === null) return undefined
  const text = content.trim()
  const ref = text.match(/^ref:\s*refs\/heads\/(.+)$/)
  if (ref) return ref[1] === '.invalid' ? undefined : ref[1]
  if (/^[0-9a-f]{40,64}$/i.test(text)) return null
  return undefined
}

/**
 * The branch of the checkout at `root`, from its HEAD file and without
 * starting git: the sidebar asks for every row, again and again. Answers as
 * `branchFromHeadFile` does. Undefined, too, for a folder inside a checkout, for
 * a repository that WSL's git runs, and for one that keeps its refs in another
 * form (reftable): git is asked about those.
 */
async function branchFromCheckoutFiles(root: string): Promise<string | null | undefined> {
  if (process.env.GIT_DIR || gitRunsInWsl(root)) return undefined
  const read = (path: string) => readFile(path, 'utf8').catch(() => null)
  const dotGit = join(root, '.git')
  const head = await read(join(dotGit, 'HEAD'))
  if (head !== null) return branchFromHeadFile(head)
  // A worktree's or submodule's `.git` is a file that names its git directory.
  const gitDir = /^gitdir:\s*(.+?)\s*$/u.exec((await read(dotGit)) ?? '')?.[1]
  return gitDir ? branchFromHeadFile(await read(join(resolve(root, gitDir), 'HEAD'))) : undefined
}

export type HeadBranch = { branch: string | null; known: boolean }

/** The branch HEAD is on, null when it is on none; `known` is false when nothing could be read. */
export async function readHeadBranch(root: string): Promise<HeadBranch> {
  const branch = await branchFromCheckoutFiles(root)
  if (branch !== undefined) return { branch, known: true }
  const asked = await runGitCommand(root, [...HEAD_BRANCH_REF_ARGS])
  return asked.ok ? { branch: branchNameFromHeadRef(asked.stdout), known: true } : { branch: null, known: false }
}
