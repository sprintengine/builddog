import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { agentWorktreeLockOwner, agentWorktreeLockReason, setAgentWorktreeLockProfile } from './agent-worktree-lock'

afterEach(() => setAgentWorktreeLockProfile(null))

test('a lock names the app by its current name and reads back as this profile’s', () => {
  setAgentWorktreeLockProfile('/Users/dev/profiles/one')
  const reason = agentWorktreeLockReason('agent-claude-1')
  assert.match(reason, /^agent agent-claude-1 \(BuildDog profile [0-9a-f]{12}\)$/)
  assert.equal(agentWorktreeLockOwner(reason), 'this-profile')
})

test('a lock written before the rename is still an agent lock, this profile’s or another’s', () => {
  setAgentWorktreeLockProfile('/Users/dev/profiles/one')
  const tag = /profile ([0-9a-f]+)\)$/.exec(agentWorktreeLockReason('agent-x'))![1]
  assert.equal(agentWorktreeLockOwner(`agent agent-x (SprintEngine Studio profile ${tag})`), 'this-profile')
  assert.equal(agentWorktreeLockOwner('agent agent-y (SprintEngine Studio profile abcdef123456)'), 'other-profile')
  assert.equal(agentWorktreeLockOwner('agent agent-y (BuildDog profile abcdef123456)'), 'other-profile')
  assert.equal(agentWorktreeLockOwner(`agent agent-x (Code Dog profile ${tag})`), 'this-profile')
  assert.equal(agentWorktreeLockOwner(`agent agent-x (Build Dog profile ${tag})`), 'this-profile')
})

test('a lock a person placed is nobody’s agent lock', () => {
  assert.equal(agentWorktreeLockOwner('keeping this one'), null)
  assert.equal(agentWorktreeLockOwner('agent x (Some Other App profile abcdef123456)'), null)
  assert.equal(agentWorktreeLockOwner(null), null)
})
