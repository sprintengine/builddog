import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  normalizeAgentLaunchSettings,
  normalizeAgentLaunchSettingsPatch,
} from './launch-settings'
import {
  newChatWorktreeFor,
  newChatWorktreeName,
  normalizeProjectNewChatWorktree,
  normalizeProjectNewChatWorktreePatch,
} from './new-chat-memory'

test('a project opens its new chats in a worktree until the switch is left off there', () => {
  assert.equal(newChatWorktreeFor({}, '/Users/dev/app'), true)
  assert.equal(newChatWorktreeFor(undefined, '/Users/dev/app'), true)
  assert.equal(newChatWorktreeFor({ '/Users/dev/app': false }, '/Users/dev/app'), false)
  assert.equal(newChatWorktreeFor({ '/Users/dev/app': false }, '/Users/dev/site'), true, 'another project is its own')
  assert.equal(newChatWorktreeFor({ '/Users/dev/app': true }, '/Users/dev/app'), true)
  assert.equal(newChatWorktreeFor({ '/Users/dev/app': false }, null), true, 'no project, no memory')
})

test('a project is found by its root as written, a trailing slash, either separator or another case aside', () => {
  assert.equal(newChatWorktreeFor({ '/Users/dev/app': false }, '/Users/dev/app/'), false)
  assert.equal(newChatWorktreeFor({ 'C:/dev/app': false }, 'C:\\dev\\app'), false)
  assert.equal(newChatWorktreeFor({ 'C:/Dev/App': false }, 'c:/dev/app'), false)
})

test("the switch's starting value is '' (on, named at start) or null (off)", () => {
  assert.equal(newChatWorktreeName(true), '')
  assert.equal(newChatWorktreeName(false), null)
})

test('stored positions and patches are read fail-soft', () => {
  assert.deepEqual(
    normalizeProjectNewChatWorktree({ '/Users/dev/app/': false, '/Users/dev/site': true, bad: 'no', '': false }),
    { '/Users/dev/app': false, '/Users/dev/site': true },
  )
  assert.deepEqual(normalizeProjectNewChatWorktree(['/Users/dev/app']), {})
  assert.deepEqual(normalizeProjectNewChatWorktreePatch({ '/Users/dev/app': false, '/Users/dev/old': null, x: 1 }), {
    '/Users/dev/app': false,
    '/Users/dev/old': null,
  })
  assert.equal(normalizeProjectNewChatWorktreePatch('nope'), null)
})

test('the launch settings keep each project’s position, and a patch sets or removes one', () => {
  assert.deepEqual(emptyAgentLaunchSettings().projectNewChatWorktree, {})
  const stored = normalizeAgentLaunchSettings({ projectNewChatWorktree: { '/Users/dev/app': false } })
  assert.deepEqual(stored.projectNewChatWorktree, { '/Users/dev/app': false })
  assert.deepEqual(normalizeAgentLaunchSettings({}).projectNewChatWorktree, {}, 'a record from before it reads empty')

  const patch = normalizeAgentLaunchSettingsPatch({ projectNewChatWorktree: { '/Users/dev/site': false } })
  const both = applyAgentLaunchSettingsPatch(stored, patch)
  assert.deepEqual(both.projectNewChatWorktree, { '/Users/dev/app': false, '/Users/dev/site': false })
  assert.deepEqual(stored.projectNewChatWorktree, { '/Users/dev/app': false }, 'the input is not mutated')

  const turnedOn = applyAgentLaunchSettingsPatch(both, { projectNewChatWorktree: { '/Users/Dev/App': true } })
  assert.deepEqual(
    turnedOn.projectNewChatWorktree,
    { '/Users/Dev/App': true, '/Users/dev/site': false },
    'one entry per project: the same root in another case replaces it',
  )
  const removed = applyAgentLaunchSettingsPatch(turnedOn, { projectNewChatWorktree: { '/users/dev/site': null } })
  assert.deepEqual(removed.projectNewChatWorktree, { '/Users/Dev/App': true })
})
