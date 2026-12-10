import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chatAgentTitle } from './agent-state'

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
