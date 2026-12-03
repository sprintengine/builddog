import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { confineToRoots } from '../../main/studio-rpc/studio-file-confinement'
import { projectlessChatsRootIn } from '../../shared/projectless-chats'
import { knownFolders, projectFolders, workspaceFolders } from './known-folders'

const made: string[] = []
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true })
})

test('a chat in a worktree makes its project a known folder, not only the worktree', () => {
  const registry = {
    getRecords: () => [
      {
        folderPath: '/data/projects/.sprintengine-worktrees/demo/demo-01',
        worktree: { repoRoot: '/data/projects/demo' },
      },
    ],
  }
  assert.deepEqual(workspaceFolders(registry), [
    '/data/projects/.sprintengine-worktrees/demo/demo-01',
    '/data/projects/demo',
  ])
})

test('a worktree recorded before it named its project files under the project its container names', () => {
  const registry = { getRecords: () => [{ folderPath: '/srv/.sprintengine-worktrees/app/chat-x1' }] }
  assert.deepEqual(workspaceFolders(registry), ['/srv/.sprintengine-worktrees/app/chat-x1', '/srv/app'])
})

test('a project is offered once, and neither the "No project" root nor an SSH machine’s folder is one', () => {
  const projectless = join(projectlessChatsRootIn('/Users/dev'), 'fix-the-build-k2')
  const registry = {
    getRecords: () => [
      { folderPath: '/srv/app' },
      { folderPath: '/srv/.sprintengine-worktrees/app/pool-01', worktree: { repoRoot: '/srv/app' } },
      { folderPath: projectless },
      { folderPath: 'ssh://build-box/home/dev/proj' },
      { folderPath: null },
    ],
  }
  assert.deepEqual(workspaceFolders(registry), ['/srv/app', '/srv/.sprintengine-worktrees/app/pool-01', projectless])
})

test('a connection held to known folders may name a worktree chat’s project, and still no folder beside it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'known-'))
  made.push(root)
  const project = join(root, 'demo')
  const slot = join(root, '.sprintengine-worktrees', 'demo', 'demo-01')
  const elsewhere = join(root, 'other')
  for (const folder of [project, slot, elsewhere]) mkdirSync(folder, { recursive: true })
  const registry = { getRecords: () => [{ folderPath: slot, worktree: { repoRoot: project } }] }
  const known = async (path: string) => (await confineToRoots(path, knownFolders(registry, join(root, 'data')))).ok
  assert.equal(await known(project), true, 'the project the chat was cut from')
  assert.equal(await known(join(project, 'src')), true, 'and a folder inside it')
  assert.equal(await known(slot), true, 'the chat’s own worktree, as before')
  assert.equal(await known(elsewhere), false, 'a folder no chat or project here names')
  assert.equal(await known(root), false, 'nor the folder the projects sit in')
})

test('a move is held to the projects alone: never another chat’s worktree or a projectless chat’s folder', () => {
  const projectless = join(projectlessChatsRootIn('/Users/dev'), 'fix-the-build-k2')
  const registry = {
    getRecords: () => [
      { folderPath: '/srv/app' },
      { folderPath: '/srv/.sprintengine-worktrees/app/pool-01', worktree: { repoRoot: '/srv/app' } },
      { folderPath: '/srv/site/docs' },
      { folderPath: projectless },
      { folderPath: 'ssh://build-box/home/dev/proj' },
    ],
  }
  const projects = projectFolders(registry)
  assert.ok(projects.includes('/srv/app'))
  assert.ok(!projects.includes('/srv/.sprintengine-worktrees/app/pool-01'))
  assert.ok(!projects.includes(projectless))
  assert.ok(!projects.some((folder) => folder.startsWith('ssh://')))
})
