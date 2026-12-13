import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { readEditorDiff } from './editor-diff'

// The diff that a chat's editor shows, read from git for a client that does
// not hold the checkout: its files, and one file's patch at a time.

test('the working tree diff lists the files that the editor shows, and reads one patch at a time', async () => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'editor-diff-')))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
  git('init', '-q')
  git('config', 'user.email', 'dev@example.com')
  git('config', 'user.name', 'Dev')
  await writeFile(join(repo, 'a.ts'), 'one\n')
  await writeFile(join(repo, 'b.ts'), 'two\n')
  git('add', '.')
  git('commit', '-q', '-m', 'start')
  await writeFile(join(repo, 'a.ts'), 'one\nmore\n')
  await writeFile(join(repo, 'b.ts'), 'changed\n')
  await writeFile(join(repo, 'new.ts'), 'fresh\n')
  const shown = {
    repoRoot: repo,
    step: { kind: 'uncommitted' as const },
    scope: 'unstaged' as const,
    changelistId: null,
    paths: null,
    totalChangedFiles: 3,
    files: ['a.ts', 'new.ts'],
    focusPath: join(repo, 'a.ts'),
    focusKind: 'unstaged' as const,
    focusRange: null,
    focusSide: 'modified' as const,
  }
  const list = await readEditorDiff(shown)
  assert.deepEqual(
    list?.diff.files.map((file) => [file.path, file.status, file.addedLines]),
    [
      ['a.ts', 'modified', 1],
      ['new.ts', 'added', 1],
    ],
  )
  assert.equal(list?.patch, undefined)
  assert.match((await readEditorDiff(shown, 'a.ts'))?.patch ?? '', /\+more/)
  assert.match((await readEditorDiff(shown, 'new.ts'))?.patch ?? '', /\+fresh/)
  assert.equal(await readEditorDiff(shown, 'b.ts'), null, 'a file the editor does not show is not read')
  await rm(repo, { recursive: true, force: true })
})
