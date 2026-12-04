import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  type AgentLaunchSettings,
  type AgentLaunchSettingsPatch,
} from '../../shared/launch-settings'
import { createStudioNewChatMemory } from './new-chat-memory'

function memory(projects: Record<string, string> = {}) {
  let settings: AgentLaunchSettings = emptyAgentLaunchSettings()
  const writes: Array<{ patch: AgentLaunchSettingsPatch; actor: string }> = []
  const domain = createStudioNewChatMemory({
    settings: {
      get: () => settings,
      update: (patch, actor) => {
        writes.push({ patch, actor })
        settings = applyAgentLaunchSettingsPatch(settings, patch)
      },
    },
    projectRootOf: (folder) => projects[folder] ?? null,
  })
  return { domain, writes, settings: () => settings }
}

test('a project with no memory opens its new chats in a worktree', () => {
  const { domain } = memory()
  assert.deepEqual(domain.get('/Users/dev/app'), { projectRoot: '/Users/dev/app', worktree: true })
})

test('a turn of the switch is kept for the project, under its root, in the launch settings', () => {
  const { domain, writes, settings } = memory({ '/Users/dev/app': '/Users/dev/app' })
  assert.deepEqual(domain.set('/Users/dev/app', false), { projectRoot: '/Users/dev/app', worktree: false })
  assert.deepEqual(writes, [{ patch: { projectNewChatWorktree: { '/Users/dev/app': false } }, actor: 'ui' }])
  assert.deepEqual(settings().projectNewChatWorktree, { '/Users/dev/app': false })
  assert.equal(domain.get('/Users/dev/app').worktree, false)
  assert.equal(domain.get('/Users/dev/site').worktree, true, 'another project keeps its own')
  domain.set('/Users/dev/app', true)
  assert.equal(domain.get('/Users/dev/app').worktree, true)
})

test("a worktree's folder is remembered as its project, as the workspace records file it", () => {
  const worktree = '/Users/dev/.sprintengine-worktrees/app/fix-login'
  const { domain } = memory({ [worktree]: '/Users/dev/app' })
  assert.deepEqual(domain.set(worktree, false), { projectRoot: '/Users/dev/app', worktree: false })
  assert.equal(domain.get('/Users/dev/app').worktree, false, 'and the project itself reads it')
})
