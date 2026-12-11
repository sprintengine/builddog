import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chatAgentTitle, terminalAgentTabName } from './agent-state'

test('two agents in one chat never go by the same title', () => {
  const conversations = [
    { agentId: 'agent-2', createdAt: 2_000, firstUserText: '  Check the\n  release   notes ' },
    { agentId: 'agent-1', createdAt: 1_000, firstUserText: 'Fix the upload test' },
    { agentId: 'agent-3', createdAt: 3_000 },
  ]
  const titleOf = (agentId: string) =>
    chatAgentTitle({ name: 'Name that is never shown' }, agentId, 'Upload test fix', conversations)

  assert.equal(titleOf('agent-1'), 'Upload test fix', 'the first agent goes by the chat title')
  assert.equal(titleOf('agent-2'), 'Check the release notes', 'a later one by its own first message')
  assert.equal(titleOf('agent-3'), 'New agent', 'and one that has not written yet says so')
  assert.equal(
    chatAgentTitle({ name: 'Name that is never shown' }, 'agent-1', 'Upload test fix', []),
    'Upload test fix',
  )
})

test("a terminal agent's tab goes by the agent's own name unless it is the chat's first agent", () => {
  const agents = {
    'agent-1': { name: 'Chat agent', runtimeKind: 'conversation' as const },
    'agent-2': { name: 'Terminal one' },
    'agent-3': { name: 'Terminal two', runtimeKind: 'terminal' as const },
  }
  const conversations = [{ agentId: 'agent-1', createdAt: 1_000 }]
  assert.equal(terminalAgentTabName(agents, 'agent-1', conversations), null, 'a conversation goes by its chat')
  assert.equal(terminalAgentTabName(agents, 'agent-2', conversations), 'Terminal one')
  assert.equal(terminalAgentTabName(agents, 'agent-3', conversations), 'Terminal two')
  // A chat of terminal agents only: the first goes by the chat's title, and the second by its own name.
  const terminals = { 'agent-2': agents['agent-2'], 'agent-3': agents['agent-3'] }
  assert.equal(terminalAgentTabName(terminals, 'agent-2', []), null)
  assert.equal(terminalAgentTabName(terminals, 'agent-3', []), 'Terminal two')
  assert.equal(terminalAgentTabName({}, 'agent-9', []), null, "another machine's chat keeps no agents here")
})
