import { lstat, mkdir, realpath, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { hiddenEditPaths, ignoredPathsAtRisk } from '../../main/agent-worktree-keep-checks'
import { lockAgentWorktree } from '../../main/agent-worktree-lock'
import { ConversationCheckpoints } from '../../main/conversation-checkpoints'
import { seedWorktreeIncludedFiles } from '../../main/git'
import { GIT_NETWORK_TIMEOUT_MS, runGitCommand } from '../../main/git-run'
import { withWorktreeRegistryLock } from '../../main/worktree-registry-lock'
import { copy } from '../../shared/copy'
import { comparablePath } from '../../shared/host-paths'

// A chat's code, carried to another machine as one git bundle.
//
// The bundle holds real commits rather than a patch: the commits that no
// remote has, then one commit of what is staged, then one of the whole work
// tree with its new files. So nothing has to be merged where it arrives, a
// binary file or a deleted one travels like any other, and the work comes back
// staged and unstaged as it was. Ignored files stay behind, as git leaves them.
//
// Neither side's own work is ever written over. Packing writes only loose
// objects and refs under TRANSFER_REFS, which go again. Unpacking makes a
// worktree of its own, and moves a branch only forward. The one worktree that
// it changes in place is the one that the same chat left, and only while it
// still holds exactly what the chat left in it. The one that it removes is the
// one that an earlier try of the same move made, and only while that still
// holds exactly what arrived.

/** The most that one bundle may weigh. Past it, pushing the branch is the way. */
export const MAX_TRANSFER_BUNDLE_BYTES = 50 * 1024 * 1024

const TRANSFER_REFS = 'refs/builddog/transfer/'
/** No hook of either repository runs for a transfer: the work is not being committed or checked out by a person. */
const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false']
const LONG_PATHS = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : []
const IDENTITY = {
  GIT_AUTHOR_NAME: 'BuildDog',
  GIT_AUTHOR_EMAIL: 'studio@example.com',
  GIT_COMMITTER_NAME: 'BuildDog',
  GIT_COMMITTER_EMAIL: 'studio@example.com',
}

const words = () => copy.server.chatTransfer

/** A refusal in words for the person who asked for the move. */
export class ChatTransferError extends Error {}

/** What a bundle holds, as the machine that unpacks it needs to know it. */
export type PackedWork = {
  /** The branch the work is on; null for a checkout on no branch. */
  branch: string | null
  /** The last commit of the branch. */
  tip: string
  /** The commit whose tree is the work tree as it stood. */
  snapshot: string
  /** The tree of that commit: what the folder held when the chat left it. */
  tree: string
}

/** A worktree that a chat left here, with what it held then. */
export type LeftWorktree = { path: string; branch: string | null; tip: string; tree: string }

export type UnpackedWork = {
  path: string
  branch: string | null
  /** The chat's old worktree was taken up again rather than a new one made. */
  reused: boolean
  /** Take everything back that unpacking did, for a caller that fails after it. */
  undo: () => Promise<void>
}

async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const result = await runGitCommand(cwd, [...QUIET, ...LONG_PATHS, ...args], env)
  if (!result.ok) throw new ChatTransferError(words().gitFailed(result.message || result.stderr))
  return result.stdout.trim()
}

async function tried(cwd: string, args: string[]): Promise<string | null> {
  const result = await runGitCommand(cwd, [...QUIET, ...LONG_PATHS, ...args])
  return result.ok ? result.stdout.trim() : null
}

const refsOf = (id: string) => `${TRANSFER_REFS}${id}`

/** The remote whose commits the other machine is taken to have: `origin`, else the first. */
async function baseRemote(root: string): Promise<string | null> {
  const remotes = (await git(root, ['remote'])).split(/\r?\n/).filter(Boolean)
  return remotes.includes('origin') ? 'origin' : (remotes[0] ?? null)
}

/** Whether the folder is in a git work tree that has a commit, which a bundle needs. */
export async function canPackWork(folder: string): Promise<boolean> {
  return (await tried(folder, ['rev-parse', '--verify', '--quiet', 'HEAD'])) !== null
}

/** A merge or a rebase under way is state that a bundle does not carry. */
async function requireNoOperation(root: string): Promise<void> {
  for (const name of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']) {
    const path = await git(root, ['rev-parse', '--path-format=absolute', '--git-path', name])
    const there = await stat(path).then(
      () => true,
      () => false,
    )
    if (there) throw new ChatTransferError(words().finishTheMerge)
  }
}

/** Work inside a nested repository is not in the bundle, so it must be pushed before the chat can go. */
async function requireSettledNested(root: string, tree: string): Promise<void> {
  const entries = (await git(root, ['ls-tree', '-r', '-z', tree])).split('\0')
  for (const entry of entries) {
    if (!entry.startsWith('160000 ')) continue
    const path = entry.slice(entry.indexOf('\t') + 1)
    const nested = join(root, path)
    // One that was never checked out has nothing of its own to lose.
    const inside = await tried(nested, ['rev-parse', '--show-toplevel'])
    if (inside === null || comparablePath(inside) === comparablePath(root)) continue
    const status = await git(nested, ['status', '--porcelain'])
    const unpushed = await git(nested, ['rev-list', '--max-count=1', 'HEAD', '--not', '--remotes'])
    if (status || unpushed) throw new ChatTransferError(words().nestedRepositoryHasWork(path))
  }
}

/** A Git LFS file's content is not in git, so one that no remote has cannot travel in a bundle. */
async function requireNoUnpushedLfs(root: string, tip: string, tree: string, remote: string | null): Promise<void> {
  const uncommitted = await git(root, ['diff-tree', '-r', '-z', '--name-only', '--diff-filter=d', tip, tree])
  const unpushed = remote
    ? await git(root, ['log', '-z', '--name-only', '--format=', '--diff-filter=d', tip, '--not', `--remotes=${remote}`])
    : ''
  const paths = [...new Set(`${uncommitted}\0${unpushed}`.split('\0').map((path) => path.trim()))].filter(Boolean)
  if (!paths.length) return
  const answered = await runGitCommand(root, ['check-attr', '-z', '--stdin', 'filter'], undefined, {
    stdin: `${paths.join('\0')}\0`,
  })
  const fields = answered.stdout.split('\0')
  for (let at = 0; at + 2 < fields.length; at += 3)
    if (fields[at + 2] === 'lfs') throw new ChatTransferError(words().pushLargeFiles(fields[at] ?? ''))
}

/**
 * Write a folder's work into `outFile` as a bundle. The folder is only read:
 * its staging, its files and its branch are as they were.
 */
export async function packWork(input: {
  folder: string
  id: string
  outFile: string
}): Promise<PackedWork & { root: string }> {
  if (!(await canPackWork(input.folder))) throw new ChatTransferError(words().needsGit)
  const taken = await new ConversationCheckpoints().workTree(input.folder)
  if (!taken.ok) throw new ChatTransferError(taken.message)
  const { root, tree } = taken
  await requireNoOperation(root)
  await requireSettledNested(root, tree)
  const tip = await git(root, ['rev-parse', 'HEAD'])
  const branch = await tried(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const remote = await baseRemote(root)
  await requireNoUnpushedLfs(root, tip, tree, remote)
  const stagedTree = await git(root, ['write-tree'])
  // not-copy: the message of two commits that live only while a chat moves, and that no branch keeps.
  const message = `BuildDog transfer ${input.id}`
  const staged = await git(root, ['commit-tree', stagedTree, '-p', tip, '-m', message], IDENTITY)
  const snapshot = await git(root, ['commit-tree', tree, '-p', staged, '-m', message], IDENTITY)
  const ref = refsOf(input.id)
  await git(root, ['update-ref', ref, snapshot])
  try {
    await git(root, ['bundle', 'create', input.outFile, ref, ...(remote ? ['--not', `--remotes=${remote}`] : [])])
  } finally {
    await tried(root, ['update-ref', '-d', ref])
  }
  if ((await stat(input.outFile)).size > MAX_TRANSFER_BUNDLE_BYTES) throw new ChatTransferError(words().tooMuchWork)
  return { branch, tip, snapshot, tree, root }
}

type Undo = Array<() => Promise<unknown>>

async function undoAll(undo: Undo): Promise<void> {
  for (const step of undo.splice(0).reverse()) await step().catch(() => undefined)
}

/** The bundle builds on commits that the sender's remote has: fetched here when this clone lacks them. */
async function requireBase(root: string, bundle: string): Promise<void> {
  const verified = async () => (await tried(root, ['bundle', 'verify', '--quiet', bundle])) !== null
  if (await verified()) return
  const remotes = (await git(root, ['remote'])).split(/\r?\n/).filter(Boolean)
  for (const remote of remotes.sort((a, b) => Number(b === 'origin') - Number(a === 'origin'))) {
    await runGitCommand(root, [...QUIET, 'fetch', '--quiet', '--no-recurse-submodules', remote], undefined, {
      timeoutMs: GIT_NETWORK_TIMEOUT_MS,
    })
    if (await verified()) return
  }
  throw new ChatTransferError(words().missingCommits)
}

/** Where each branch of the repository is checked out, by the branch's full ref. */
async function checkedOut(root: string): Promise<Map<string, string>> {
  const listed = await git(root, ['worktree', 'list', '--porcelain'])
  const branches = new Map<string, string>()
  let path = ''
  for (const line of listed.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) path = line.slice('worktree '.length)
    else if (line.startsWith('branch ')) branches.set(line.slice('branch '.length), path)
  }
  return branches
}

/**
 * Whether files that came back would land on something that git does not
 * follow in the folder: a file that it ignores there and not on the other
 * machine. Git writes over an ignored file without a word.
 */
async function landsOnIgnored(folder: string, from: string, to: string): Promise<boolean> {
  const added = await git(folder, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', '--diff-filter=A', from, to])
  const seen = new Map<string, Promise<boolean>>()
  /** Something is there that is not a folder that the file goes into. */
  const inTheWay = (path: string, isFile: boolean) => {
    let known = seen.get(path)
    if (!known) {
      known = lstat(join(folder, path)).then(
        (found) => isFile || !found.isDirectory(),
        () => false,
      )
      seen.set(path, known)
    }
    return known
  }
  for (const path of added.split('\0').filter(Boolean)) {
    const parts = path.split('/')
    for (let depth = 1; depth <= parts.length; depth++)
      if (await inTheWay(parts.slice(0, depth).join('/'), depth === parts.length)) return true
  }
  return false
}

/**
 * Bring the worktree that the chat left up to the work that came back, or say
 * that it cannot be: it is gone, on another branch, or has changed since. It
 * is compared with what the chat left in it, so nothing a person did there
 * since is ever written over.
 */
async function takeUpAgain(
  left: LeftWorktree,
  work: PackedWork & { stagedTree: string },
  undo: Undo,
): Promise<boolean> {
  const { path } = left
  // Work that arrived on no branch, because its branch was taken there, comes back to the branch that it left.
  if (work.branch !== null && left.branch !== work.branch) return false
  if ((await tried(path, ['rev-parse', 'HEAD'])) !== left.tip) return false
  if ((await tried(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'])) !== left.branch) return false
  if ((await tried(path, ['merge-base', '--is-ancestor', left.tip, work.tip])) === null) return false
  const now = await new ConversationCheckpoints().workTree(path)
  if (
    !now.ok ||
    now.tree !== left.tree ||
    comparablePath(await realpath(now.root)) !== comparablePath(await realpath(path))
  )
    return false
  if (await landsOnIgnored(path, left.tree, work.tree)) return false
  const stagedBefore = await tried(path, ['write-tree'])
  if (stagedBefore === null) return false
  const index = async (tree: string) => {
    await git(path, ['read-tree', tree])
    await tried(path, ['update-index', '-q', '--refresh'])
  }
  undo.push(() => index(stagedBefore))
  // The index is first made to say what the folder holds, new files included,
  // so that git moves the folder from the one tree to the other as a checkout does.
  await index(left.tree)
  await git(path, ['read-tree', '-m', '-u', left.tree, work.tree])
  undo.push(async () => {
    await index(work.tree)
    await git(path, ['read-tree', '-m', '-u', work.tree, left.tree])
  })
  const head = left.branch ? [`refs/heads/${left.branch}`] : ['--no-deref', 'HEAD']
  await git(path, ['update-ref', ...head, work.tip, left.tip])
  undo.push(() => git(path, ['update-ref', ...head, left.tip, work.tip]))
  await index(work.stagedTree)
  return true
}

/**
 * Whether a worktree that an earlier try of this move made still holds exactly
 * what arrived and nothing else, so that removing it loses nothing. A file that
 * git ignores counts as something else, a log or a build too: somebody has
 * worked there. So does whatever cannot be read.
 */
async function holdsOnlyWhatArrived(
  root: string,
  path: string,
  work: PackedWork & { stagedTree: string },
): Promise<boolean> {
  try {
    if ((await git(path, ['rev-parse', 'HEAD'])) !== work.tip) return false
    if ((await git(path, ['write-tree'])) !== work.stagedTree) return false
    const now = await new ConversationCheckpoints().workTree(path)
    if (!now.ok || now.tree !== work.tree) return false
    // A folder that is no worktree of its own answers for the repository around it.
    if (comparablePath(await realpath(now.root)) !== comparablePath(await realpath(path))) return false
    // Git says of a nested repository only which commit it is on, not what else is in it.
    if ((await git(path, ['ls-tree', '-r', now.tree])).split('\n').some((entry) => entry.startsWith('160000 ')))
      return false
    const hidden = await hiddenEditPaths(path, runGitCommand)
    if (!hidden.ok || hidden.paths.length) return false
    const ignored = await ignoredPathsAtRisk(root, path, runGitCommand, { anything: true })
    return ignored.ok && ignored.paths.length === 0
  } catch {
    return false
  }
}

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  )

/**
 * Where the work goes: `wanted`, or a folder beside it when something is there
 * that has to stay. What an earlier try of this move left there is taken away
 * first, when nobody uses it and it holds only what arrived.
 */
async function freePath(
  root: string,
  wanted: string,
  work: PackedWork & { stagedTree: string },
  hold: HoldFolder,
): Promise<string> {
  if (await exists(wanted)) {
    const held = await hold(wanted).catch(() => null)
    try {
      if (held && (await holdsOnlyWhatArrived(root, wanted, work)))
        await withWorktreeRegistryLock(root, async () => {
          await tried(root, ['worktree', 'unlock', wanted])
          await tried(root, ['worktree', 'remove', '--force', wanted])
        })
    } finally {
      held?.release()
    }
  }
  let path = wanted
  for (let next = 2; await exists(path); next++) path = `${wanted}-${next}`
  return path
}

/** Keep everyone else out of a folder that nobody uses, or null when a chat, an agent or a terminal has it. */
export type HoldFolder = (path: string) => Promise<{ release(): void } | null>

/**
 * Unpack a bundle in the repository of `projectFolder`: the chat's old worktree
 * when it is as the chat left it, else a new one at `worktreePath` on the same
 * branch. A branch that is checked out elsewhere here stays with that
 * checkout, and the work arrives on no branch. One with commits that the work
 * lacks refuses the move. When something that has to stay is at
 * `worktreePath`, the work goes to a folder beside it. Whatever a failure left
 * is taken back.
 */
export async function unpackWork(input: {
  projectFolder: string
  id: string
  bundle: string
  work: PackedWork
  worktreePath: string
  left: readonly LeftWorktree[]
  /** The agent whose worktree it is, named on its lock. */
  owner: string
  holdFolder: HoldFolder
}): Promise<UnpackedWork> {
  const { work } = input
  const listed = await tried(input.projectFolder, ['worktree', 'list', '--porcelain'])
  const root = listed?.split(/\r?\n/)[0]?.replace(/^worktree /u, '')
  if (!root) throw new ChatTransferError(words().needsGit)
  // A branch name comes off the wire, and git reads some as options.
  if (work.branch !== null && (await tried(root, ['check-ref-format', `refs/heads/${work.branch}`])) === null)
    throw new ChatTransferError(words().unreadable)
  const undo: Undo = []
  const ref = refsOf(input.id)
  await requireBase(root, input.bundle)
  try {
    await git(root, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', input.bundle, `+${ref}:${ref}`])
    const commits = (await git(root, ['rev-parse', ref, `${ref}^{tree}`, `${ref}^^{tree}`, `${ref}^^`])).split(/\r?\n/)
    const [snapshot, tree, stagedTree, tip] = commits
    if (snapshot !== work.snapshot || tree !== work.tree || tip !== work.tip || !stagedTree)
      throw new ChatTransferError(words().unreadable)
    const here = { ...work, stagedTree }
    for (const left of input.left) {
      if (await takeUpAgain(left, here, undo))
        return {
          path: left.path,
          branch: left.branch,
          reused: true,
          undo: () => undoAll(undo),
        }
      await undoAll(undo)
    }
    const worktreePath = await freePath(root, input.worktreePath, here, input.holdFolder)
    const branch = await withWorktreeRegistryLock(root, async () => {
      let target = work.branch
      if (target !== null) {
        const full = `refs/heads/${target}`
        const before = await tried(root, ['rev-parse', '--verify', '--quiet', full])
        if ((await checkedOut(root)).has(full)) target = null
        else if (before !== work.tip) {
          if (before !== null && (await tried(root, ['merge-base', '--is-ancestor', before, work.tip])) === null)
            throw new ChatTransferError(words().branchDiverged(work.branch!))
          // Named with what it held, so a commit made meanwhile fails the move rather than being lost.
          await git(root, ['update-ref', full, work.tip, before ?? ''])
          undo.push(() =>
            before === null
              ? git(root, ['update-ref', '-d', full, work.tip])
              : git(root, ['update-ref', full, before, work.tip]),
          )
        }
      }
      await mkdir(dirname(worktreePath), { recursive: true })
      undo.push(async () => {
        await tried(root, ['worktree', 'unlock', worktreePath])
        await git(root, ['worktree', 'remove', '--force', worktreePath])
      })
      const at = target === null ? ['--detach', worktreePath, work.tip] : [worktreePath, target]
      await git(root, ['worktree', 'add', '--quiet', '--no-checkout', ...at])
      return target
    })
    await lockAgentWorktree(root, worktreePath, input.owner)
    // This machine's own setup files first, so that a file which the work
    // brings wins over a copy of the same name.
    await seedWorktreeIncludedFiles(root, worktreePath).catch(() => undefined)
    await git(worktreePath, ['read-tree', '--reset', '-u', tree])
    await git(worktreePath, ['read-tree', stagedTree])
    await tried(worktreePath, ['update-index', '-q', '--refresh'])
    if ((await tried(worktreePath, ['cat-file', '-e', `${tree}:.gitmodules`])) !== null)
      await runGitCommand(worktreePath, ['submodule', 'update', '--init', '--recursive'], undefined, {
        timeoutMs: GIT_NETWORK_TIMEOUT_MS,
      })
    return {
      path: await realpath(worktreePath),
      branch,
      reused: false,
      undo: () => withWorktreeRegistryLock(root, () => undoAll(undo)),
    }
  } catch (error) {
    await undoAll(undo)
    throw error
  } finally {
    await tried(root, ['update-ref', '-d', ref])
  }
}
