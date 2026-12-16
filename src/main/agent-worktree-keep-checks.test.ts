import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import { ignoredPathsAtRisk } from './agent-worktree-keep-checks'
import { runGitCommand } from './git-run'

async function repo(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'keep-checks-'))
  await runGitCommand(root, ['init', '-q'])
  await writeFile(join(root, '.gitignore'), 'notes/\n')
  return root
}

test("the folder that the app writes into a checkout never keeps a worktree, and a person's ignored files do", async () => {
  const root = await repo()
  try {
    const hooks = join(root, '.sprintengine', 'hooks')
    await mkdir(hooks, { recursive: true })
    await writeFile(join(hooks, '.gitignore'), '*\n')
    await writeFile(join(hooks, 'agent-state.mjs'), '// reporter\n')
    const clean = await ignoredPathsAtRisk(root, root, runGitCommand)
    assert.deepEqual(clean, { ok: true, paths: [] })

    await mkdir(join(root, 'notes'))
    await writeFile(join(root, 'notes', 'todo.md'), 'mine\n')
    const kept = await ignoredPathsAtRisk(root, root, runGitCommand)
    assert.deepEqual(kept, { ok: true, paths: ['notes/'] })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
