import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { readBranchName } from './git-branch-span'
import { branchNameFromHeadRef } from './git-head-branch'
import { copy } from '../shared/copy'
import { pushGitBranch } from './git-branch-actions'
import { getGitBranches, getGitCommitGraph } from './git-read-models'
import { gitSpawnCounter } from './git-run'
import { getGitRowSummary } from './git-status'
import { runGitCommand } from './git-utils'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGitCommand(cwd, args)
  assert.ok(result.ok, result.message ?? result.stderr)
  return result.stdout
}

test('a full HEAD ref names its branch, slashes and all', () => {
  assert.equal(branchNameFromHeadRef('refs/heads/feature/marks\n'), 'feature/marks')
  assert.equal(branchNameFromHeadRef('refs/heads/main'), 'main')
})

test('anything but a branch ref names no branch', () => {
  for (const stdout of ['', '\n', 'refs/heads/', 'HEAD', 'refs/tags/v1', 'heads/main', null, undefined]) {
    assert.equal(branchNameFromHeadRef(stdout), null, String(stdout))
  }
})

test('a branch that shares its name with a tag is read as the branch, not heads/<name>', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'git-head-branch-')))
  roots.push(root)
  await git(root, 'init', '--quiet', '--initial-branch=release')
  await git(root, 'config', 'user.name', 'Developer')
  await git(root, 'config', 'user.email', 'dev@example.com')
  await git(root, 'commit', '--quiet', '--allow-empty', '-m', 'first')
  await git(root, 'tag', 'release')

  assert.equal(await readBranchName(root), 'release')
  assert.equal((await getGitRowSummary(root)).branch, 'release')
  const branches = await getGitBranches(root)
  assert.equal(branches.current, 'release')
  assert.deepEqual(
    branches.branches.map((branch) => branch.name),
    ['release'],
  )
  const graph = await getGitCommitGraph(root)
  assert.deepEqual(
    graph.refs.filter((ref) => ref.type !== 'other').map((ref) => `${ref.type}:${ref.name}`),
    ['head:release', 'tag:release'],
  )
})

test('a detached HEAD is on no branch, and is not listed as one', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'git-head-branch-')))
  roots.push(root)
  await git(root, 'init', '--quiet', '--initial-branch=main')
  await git(
    root,
    '-c',
    'user.name=Developer',
    '-c',
    'user.email=dev@example.com',
    'commit',
    '--quiet',
    '--allow-empty',
    '-m',
    'first',
  )
  await git(root, 'switch', '--quiet', '--detach')

  assert.deepEqual(await getGitBranches(root), {
    current: null,
    unpublished: false,
    branches: [{ name: 'main', current: false, upstream: null }],
    ahead: 0,
    behind: 0,
  })
  assert.equal((await pushGitBranch(root)).message, copy.main.gitBranchActions.cannotPushWhileHEADIs)
})

test('the branch is read without starting git, in a checkout, a worktree, detached and in a folder inside', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'git-head-branch-')))
  roots.push(root)
  await git(root, 'init', '--quiet', '--initial-branch=main')
  await git(root, 'config', 'user.name', 'Developer')
  await git(root, 'config', 'user.email', 'dev@example.com')
  assert.equal(await readBranchName(root), 'main', 'a branch with no commit yet')
  await git(root, 'commit', '--quiet', '--allow-empty', '-m', 'first')
  const linked = join(root, 'linked')
  await git(root, 'worktree', 'add', '--quiet', '-b', 'side/one', linked)
  const detached = join(root, 'detached')
  await git(root, 'worktree', 'add', '--quiet', '--detach', detached)

  const reads = async (cwd: string) => {
    const before = gitSpawnCounter.read
    return { branch: await readBranchName(cwd), started: gitSpawnCounter.read - before }
  }
  assert.deepEqual(await reads(root), { branch: 'main', started: 0 })
  assert.deepEqual(await reads(linked), { branch: 'side/one', started: 0 })
  assert.deepEqual(await reads(detached), { branch: null, started: 0 })

  // What the files do not say, git is asked.
  await mkdir(join(root, 'src'))
  assert.deepEqual(await reads(join(root, 'src')), { branch: 'main', started: 1 })
})
