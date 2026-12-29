import { expect, test } from 'vitest'

import { agentMessageHeading, dogBotMark, isAgentsMessage } from './agent-message-heading'

test('a message that an agent sent is told by how it opens, and the person’s own is not', () => {
  expect(isAgentsMessage(`${agentMessageHeading('"Two\nlines" (workspaceId w, agentId a)')}\n\nDo this`)).toBe(true)
  expect(isAgentsMessage(`${dogBotMark('Rex')}\n\nDo this`)).toBe(true)
  expect(isAgentsMessage('Do this')).toBe(false)
  expect(isAgentsMessage(`Look at this:\n${agentMessageHeading('another chat')}`)).toBe(false)
})
