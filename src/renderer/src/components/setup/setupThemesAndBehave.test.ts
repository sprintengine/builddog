import assert from 'node:assert/strict'
import { test } from 'vitest'

import { projectRootsOf, shownPermissionPreset } from './setupBehave'
import { orderSetupThemes } from './setupThemes'

test("BuildDog's own themes lead the grid, and the rest keep the list's order", () => {
  const themes = [{ id: 'system' }, { id: 'dark' }, { id: 'builddog-light' }, { id: 'paper' }, { id: 'builddog-dark' }]
  assert.deepEqual(
    orderSetupThemes(themes).map((theme) => theme.id),
    ['builddog-light', 'builddog-dark', 'system', 'dark', 'paper'],
  )
  assert.deepEqual(
    orderSetupThemes([{ id: 'system' }, { id: 'dark' }]).map((theme) => theme.id),
    ['system', 'dark'],
  )
})

test('the permission pick shows the stored preset when setup offers it, else Decide for me', () => {
  assert.equal(shownPermissionPreset('manual'), 'manual')
  assert.equal(shownPermissionPreset('bypass'), 'bypass')
  assert.equal(shownPermissionPreset('auto'), 'auto')
  assert.equal(shownPermissionPreset('none'), 'auto')
  assert.equal(shownPermissionPreset(undefined), 'auto')
})

test('each project is counted once, a worktree as its repository', () => {
  assert.deepEqual(
    projectRootsOf([
      { folderPath: '/Users/dev/app' },
      { folderPath: '/Users/dev/app/.worktrees/fix', worktree: { repoRoot: '/Users/dev/app' } },
      { folderPath: '/Users/dev/site' },
      { folderPath: null },
    ]),
    ['/Users/dev/app', '/Users/dev/site'],
  )
})
