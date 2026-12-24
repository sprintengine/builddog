import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, test } from 'vitest'

import { runGitCommand } from '../../main/git-run'
import { packWork, unpackWork, type LeftWorktree, type PackedWork } from './transfer-git'

// Two clones of one repository stand in for two machines.

let dir: string
let laptop: string
let desk: string
let count = 0

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGitCommand(cwd, ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', ...args])
  assert.ok(result.ok, `git ${args.join(' ')}: ${result.message ?? result.stderr}`)
  return result.stdout.trimEnd()
}
const there = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  )
const refs = (cwd: string) => git(cwd, 'for-each-ref', '--format=%(refname)', 'refs/builddog')

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'transfer-git-'))
  const origin = join(dir, 'origin.git')
  laptop = join(dir, 'laptop')
  desk = join(dir, 'desk')
  await git(dir, 'init', '--quiet', '--bare', '-b', 'main', origin)
  await git(dir, 'clone', '--quiet', origin, laptop)
  await writeFile(join(laptop, 'a.txt'), 'one\n')
  await writeFile(join(laptop, 'gone.txt'), 'bye\n')
  await writeFile(join(laptop, '.gitignore'), '.env\n')
  await git(laptop, 'add', '-A')
  await git(laptop, 'commit', '--quiet', '-m', 'first')
  await git(laptop, 'push', '--quiet', 'origin', 'HEAD:main')
  await git(dir, 'clone', '--quiet', origin, desk)
  await git(laptop, 'switch', '--quiet', '-c', 'feat/x')
})

async function pack(folder: string): Promise<{ id: string; bundle: string; work: PackedWork }> {
  const id = `t${++count}`
  const bundle = join(dir, `${id}.bundle`)
  return { id, bundle, work: await packWork({ folder, id, outFile: bundle }) }
}
const unpack = (projectFolder: string, packed: Awaited<ReturnType<typeof pack>>, left: LeftWorktree[] = []) =>
  unpackWork({ projectFolder, ...packed, worktreePath: join(dir, `wt-${packed.id}`), left, owner: 'agent-1' })

async function dirty(): Promise<void> {
  await writeFile(join(laptop, 'b.txt'), 'unpushed\n')
  await git(laptop, 'add', 'b.txt')
  await git(laptop, 'commit', '--quiet', '-m', 'unpushed')
  await writeFile(join(laptop, 'a.txt'), 'staged\n')
  await git(laptop, 'add', 'a.txt')
  await writeFile(join(laptop, 'a.txt'), 'unstaged\n')
  await rm(join(laptop, 'gone.txt'))
  await writeFile(join(laptop, 'new.bin'), Buffer.from([0, 1, 2, 255]))
  await writeFile(join(laptop, '.env'), 'SECRET=1\n')
}

test('unpushed commits, staged, unstaged, deleted and new files arrive as they were, on the same branch', async () => {
  await dirty()
  const before = await git(laptop, 'status', '--porcelain')
  const packed = await pack(laptop)
  assert.equal(await git(laptop, 'status', '--porcelain'), before)
  assert.equal(await refs(laptop), '')

  const arrived = await unpack(desk, packed)
  assert.equal(arrived.branch, 'feat/x')
  assert.equal(await git(arrived.path, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feat/x')
  assert.equal(await git(arrived.path, 'rev-parse', 'HEAD'), await git(laptop, 'rev-parse', 'HEAD'))
  assert.equal(await git(arrived.path, 'status', '--porcelain'), before)
  assert.equal(await git(arrived.path, 'show', ':a.txt'), 'staged')
  assert.equal(await readFile(join(arrived.path, 'a.txt'), 'utf8'), 'unstaged\n')
  assert.deepEqual([...(await readFile(join(arrived.path, 'new.bin')))], [0, 1, 2, 255])
  assert.equal(await there(join(arrived.path, '.env')), false)
  assert.equal(await refs(desk), '')
})

test('commits that the other clone has not fetched yet are fetched from the remote', async () => {
  await writeFile(join(laptop, 'pushed.txt'), 'x\n')
  await git(laptop, 'add', '-A')
  await git(laptop, 'commit', '--quiet', '-m', 'pushed')
  await git(laptop, 'push', '--quiet', 'origin', 'feat/x')
  const arrived = await unpack(desk, await pack(laptop))
  assert.equal(await there(join(arrived.path, 'pushed.txt')), true)
})

test('a branch with other commits there refuses the move and is left as it was', async () => {
  await dirty()
  await git(desk, 'switch', '--quiet', '-c', 'feat/x')
  await git(desk, 'commit', '--quiet', '--allow-empty', '-m', 'theirs')
  await git(desk, 'switch', '--quiet', 'main')
  const tip = await git(desk, 'rev-parse', 'feat/x')
  const packed = await pack(laptop)
  await assert.rejects(unpack(desk, packed), /other commits/u)
  assert.equal(await git(desk, 'rev-parse', 'feat/x'), tip)
  assert.equal(await there(join(dir, `wt-${packed.id}`)), false)
  assert.equal(await refs(desk), '')
})

test('a branch that is checked out there stays there, and the work arrives on no branch', async () => {
  await git(desk, 'switch', '--quiet', '-c', 'feat/x')
  await dirty()
  const arrived = await unpack(desk, await pack(laptop))
  assert.equal(arrived.branch, null)
  assert.equal(await git(arrived.path, 'rev-parse', 'HEAD'), await git(laptop, 'rev-parse', 'HEAD'))
  assert.equal(await git(desk, 'status', '--porcelain'), '')
})

test('undo takes the worktree and the branch back out', async () => {
  await dirty()
  const arrived = await unpack(desk, await pack(laptop))
  await arrived.undo()
  assert.equal(await there(arrived.path), false)
  assert.equal(await git(desk, 'branch', '--list', 'feat/x'), '')
})

test('work that comes back takes up the worktree it left, when that is as it was left', async () => {
  await dirty()
  const out = await pack(laptop)
  const away = await unpack(desk, out)
  await git(away.path, 'add', '-A')
  await git(away.path, 'commit', '--quiet', '-m', 'done there')
  await rm(join(away.path, 'new.bin'))
  await writeFile(join(away.path, 'more.txt'), 'more\n')
  const left = { path: laptop, branch: out.work.branch, tip: out.work.tip, tree: out.work.tree }
  const status = await git(away.path, 'status', '--porcelain')

  const back = await unpack(laptop, await pack(away.path), [left])
  assert.equal(back.reused, true)
  assert.equal(back.path, laptop)
  assert.equal(await git(laptop, 'status', '--porcelain'), status)
  assert.equal(await git(laptop, 'rev-parse', 'feat/x'), await git(away.path, 'rev-parse', 'HEAD'))
  assert.equal(await there(join(laptop, 'new.bin')), false)
  assert.equal(await readFile(join(laptop, '.env'), 'utf8'), 'SECRET=1\n')

  await back.undo()
  assert.equal(await git(laptop, 'rev-parse', 'HEAD'), out.work.tip)
  assert.equal(await git(laptop, 'show', ':a.txt'), 'staged')
  assert.equal(await readFile(join(laptop, 'a.txt'), 'utf8'), 'unstaged\n')
  assert.equal(await there(join(laptop, 'more.txt')), false)
})

test('a worktree that changed since the chat left it is never written over', async () => {
  await dirty()
  const out = await pack(laptop)
  const away = await unpack(desk, out)
  await writeFile(join(laptop, 'mine.txt'), 'mine\n')
  const left = { path: laptop, branch: out.work.branch, tip: out.work.tip, tree: out.work.tree }
  const back = await unpack(laptop, await pack(away.path), [left])
  assert.equal(back.reused, false)
  assert.equal(back.branch, null)
  assert.equal(await readFile(join(laptop, 'mine.txt'), 'utf8'), 'mine\n')
})

test('a file that only this machine ignores is never written over by one that comes back', async () => {
  await dirty()
  const out = await pack(laptop)
  const away = await unpack(desk, out)
  await writeFile(join(laptop, '.git', 'info', 'exclude'), 'notes\n')
  const left = { path: laptop, branch: out.work.branch, tip: out.work.tip, tree: out.work.tree }
  await writeFile(join(laptop, 'notes'), 'mine\n')
  await mkdir(join(away.path, 'notes'))
  await writeFile(join(away.path, 'notes', 'one.md'), 'theirs\n')
  const back = await unpack(laptop, await pack(away.path), [left])
  assert.equal(back.reused, false)
  assert.equal(await readFile(join(laptop, 'notes'), 'utf8'), 'mine\n')
  assert.equal(await readFile(join(back.path, 'notes', 'one.md'), 'utf8'), 'theirs\n')
})

test('work whose branch was taken on the other machine comes back to the branch that it left', async () => {
  await git(desk, 'switch', '--quiet', '-c', 'feat/x')
  const out = await pack(laptop)
  const away = await unpack(desk, out)
  assert.equal(away.branch, null)
  await writeFile(join(away.path, 'more.txt'), 'more\n')
  await git(away.path, 'add', '-A')
  await git(away.path, 'commit', '--quiet', '-m', 'done there')
  const left = { path: laptop, branch: out.work.branch, tip: out.work.tip, tree: out.work.tree }
  const back = await unpack(laptop, await pack(away.path), [left])
  assert.deepEqual([back.reused, back.branch], [true, 'feat/x'])
  assert.equal(await git(laptop, 'rev-parse', 'feat/x'), await git(away.path, 'rev-parse', 'HEAD'))
  assert.equal(await git(laptop, 'status', '--porcelain'), '')
})

test('a merge under way and a Git LFS file that is not pushed refuse the move', async () => {
  await writeFile(join(laptop, '.gitattributes'), '*.psd filter=lfs\n')
  await writeFile(join(laptop, 'big.psd'), 'x\n')
  await assert.rejects(pack(laptop), /big\.psd/u)
  await rm(join(laptop, 'big.psd'))
  await writeFile(join(laptop, '.git', 'MERGE_HEAD'), `${await git(laptop, 'rev-parse', 'HEAD')}\n`)
  await assert.rejects(pack(laptop), /merge or rebase/u)
})
