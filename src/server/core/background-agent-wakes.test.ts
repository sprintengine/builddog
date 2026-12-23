import { expect, test, vi } from 'vitest'

import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import { createBackgroundAgentWakes } from './background-agent-wakes'

const session = { sessionId: 's', workspaceId: 'w', agentId: 'a', status: 'ready', backgroundAgents: 0 }

function setup() {
  const live = { ...session } as unknown as ConversationSessionSummary
  const gate = { open: true }
  const send = vi.fn(async (_input: { message: string; origin: unknown }) => ({ ok: true }) as never)
  const wakes = createBackgroundAgentWakes({ session: () => live, mayWake: () => gate.open, send })
  const event = (type: string, payload: Record<string, unknown>) =>
    wakes.onConversationEvent({ sessionId: 's', type, payload } as unknown as ConversationEvent)
  return {
    live,
    gate,
    send,
    idle: () => wakes.onSessionIdle(live),
    person: () => event('user_message', { text: 'Go' }),
    studio: () => event('user_message', { text: 'x', origin: { kind: 'studio', reason: 'agent-notice' } }),
    editFromHere: () => event('session_updated', { rewoundFromSeq: 1, providerSessionId: null }),
    stop: () => event('turn_failed', { reason: 'interrupted' }),
    done: (name: string, output = 'PLUM', status = 'ok') =>
      event('tool_output', { backgroundResult: true, agentNotTold: name, output, status }),
  }
}

test('one message, with every result, once the last agent is done', () => {
  const f = setup()
  f.person()
  f.live.backgroundAgents = 1
  f.done('Read the log')
  expect(f.send).not.toHaveBeenCalled()
  f.live.backgroundAgents = 0
  f.done('Run the tests', 'No tests found', 'error')
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(f.send.mock.calls[0]![0]).toMatchObject({
    origin: {
      kind: 'studio',
      reason: 'agent-notice',
      notices: [
        { kind: 'finished', name: 'Read the log', reply: 'PLUM' },
        { kind: 'failed', name: 'Run the tests', reason: 'No tests found' },
      ],
    },
  })
  expect(f.send.mock.calls[0]![0].message).toContain('- Read the log: finished. <<PLUM>>')
})

test('a chat never keeps itself going: the agents that a wake started wake nobody', () => {
  const f = setup()
  f.person()
  f.done('First')
  f.studio()
  f.done('Second')
  f.idle()
  expect(f.send).toHaveBeenCalledTimes(1)
  f.person()
  f.done('Third')
  expect(f.send).toHaveBeenCalledTimes(2)
})

test('Stop is the end of it, whether it stopped the turn or an agent', () => {
  const f = setup()
  f.person()
  f.stop()
  f.done('Late')
  f.person()
  f.gate.open = false
  f.done('Done')
  f.done('Stopped', '', 'stopped')
  f.gate.open = true
  f.idle()
  expect(f.send).not.toHaveBeenCalled()
})

test('a chat that cannot be woken now is looked at when it next rests, and one that is busy too', async () => {
  const f = setup()
  f.person()
  f.gate.open = false
  f.done('Done')
  f.idle()
  expect(f.send).not.toHaveBeenCalled()
  f.gate.open = true
  f.send.mockResolvedValueOnce({ ok: false, code: 'busy', message: 'busy' } as never)
  f.idle()
  expect(f.send).toHaveBeenCalledTimes(1)
  await new Promise((resolve) => setTimeout(resolve))
  f.idle()
  expect(f.send).toHaveBeenCalledTimes(2)
})

test('messages that were taken back wake nobody', () => {
  const f = setup()
  f.person()
  f.gate.open = false
  f.done('Done')
  f.editFromHere()
  f.gate.open = true
  f.person()
  f.idle()
  expect(f.send).not.toHaveBeenCalled()
})
