import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { cloneTree } from './clone-tree'
import { removeTree, TREE_FS_CONCURRENCY } from './tree-fs'

let scratch = ''

afterEach(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true })
  scratch = ''
})

test('files, folders and symlinks are copied', async () => {
  scratch = await mkdtemp(join(tmpdir(), 'builddog-clone-tree-'))
  const source = join(scratch, 'src')
  await mkdir(join(source, 'nested'), { recursive: true })
  await writeFile(join(source, 'nested', 'a.txt'), 'a\n')
  await symlink('nested/a.txt', join(source, 'link'))
  await cloneTree(source, join(scratch, 'dst'))
  assert.equal(await readFile(join(scratch, 'dst', 'nested', 'a.txt'), 'utf8'), 'a\n')
  assert.equal(await readlink(join(scratch, 'dst', 'link')), 'nested/a.txt')
})

// A FIFO opened for copying blocks until a writer appears, which never happens:
// the clone used to hang for good and pin a threadpool thread.
test.skipIf(process.platform === 'win32')('a FIFO is skipped rather than waited on', async () => {
  scratch = await mkdtemp(join(tmpdir(), 'builddog-clone-tree-'))
  const source = join(scratch, 'src')
  await mkdir(source, { recursive: true })
  await writeFile(join(source, 'kept.txt'), 'kept\n')
  execFileSync('mkfifo', [join(source, 'pipe')])

  const outcome = await Promise.race([
    cloneTree(source, join(scratch, 'dst')).then(() => 'done'),
    new Promise<string>((resolve) => setTimeout(() => resolve('hung'), 3000).unref()),
  ])
  assert.equal(outcome, 'done')
  assert.equal(await readFile(join(scratch, 'dst', 'kept.txt'), 'utf8'), 'kept\n')
  await assert.rejects(lstat(join(scratch, 'dst', 'pipe')), { code: 'ENOENT' })
})

test('a copy of many folders leaves a file thread for the rest of the app', async () => {
  scratch = await mkdtemp(join(tmpdir(), 'builddog-clone-tree-'))
  const source = join(scratch, 'src')
  for (let folder = 0; folder < 20; folder += 1) {
    await mkdir(join(source, `f${folder}`), { recursive: true })
    for (let file = 0; file < 5; file += 1) await writeFile(join(source, `f${folder}`, `${file}`), 'x')
  }
  let running = 0
  let most = 0
  const copy = async (): Promise<void> => {
    running += 1
    most = Math.max(most, running)
    await new Promise((resolve) => setTimeout(resolve, 1))
    running -= 1
  }
  // Two at once, as two worktrees made together are.
  await Promise.all([
    cloneTree(source, join(scratch, 'one'), { copy }),
    cloneTree(source, join(scratch, 'two'), { copy }),
  ])
  assert.equal(most, TREE_FS_CONCURRENCY)
})

test('a tree is deleted, and what a link in it points at is kept', async () => {
  scratch = await mkdtemp(join(tmpdir(), 'builddog-clone-tree-'))
  await mkdir(join(scratch, 'kept'))
  await writeFile(join(scratch, 'kept', 'a.txt'), 'a\n')
  await mkdir(join(scratch, 'gone', 'deep'), { recursive: true })
  await writeFile(join(scratch, 'gone', 'deep', 'b.txt'), 'b\n')
  await symlink(join(scratch, 'kept'), join(scratch, 'gone', 'link'), 'junction')
  await removeTree(join(scratch, 'gone'))
  await assert.rejects(lstat(join(scratch, 'gone')), { code: 'ENOENT' })
  assert.equal(await readFile(join(scratch, 'kept', 'a.txt'), 'utf8'), 'a\n')
  await removeTree(join(scratch, 'never-there'))
})
