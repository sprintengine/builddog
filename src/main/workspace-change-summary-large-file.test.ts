import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, vi } from 'vitest'

const read = vi.hoisted(() => [] as string[])
vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>()
  return {
    ...actual,
    readFile: (...args: Parameters<typeof actual.readFile>) => {
      read.push(String(args[0]))
      return actual.readFile(...args)
    },
  }
})

import { getWorkspaceChangeSummary } from './workspace-change-summary'

test('an untracked file past the line-count limit is counted without being read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'builddog-change-large-'))
  try {
    execFileSync('git', ['-C', dir, 'init', '-q', '-b', 'main'])
    const identity = ['-c', 'user.name=test', '-c', 'user.email=dev@example.com']
    execFileSync('git', ['-C', dir, ...identity, 'commit', '-q', '--allow-empty', '-m', 'seed'])
    writeFileSync(join(dir, 'small.txt'), 'one\ntwo\n')
    writeFileSync(join(dir, 'dump.sql'), '')
    truncateSync(join(dir, 'dump.sql'), 1_000_001)
    const summary = await getWorkspaceChangeSummary({ checkoutPath: dir })
    assert.equal(summary.uncommitted?.changedFiles, 2, 'still one of the changed files')
    assert.equal(summary.uncommitted?.additions, 2, 'only the small file has lines')
    const names = read.map((path) => basename(path))
    assert.ok(names.includes('small.txt'))
    assert.ok(!names.includes('dump.sql'), 'the large file was never opened')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
