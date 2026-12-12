import assert from 'node:assert/strict'
import { test } from 'vitest'

import { toolSuccess, type McpToolRegistration } from '../../shared/modules/mcp-tools'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import { createDogTools, type DogToolsDeps } from './dog-tools'

// dog.message: a send, a wait and a read on Dog's chat, refused while he is
// turned off and while he is answering someone else.

const chat = { workspaceId: 'w-dog', agentId: 'dog' }

function harness(overrides: Partial<DogToolsDeps> = {}, reached = 'finished') {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const tool = (name: string, answer: Record<string, unknown>): McpToolRegistration => ({
    name,
    description: name,
    inputSchema: { type: 'object' },
    handler: async (args) => {
      calls.push({ name, args })
      return toolSuccess(answer)
    },
  })
  const tools = {
    'conversation.send': tool('conversation.send', { ok: true, sentAt: 1000 }),
    'conversation.wait': tool('conversation.wait', { ok: true, reached, state: 'x' }),
    'conversation.read': tool('conversation.read', {
      ok: true,
      messages: [
        { from: 'person', text: 'what is running?' },
        { from: 'agent', text: 'Two chats are running.' },
      ],
    }),
  }
  const [dogMessage] = createDogTools({
    ensureChat: async () => ({ ok: true, ...chat }),
    enabled: () => true,
    session: () => undefined,
    chatTool: (name) => tools[name],
    ...overrides,
  })
  return { dogMessage, calls }
}

test('sends to his chat, waits from the send, and answers his last reply', async () => {
  const { dogMessage, calls } = harness()
  const result = await dogMessage.handler({ message: 'what is running?' }, undefined)
  assert.equal(result.isError, undefined)
  assert.equal(result.structuredContent?.reply, 'Two chats are running.')
  assert.deepEqual(
    calls.map((call) => call.name),
    ['conversation.send', 'conversation.wait', 'conversation.read'],
  )
  assert.deepEqual(calls[0].args, { ...chat, message: 'what is running?' })
  assert.equal(calls[1].args.since, 1000)
  assert.deepEqual(calls[1].args.until, ['finished', 'needs_input'])
})

test('while Dog is turned off the message is refused, and his chat is not made', async () => {
  let made = 0
  const { dogMessage, calls } = harness({
    enabled: () => false,
    ensureChat: async () => {
      made += 1
      return { ok: true, ...chat }
    },
  })
  const result = await dogMessage.handler({ message: 'hi' }, undefined)
  assert.equal(result.isError, true)
  assert.equal((result.structuredContent?.error as { code?: string })?.code, 'disabled')
  assert.equal(made, 0)
  assert.equal(calls.length, 0)
})

test('while he is in a turn the message is refused as busy', async () => {
  const working = { status: 'active', phase: 'running' } as ConversationSessionSummary
  const { dogMessage, calls } = harness({ session: () => working })
  const result = await dogMessage.handler({ message: 'hi' }, undefined)
  assert.equal((result.structuredContent?.error as { code?: string })?.code, 'busy')
  assert.equal(calls.length, 0)
})

test('waiting on the person, or still working at the timeout, answers no reply', async () => {
  const waiting = await harness({}, 'needs_input').dogMessage.handler({ message: 'hi' }, undefined)
  assert.equal(waiting.structuredContent?.waitingOnPerson, true)
  assert.equal(waiting.structuredContent?.reply, null)
  const late = await harness({}, 'timeout').dogMessage.handler({ message: 'hi', timeoutMs: 10 }, undefined)
  assert.equal(late.structuredContent?.reply, null)
})

test('bad arguments and a chat that cannot be made are errors', async () => {
  const { dogMessage } = harness()
  assert.equal((await dogMessage.handler({ message: '' }, undefined)).isError, true)
  assert.equal((await dogMessage.handler({ message: 'x', timeoutMs: -1 }, undefined)).isError, true)
  const broken = harness({ ensureChat: async () => ({ ok: false, code: 'unavailable', message: 'no' }) })
  const result = await broken.dogMessage.handler({ message: 'x' }, undefined)
  assert.equal((result.structuredContent?.error as { code?: string })?.code, 'unavailable')
})
