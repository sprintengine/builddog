import { expect, test } from 'vitest'

import type { ConversationProjection } from './conversationProjection'
import {
  sendRecoveringSession,
  sessionWasLost,
  settleLostSession,
  steerRecoveringSession,
  turnWasLost,
} from './sessionRecovery'

type SendResult = { ok: true } | { ok: false; message: string; code?: string }

const lost = { ok: false as const, code: 'session_not_found', message: 'Conversation session is invalid.' }

test('a send on a session its server no longer holds starts the session again and goes out on that one', async () => {
  const sentOn: string[] = []
  let restarts = 0
  const result = await sendRecoveringSession({
    sessionId: 'conv_old',
    send: async (sessionId) => {
      sentOn.push(sessionId)
      return sessionId === 'conv_old' ? lost : { ok: true as const }
    },
    restart: async () => {
      restarts++
      return { ok: true, sessionId: 'conv_new' }
    },
  })
  expect(result).toEqual({ ok: true })
  expect(sentOn).toEqual(['conv_old', 'conv_new'])
  expect(restarts).toBe(1)
})

test("the send again on the new session carries the first one's command id, so a message that landed runs once", async () => {
  const sent: [string, string][] = []
  await sendRecoveringSession({
    sessionId: 'conv_old',
    newCommandId: () => 'cmd-1',
    send: async (sessionId, commandId) => {
      sent.push([sessionId, commandId])
      return sessionId === 'conv_old' ? lost : { ok: true as const }
    },
    restart: async () => ({ ok: true, sessionId: 'conv_new' }),
  })
  expect(sent).toEqual([
    ['conv_old', 'cmd-1'],
    ['conv_new', 'cmd-1'],
  ])
})

test('a restart that fails says why, and any other refusal is answered as it came', async () => {
  const failed = await sendRecoveringSession({
    sessionId: 'conv_old',
    send: async () => lost,
    restart: async () => ({
      ok: false,
      message: 'The Studio server in Ubuntu stopped a moment ago; it is tried again in 2 s.',
    }),
  })
  expect(failed).toEqual({
    ok: false,
    message: 'The Studio server in Ubuntu stopped a moment ago; it is tried again in 2 s.',
  })

  let restarts = 0
  const busy = { ok: false as const, message: 'Conversation turn is already in progress.' }
  const refused = await sendRecoveringSession({
    sessionId: 'conv_live',
    send: async () => busy,
    restart: async () => {
      restarts++
      return { ok: true, sessionId: 'never' }
    },
  })
  expect(refused).toBe(busy)
  expect(restarts).toBe(0)
  expect(sessionWasLost({ ok: true })).toBe(false)
})

test('a server of an older build, which names no code, is read by its words; other refusals with a code are not', () => {
  expect(sessionWasLost({ ok: false, message: 'Conversation session is invalid.' })).toBe(true)
  expect(sessionWasLost({ ok: false, message: 'Conversation session is stopped.' })).toBe(false)
  expect(sessionWasLost({ ok: false, code: 'command_id_conflict', message: 'Conversation session is invalid.' })).toBe(
    false,
  )
})

test('a view that cannot start a session keeps the refusal it was given', async () => {
  const refused = await sendRecoveringSession({
    sessionId: 'conv_remote',
    send: async () => lost,
    restart: async () => null,
  })
  expect(refused).toBe(lost)
})

test('a steer that finds its session lost starts the session again and sends the message there as a turn of its own', async () => {
  const sent: string[] = []
  const result = await steerRecoveringSession<SendResult>({
    sessionId: 'conv_old',
    newCommandId: () => 'cmd-1',
    steer: async (sessionId) => {
      sent.push(`steer on ${sessionId}`)
      return lost
    },
    send: async (sessionId, commandId) => {
      sent.push(`send on ${sessionId} as ${commandId}`)
      return { ok: true as const }
    },
    restart: async () => ({ ok: true, sessionId: 'conv_new' }),
  })
  // No error is left to show: the message went out on the new session.
  expect(result).toEqual({ ok: true })
  expect(sent).toEqual(['steer on conv_old', 'send on conv_new as cmd-1'])
})

test('a steer that the running turn takes needs no new session', async () => {
  let restarts = 0
  const result = await steerRecoveringSession<SendResult>({
    sessionId: 'conv_live',
    steer: async () => ({ ok: true as const }),
    send: async () => ({ ok: false as const, message: 'never sent' }),
    restart: async () => {
      restarts++
      return { ok: true, sessionId: 'never' }
    },
  })
  expect(result).toEqual({ ok: true })
  expect(restarts).toBe(0)
})

test('a turn shown as running on a lost session holds nothing until the log moves on', () => {
  expect(turnWasLost(null, 40)).toBe(false)
  expect(turnWasLost(40, 40)).toBe(true)
  // The next session wrote to the log: what it says about the turn stands again.
  expect(turnWasLost(40, 41)).toBe(false)
})

test('a request left open on a lost session no longer holds the chat, and reads as cancelled', () => {
  const pending = { kind: 'approval', requestId: 'req-1', status: 'pending' }
  const answered = { kind: 'approval', requestId: 'req-0', status: 'approved' }
  const lostChat = {
    activeTurn: true,
    awaitingApproval: true,
    entries: [answered, pending],
  } as unknown as ConversationProjection
  const settled = settleLostSession(lostChat)
  expect(settled.activeTurn).toBe(false)
  expect(settled.awaitingApproval).toBe(false)
  expect(settled.entries).toEqual([answered, { ...pending, status: 'cancelled' }])
})
