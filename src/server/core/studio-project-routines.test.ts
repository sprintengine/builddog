import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import {
  ROUTINE_ORIGIN,
  studioProjectRoutineChats,
  type StudioProjectRoutineChatsDeps,
} from './studio-project-routines'

// When a project's chat can take a routine, and when a routine counts as sent.

const chat = { workspaceId: 'ws-1', agentId: 'main' }
type Answer = Awaited<ReturnType<ReturnType<StudioProjectRoutineChatsDeps['createHost']>['command']>>

function world(over: { session?: Partial<ConversationSessionSummary>; waits?: boolean; limited?: boolean } = {}) {
  const listeners = new Set<(event: ConversationEvent) => void>()
  const commands: unknown[][] = []
  let answer: (answer: Answer) => void = () => undefined
  const session = {
    sessionId: 's',
    providerId: 'codex-agent',
    phase: 'ready',
    ...over.session,
  } as ConversationSessionSummary
  const chats = studioProjectRoutineChats({
    conversations: {
      listSessions: () => ({ ok: true, sessions: [session] }),
      onEvent(listener) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    },
    messageWaiting: () => over.waits === true,
    limited: () => over.limited === true,
    createHost: (options) => {
      commands.push([options.origin])
      return {
        resolveKey: () => ({ workspaceId: 'ws-1', agentId: 'main', workspaceRoot: '/Users/dev/acme' }) as never,
        command: (...asked: unknown[]) => {
          commands.push(asked)
          return new Promise<Answer>((resolve) => (answer = resolve))
        },
      }
    },
  })
  return {
    chats,
    commands,
    listeners,
    say: (event: unknown) => [...listeners].forEach((listener) => listener(event as ConversationEvent)),
    answer: (given: Answer) => answer(given),
  }
}

test('a routine waits for a turn, for a question, for what the person wrote, and for a used-up plan', () => {
  assert.equal(world().chats.busy(chat), false)
  assert.equal(world({ session: { phase: 'running' } }).chats.busy(chat), true)
  assert.equal(world({ session: { phase: 'waiting_for_input' } }).chats.busy(chat), true)
  assert.equal(world({ waits: true }).chats.busy(chat), true)
  assert.equal(world({ limited: true }).chats.busy(chat), true)
})

test('a routine is sent once the chat has its message, and does not wait for the turn to end', async () => {
  const { chats, commands, listeners, say } = world()
  const sending = chats.send(chat, '[Routine: Check]\n\nLook.', 'routine:r1:5')
  assert.deepEqual(commands[0], [ROUTINE_ORIGIN])
  assert.deepEqual(commands[1]!.slice(2), ['routine:r1:5', { kind: 'send', message: '[Routine: Check]\n\nLook.' }])
  say({ type: 'user_message', payload: { commandId: 'somebody-else' } })
  assert.equal(listeners.size, 1)
  say({ type: 'user_message', payload: { commandId: 'routine:r1:5' } })
  assert.deepEqual(await sending, { ok: true })
  assert.equal(listeners.size, 0, 'and it listens no longer')
})

test('a chat that refuses the message says why', async () => {
  const { chats, answer, listeners } = world()
  const sending = chats.send(chat, 'x', 'routine:r1:5')
  answer({ ok: false, code: 'busy', message: 'A turn is running.' } as Answer)
  assert.deepEqual(await sending, { ok: false, code: 'busy', message: 'A turn is running.' })
  assert.equal(listeners.size, 0)
})
