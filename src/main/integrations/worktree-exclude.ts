// Excluding files from ONE linked worktree's git, and nothing else's.
//
// A connector run's worktree gets a generated `.mcp.json` and
// `.codex/config.toml`, which must never show up in that run's `git status`.
// The obvious home for that — `info/exclude` — is shared: git reads the
// repository's common `info/exclude` for every worktree and ignores one in a
// linked worktree's private git directory (measured against git 2.50). Lines
// written there hid a person's own untracked `.mcp.json` in their main
// checkout, and every other worktree of the repository, for as long as the
// repository existed.
//
// What git does read per worktree is its `config.worktree`, once the
// repository has `extensions.worktreeConfig` on. So the worktree gets its own
// `core.excludesFile`, pointing at a file in its own private git directory.
// That setting REPLACES the person's global excludes file for this worktree,
// so the file carries a copy of it beneath our lines; the copy is taken when
// the worktree is set up, which is also when a connector run starts.
//
// `extensions.worktreeConfig` is a repository-wide switch. Turning it on
// changes nothing by itself (no `config.worktree` exists until something writes
// one), git has understood it since 2.20, and it is recorded in the ledger
// together with whether this app was the one to turn it on, so the removal can
// turn it back off when nothing else uses it.

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

import { writeFileAtomically } from '../config-file-write'
import type { GitCommandResult } from '../git'
import { runGitCommand } from '../git-utils'
import { hostIdForPath, recordIntegrationWrite } from './ledger'
import { copy } from '../../shared/copy'

type RunGit = (cwd: string, args: string[]) => Promise<GitCommandResult>

/** The file name, inside the worktree's private git directory. */
export const WORKTREE_EXCLUDE_FILE = 'sprintengine-exclude'
// not-copy: The marker line is found again by code that reads the exclude file.
export const WORKTREE_EXCLUDE_START = '# >>> sprintengine worktree excludes'
// not-copy: The marker line is found again by code that reads the exclude file.
export const WORKTREE_EXCLUDE_END = '# <<< sprintengine worktree excludes'
// not-copy: The prefix is found again by code that reads the exclude file.
const INHERITED_PREFIX = '# inherited from: '

async function gitOut(runGit: RunGit, cwd: string, args: string[]): Promise<string | null> {
  const result = await runGit(cwd, args)
  return result.ok ? result.stdout.trim() : null
}

function absoluteFrom(cwd: string, path: string): string {
  return isAbsolute(path) ? path : resolve(cwd, path)
}

function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

/** Git's default global excludes file when `core.excludesFile` is unset. */
function defaultGlobalExcludes(env: NodeJS.ProcessEnv = process.env): string {
  const xdg = env.XDG_CONFIG_HOME?.trim()
  return join(xdg ? xdg : join(homedir(), '.config'), 'git', 'ignore')
}

export function renderWorktreeExcludeFile(
  entries: readonly string[],
  inherited: { path: string; text: string } | null,
): string {
  // not-copy: These are comment lines in a git exclude file inside the worktree's private git directory, which git reads and no window shows.
  const lines = [
    WORKTREE_EXCLUDE_START,
    '# Written by BuildDog for this worktree only (its config.worktree names this',
    '# file as core.excludesFile). Removing the worktree removes it.',
    ...entries,
    WORKTREE_EXCLUDE_END,
  ]
  if (inherited) {
    lines.push(`${INHERITED_PREFIX}${inherited.path}`, inherited.text.replace(/\n+$/u, ''))
  }
  return `${lines.join('\n')}\n`
}

function readInheritedPath(text: string): string | null {
  const line = text.split('\n').find((candidate) => candidate.startsWith(INHERITED_PREFIX))
  return line ? line.slice(INHERITED_PREFIX.length) : null
}

export type WorktreeExcludeResult =
  { scope: 'worktree'; file: string; enabledWorktreeConfig: boolean } | { scope: 'shared'; file: string }

/**
 * The entries in our marked block of `text`, in order; none when it has no
 * block. Comment lines inside the block are ours too, and are not entries.
 */
function markedEntries(text: string): string[] {
  const start = text.indexOf(WORKTREE_EXCLUDE_START)
  if (start < 0) return []
  const end = text.indexOf(WORKTREE_EXCLUDE_END, start)
  if (end < 0) return []
  return text
    .slice(start + WORKTREE_EXCLUDE_START.length, end)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
}

/** `held` with each of `adding` it does not have yet appended, in order. */
function unionEntries(held: readonly string[], adding: readonly string[]): string[] {
  return [...new Set([...held, ...adding])]
}

/**
 * Keep `entries` out of one worktree's git, beside whatever this app already
 * keeps out of it. Different callers exclude different files, and neither may
 * drop the other's entries. A linked worktree gets its own
 * excludes file as above. The main worktree has no private directory to give
 * it, so its entries go into the shared `info/exclude` between markers the
 * removal can find — the one case where shared and own are the same thing.
 *
 * Throws when git fails; callers treat it as best-effort.
 */
export async function excludeFromWorktree(
  worktreePath: string,
  entries: readonly string[],
  runGit: RunGit = runGitCommand,
): Promise<WorktreeExcludeResult> {
  const gitDirRaw = await gitOut(runGit, worktreePath, ['rev-parse', '--absolute-git-dir'])
  const commonRaw = await gitOut(runGit, worktreePath, ['rev-parse', '--git-common-dir'])
  if (!gitDirRaw || !commonRaw) throw new Error(copy.main.integrations.worktreeExclude.gitCouldNotResolveThe)
  const gitDir = resolve(gitDirRaw)
  const commonDir = resolve(absoluteFrom(worktreePath, commonRaw))
  const sharedExclude = join(commonDir, 'info', 'exclude')

  if (gitDir === commonDir) {
    const shared = (await readFile(sharedExclude, 'utf8').catch(() => null)) ?? ''
    await writeMarkedSharedExcludes(sharedExclude, unionEntries(markedEntries(shared), entries))
    recordIntegrationWrite({
      kind: 'git-exclude',
      path: sharedExclude,
      marker: WORKTREE_EXCLUDE_START,
      hostId: hostIdForPath(worktreePath),
      repo: worktreePath,
    })
    return { scope: 'shared', file: sharedExclude }
  }

  const file = join(gitDir, WORKTREE_EXCLUDE_FILE)
  const enabled = (await gitOut(runGit, worktreePath, ['config', '--get', 'extensions.worktreeConfig'])) === 'true'
  if (!enabled) {
    const set = await runGit(worktreePath, ['config', 'extensions.worktreeConfig', 'true'])
    if (!set.ok) throw new Error(set.message ?? copy.main.integrations.worktreeExclude.gitCouldNotTurnOn)
  }

  // The excludes file the worktree would read without us: remembered from our
  // own file on a repeat, read from git's configuration the first time.
  const existing = await readFile(file, 'utf8').catch(() => null)
  let inheritedPath = existing ? readInheritedPath(existing) : null
  if (inheritedPath === null) {
    const configured = await gitOut(runGit, worktreePath, ['config', '--get', 'core.excludesFile'])
    inheritedPath =
      configured && resolve(expandHome(configured)) !== file ? expandHome(configured) : defaultGlobalExcludes()
  }
  const inheritedText =
    inheritedPath && existsSync(inheritedPath) ? await readFile(inheritedPath, 'utf8').catch(() => null) : null
  await writeFileAtomically(
    file,
    renderWorktreeExcludeFile(
      unionEntries(existing ? markedEntries(existing) : [], entries),
      inheritedText === null ? null : { path: inheritedPath, text: inheritedText },
    ),
  )
  const setFile = await runGit(worktreePath, ['config', '--worktree', 'core.excludesFile', file.split('\\').join('/')])
  if (!setFile.ok) throw new Error(setFile.message ?? copy.main.integrations.worktreeExclude.gitCouldNotSetThe)

  recordIntegrationWrite({
    kind: 'git-exclude',
    path: file,
    marker: 'owned',
    hostId: hostIdForPath(worktreePath),
    repo: worktreePath,
    createdFile: true,
    detail: { worktree: worktreePath, commonDir, enabledWorktreeConfig: !enabled },
  })
  return { scope: 'worktree', file, enabledWorktreeConfig: !enabled }
}

async function writeMarkedSharedExcludes(path: string, entries: readonly string[]): Promise<void> {
  const text = (await readFile(path, 'utf8').catch(() => null)) ?? ''
  const block = [WORKTREE_EXCLUDE_START, ...entries, WORKTREE_EXCLUDE_END].join('\n')
  const without = removeMarkedBlock(text)
  const base = without.replace(/\n*$/u, '')
  await writeFileAtomically(path, `${base}${base ? '\n' : ''}${block}\n`)
}

/** `text` without our marked block, byte for byte otherwise. */
export function removeMarkedBlock(text: string): string {
  const start = text.indexOf(WORKTREE_EXCLUDE_START)
  if (start < 0) return text
  const endMarker = text.indexOf(WORKTREE_EXCLUDE_END, start)
  if (endMarker < 0) return text
  let end = endMarker + WORKTREE_EXCLUDE_END.length
  if (text[end] === '\n') end += 1
  return text.slice(0, start) + text.slice(end)
}
